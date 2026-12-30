use super::*;
use combat_core::{
    practice::{Practice, PracticeError},
    EntityId,
};
use protocol::profile::{
    FighterId, FighterView, PracticeDamage, PracticeId, PracticeView, ProfileId, SavedProfile,
    StartPractice,
};

pub(super) struct Session {
    id: PracticeId,
    source: SavedProfile,
    pair: Practice,
}

impl Session {
    fn view(&self) -> PracticeView {
        let profile = &self.source.document;
        PracticeView {
            id: self.id,
            revision: self.pair.revision(),
            profile_id: self.source.id,
            profile_revision: self.source.revision,
            name: profile.name.clone(),
            emblem: profile.emblem,
            max_hp: profile.max_hp,
            fighters: self.pair.fighters().map(|f| FighterView {
                id: FighterId(f.id.0),
                current_hp: f.current_hp,
            }),
        }
    }
}

fn respond(status: Status, view: PracticeView) -> Response {
    (
        status,
        [(header::ETAG, format!(r#""{}""#, view.revision))],
        Json(view),
    )
        .into_response()
}

async fn input<T: serde::de::DeserializeOwned>(req: Request) -> Result<T, Error> {
    require_json(&req)?;
    let bytes = to_bytes(req.into_body(), 1024).await.map_err(|_| {
        Error::new(
            Status::PAYLOAD_TOO_LARGE,
            Code::TooLarge,
            "Practice requests cannot exceed 1 KiB.",
        )
    })?;
    serde_json::from_slice(&bytes).map_err(|_| Error::bad())
}

pub(super) async fn start(
    State((db, editor)): State<(Option<PgPool>, Editor)>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::POST {
        return Err(Error::method());
    }
    let id = ProfileId(Uuid::parse_str(&raw).map_err(|_| Error::bad())?);
    let body: StartPractice = input(req).await?;
    if body.expected_revision < 1 {
        return Err(Error::bad());
    }
    let source = persistence::profiles::get(
        db.as_ref()
            .ok_or_else(|| profiles::failure(StoreError::Unavailable))?,
        id,
    )
    .await
    .map_err(profiles::failure)?;
    if source.revision != body.expected_revision {
        return Err(Error::new(
            Status::CONFLICT,
            Code::Conflict,
            "Profile changed. Reopen it before starting practice.",
        ));
    }
    let pair = Practice::start(
        [EntityId(Uuid::new_v4()), EntityId(Uuid::new_v4())],
        source.document.max_hp,
    )
    .map_err(|_| Error::bad())?;
    let session = Session {
        id: PracticeId(Uuid::new_v4()),
        source,
        pair,
    };
    let view = session.view();
    *editor.practice.lock().await = Some(session);
    Ok(respond(Status::CREATED, view))
}

fn current(slot: &mut Option<Session>, id: PracticeId) -> Result<&mut Session, Error> {
    slot.as_mut().filter(|s| s.id == id).ok_or_else(|| {
        Error::new(
            Status::NOT_FOUND,
            Code::NotFound,
            "This practice session expired or was replaced.",
        )
    })
}

pub(super) async fn read(
    State(editor): State<Editor>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::GET {
        return Err(Error::method());
    }
    let id = PracticeId(Uuid::parse_str(&raw).map_err(|_| Error::bad())?);
    let mut slot = editor.practice.lock().await;
    Ok(respond(Status::OK, current(&mut slot, id)?.view()))
}

pub(super) async fn damage(
    State(editor): State<Editor>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::POST {
        return Err(Error::method());
    }
    let id = PracticeId(Uuid::parse_str(&raw).map_err(|_| Error::bad())?);
    let expected = revision(req.headers())?;
    let body: PracticeDamage = input(req).await?;
    let mut slot = editor.practice.lock().await;
    let session = current(&mut slot, id)?;
    session
        .pair
        .damage(expected, EntityId(body.target_id.0), body.amount)
        .map_err(|e| match e {
            PracticeError::Stale => Error::new(
                Status::PRECONDITION_FAILED,
                Code::Conflict,
                "Practice changed. Refresh before applying damage.",
            ),
            PracticeError::Depleted => Error::new(
                Status::CONFLICT,
                Code::Conflict,
                "That combatant is already at zero HP.",
            ),
            PracticeError::UnknownTarget => {
                Error::new(Status::NOT_FOUND, Code::NotFound, "Unknown combatant.")
            }
            _ => Error::new(
                Status::UNPROCESSABLE_ENTITY,
                Code::InvalidRequest,
                "Enter damage from 1 to 99,999.",
            ),
        })?;
    Ok(respond(Status::OK, session.view()))
}
