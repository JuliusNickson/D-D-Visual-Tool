use super::*;
use persistence::profiles;
use protocol::profile::{
    parse_profile, CheckedProfile, ProfileError, ProfileId, SavedProfile, MAX_PROFILE_BYTES,
};

pub(super) fn failure(err: StoreError) -> Error {
    match err {
        StoreError::Missing => Error::new(
            Status::NOT_FOUND,
            Code::NotFound,
            "Profile unavailable. Reload the library or save a copy.",
        ),
        StoreError::Stale => Error::new(
            Status::PRECONDITION_FAILED,
            Code::Conflict,
            "This profile changed. Reload it or save your edits as a copy.",
        ),
        StoreError::Unsupported => Error::new(
            Status::UNPROCESSABLE_ENTITY,
            Code::InvalidProfile,
            "Cannot read this profile version.",
        ),
        StoreError::Unavailable => Error::new(
            Status::SERVICE_UNAVAILABLE,
            Code::Unavailable,
            "Profile storage is unavailable. Check PostgreSQL.",
        ),
    }
}

async fn input(req: Request) -> Result<CheckedProfile, Error> {
    require_json(&req)?;
    let bytes = to_bytes(req.into_body(), MAX_PROFILE_BYTES)
        .await
        .map_err(|_| {
            Error::new(
                Status::PAYLOAD_TOO_LARGE,
                Code::TooLarge,
                ProfileError::TooLarge.message(),
            )
        })?;
    parse_profile(&bytes).map_err(|e| {
        if e == ProfileError::Format && serde_json::from_slice::<serde_json::Value>(&bytes).is_err()
        {
            Error::bad()
        } else {
            Error::new(
                Status::UNPROCESSABLE_ENTITY,
                Code::InvalidProfile,
                e.message(),
            )
        }
    })
}

fn saved_profile(status: Status, profile: SavedProfile) -> Response {
    (
        status,
        [(header::ETAG, format!(r#""{}""#, profile.revision))],
        Json(profile),
    )
        .into_response()
}

fn parse_id(s: &str) -> Result<ProfileId, Error> {
    Uuid::parse_str(s).map(ProfileId).map_err(|_| Error::bad())
}

pub(super) async fn collection(
    State(db): State<Option<PgPool>>,
    req: Request,
) -> Result<Response, Error> {
    let pool = db
        .as_ref()
        .ok_or_else(|| failure(StoreError::Unavailable))?;
    match *req.method() {
        Method::GET => {
            let Query(page) = Query::<Page>::try_from_uri(req.uri()).map_err(|_| Error::bad())?;
            let after = page.cursor.as_deref().map(parse_id).transpose()?;
            Ok(Json(profiles::list(pool, after).await.map_err(failure)?).into_response())
        }
        Method::POST => Ok(saved_profile(
            Status::CREATED,
            profiles::create(pool, input(req).await?)
                .await
                .map_err(failure)?,
        )),
        _ => Err(Error::method()),
    }
}

pub(super) async fn item(
    State(db): State<Option<PgPool>>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    let pool = db
        .as_ref()
        .ok_or_else(|| failure(StoreError::Unavailable))?;
    let id = parse_id(&raw)?;
    match *req.method() {
        Method::GET => Ok(saved_profile(
            Status::OK,
            profiles::get(pool, id).await.map_err(failure)?,
        )),
        Method::PUT => Ok(saved_profile(
            Status::OK,
            profiles::update(pool, id, revision(req.headers())?, input(req).await?)
                .await
                .map_err(failure)?,
        )),
        Method::DELETE => {
            profiles::delete(pool, id, revision(req.headers())?)
                .await
                .map_err(failure)?;
            Ok(Status::NO_CONTENT.into_response())
        }
        _ => Err(Error::method()),
    }
}
