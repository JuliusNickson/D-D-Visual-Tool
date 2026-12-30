//! Isolated, opt-in movement exercise. No database, saved template or live room writes.
use super::*;
use crate::terrain::walking_graph;
use combat_core::walking::{WalkError, WalkTurn};
use grid_engine::{
    surface::{Footprint, Waypoint},
    GridPosition,
};
use protocol::{
    template::{lantern_tavern, MapCell},
    walking::{
        StartWalk, WalkAccepted, WalkId, WalkIntent, WalkPoint, WalkPreview, WalkScenario, WalkView,
    },
};

const MAX_INTENT_BYTES: usize = 1024;

pub(super) struct Session {
    id: WalkId,
    turn: WalkTurn,
}

pub(super) fn cell(GridPosition { x, y, z }: GridPosition) -> MapCell {
    MapCell { x, y, z }
}

pub(super) fn position(MapCell { x, y, z }: MapCell) -> GridPosition {
    GridPosition { x, y, z }
}

pub(super) fn point(p: Waypoint) -> WalkPoint {
    WalkPoint {
        cell: cell(p.cell),
        cost_feet: p.cost_feet,
    }
}

impl Session {
    fn view(&self) -> WalkView {
        WalkView {
            id: self.id,
            scenario: WalkScenario::LanternTavern,
            revision: self.turn.revision(),
            position: cell(self.turn.position()),
            remaining_feet: self.turn.remaining_feet(),
            reachable: self.turn.reachable().map(point).collect(),
        }
    }
}

fn unavailable() -> Error {
    Error::new(
        Status::SERVICE_UNAVAILABLE,
        Code::Unavailable,
        "The walking exercise is unavailable.",
    )
}

fn failure(e: WalkError) -> Error {
    match e {
        WalkError::Stale => Error::new(
            Status::PRECONDITION_FAILED,
            Code::Conflict,
            "The walker moved. Refresh the current position.",
        ),
        WalkError::Occupied => Error::new(
            Status::UNPROCESSABLE_ENTITY,
            Code::InvalidRequest,
            "Another creature is in that space.",
        ),
        WalkError::Unreachable => Error::new(
            Status::UNPROCESSABLE_ENTITY,
            Code::InvalidRequest,
            "That destination is unreachable with the remaining movement.",
        ),
        WalkError::UnsupportedStart | WalkError::RevisionExhausted => unavailable(),
    }
}

fn current(slot: &mut Option<Session>, id: WalkId) -> Result<&mut Session, Error> {
    slot.as_mut().filter(|s| s.id == id).ok_or_else(|| {
        Error::new(
            Status::NOT_FOUND,
            Code::NotFound,
            "This walk expired or was replaced.",
        )
    })
}

fn walk_id(raw: &str) -> Result<WalkId, Error> {
    Uuid::parse_str(raw).map(WalkId).map_err(|_| Error::bad())
}

pub(super) fn respond(status: Status, rev: i32, data: impl serde::Serialize) -> Response {
    (status, [(header::ETAG, format!(r#""{rev}""#))], Json(data)).into_response()
}

pub(super) async fn input<T: serde::de::DeserializeOwned>(
    req: Request,
    limit: usize,
) -> Result<T, Error> {
    if req.method() != Method::POST {
        return Err(Error::method());
    }
    require_json(&req)?;
    let bytes = to_bytes(req.into_body(), limit).await.map_err(|_| {
        Error::new(
            Status::PAYLOAD_TOO_LARGE,
            Code::TooLarge,
            &format!("Movement requests cannot exceed {} KiB.", limit / 1024),
        )
    })?;
    serde_json::from_slice(&bytes).map_err(|_| Error::bad())
}

pub(super) async fn start(State(editor): State<Editor>, req: Request) -> Result<Response, Error> {
    let StartWalk {
        scenario: WalkScenario::LanternTavern,
    } = input(req, MAX_INTENT_BYTES).await?;
    let template = lantern_tavern().map_err(|_| unavailable())?;
    let graph = walking_graph(&template).map_err(|_| unavailable())?;
    let turn = WalkTurn::start(
        graph,
        GridPosition { x: 8, y: 8, z: 0 },
        Footprint::SINGLE,
        30,
    )
    .map_err(failure)?;
    let walk = Session {
        id: WalkId(Uuid::new_v4()),
        turn,
    };
    let view = walk.view();
    *editor.walk.lock().await = Some(walk);
    Ok(respond(Status::CREATED, view.revision, view))
}

pub(super) async fn read(
    State(editor): State<Editor>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::GET {
        return Err(Error::method());
    }
    let id = walk_id(&raw)?;
    let mut slot = editor.walk.lock().await;
    let view = current(&mut slot, id)?.view();
    Ok(respond(Status::OK, view.revision, view))
}

pub(super) async fn intent(req: Request) -> Result<(i32, GridPosition), Error> {
    if req.method() != Method::POST {
        return Err(Error::method());
    }
    let rev = revision(req.headers())?;
    let WalkIntent { destination } = input(req, MAX_INTENT_BYTES).await?;
    Ok((rev, position(destination)))
}

pub(super) async fn preview(
    State(editor): State<Editor>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    let id = walk_id(&raw)?;
    let (rev, to) = intent(req).await?;
    let mut slot = editor.walk.lock().await;
    let walk = current(&mut slot, id)?;
    let path = walk.turn.preview(rev, to).map_err(failure)?;
    Ok(respond(
        Status::OK,
        rev,
        WalkPreview {
            id,
            revision: rev,
            path: path.into_iter().map(point).collect(),
        },
    ))
}

pub(super) async fn commit(
    State(editor): State<Editor>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    let id = walk_id(&raw)?;
    let (rev, to) = intent(req).await?;
    let mut slot = editor.walk.lock().await;
    let walk = current(&mut slot, id)?;
    let path = walk.turn.walk(rev, to).map_err(failure)?;
    let accepted = WalkAccepted {
        view: walk.view(),
        path: path.into_iter().map(point).collect(),
    };
    Ok(respond(Status::OK, accepted.view.revision, accepted))
}
