//! Opt-in, single-DM development routes. Never mount these on the demo sockets.
pub(crate) mod combats;
pub mod guests;
mod practice;
mod profiles;
mod skirmishes;
mod targeting;
mod walks;
use axum::{
    body::to_bytes,
    extract::{Path, Query, Request, State},
    http::{header, HeaderMap, Method, StatusCode as Status},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::any,
    Json, Router,
};
use persistence::templates::{self, StoreError};
use protocol::template::{
    parse_template, CreateTestEncounter, LibraryCode as Code, LibraryError, Problem, SavedTemplate,
    TemplateId, TestEncounter, TestEncounterId, ValidatedTemplate, MAX_BYTES,
};
use sqlx::PgPool;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

#[derive(Clone)]
pub struct Editor {
    port: u16,
    rooms: Option<guests::Rooms>,
    key: Uuid,
    walk: Arc<Mutex<Option<walks::Session>>>,
    skirmish: Arc<Mutex<Option<skirmishes::Session>>>,
    practice: Arc<Mutex<Option<practice::Session>>>,
    encounter: Arc<Mutex<Option<Arc<TestEncounter>>>>,
}

impl Editor {
    pub fn with_rooms(mut self, rooms: guests::Rooms) -> Self {
        self.rooms = Some(rooms);
        self
    }
    pub fn new(port: u16) -> Option<Self> {
        (port != 0).then(|| Self {
            port,
            rooms: None,
            key: Uuid::new_v4(),
            encounter: Arc::default(),
            practice: Arc::default(),
            walk: Arc::default(),
            skirmish: Arc::default(),
        })
    }

    fn same_origin(&self, req: &Request) -> bool {
        let headers = req.headers();
        let host = format!("127.0.0.1:{}", self.port);
        let origin = format!("http://{host}");
        let matches = |name: &str, value: &str| {
            let mut entries = headers.get_all(name).iter();
            entries.next().is_some_and(|h| h == value) && entries.next().is_none()
        };
        matches("host", &host)
            && (matches("origin", &origin)
                || (*req.method() == Method::GET && !headers.contains_key(header::ORIGIN)))
            && matches("sec-fetch-site", "same-origin")
    }

    fn allows(&self, req: &Request) -> bool {
        let mut credentials = req.headers().get_all(header::AUTHORIZATION).iter();
        self.same_origin(req)
            && credentials
                .next()
                .is_some_and(|h| h == format!("Bearer {}", self.key).as_str())
            && credentials.next().is_none()
    }
}

struct Error(Status, LibraryError);

impl Error {
    fn new(status: Status, code: Code, message: &str) -> Self {
        Self(
            status,
            LibraryError {
                code,
                message: message.into(),
                issues: vec![],
            },
        )
    }
    fn bad() -> Self {
        Self::new(
            Status::BAD_REQUEST,
            Code::InvalidRequest,
            "Invalid library request.",
        )
    }
    fn size() -> Self {
        Self::new(
            Status::PAYLOAD_TOO_LARGE,
            Code::TooLarge,
            "Maps cannot exceed 2 MiB.",
        )
    }
    fn method() -> Self {
        Self::new(
            Status::METHOD_NOT_ALLOWED,
            Code::MethodNotAllowed,
            "Unsupported library operation.",
        )
    }
}

impl From<StoreError> for Error {
    fn from(value: StoreError) -> Self {
        match value {
            StoreError::Missing => Self::new(
                Status::NOT_FOUND,
                Code::NotFound,
                "Library or map unavailable. Reload Maps to refresh the local session.",
            ),
            StoreError::Stale => Self::new(
                Status::PRECONDITION_FAILED,
                Code::Conflict,
                "This map changed. Reload it or save your changes as a copy.",
            ),
            StoreError::Unavailable => Self::new(
                Status::SERVICE_UNAVAILABLE,
                Code::Unavailable,
                "Map storage is unavailable. Check PostgreSQL and retry.",
            ),
            StoreError::Unsupported => Self::new(
                Status::UNPROCESSABLE_ENTITY,
                Code::InvalidTemplate,
                "This stored map cannot be read by this version.",
            ),
        }
    }
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(self.1)).into_response()
    }
}

// A single trusted local developer per process. Keep the capability out of cookies
// (shared across localhost ports), browser storage and the demo endpoints.
async fn session(State(editor): State<Editor>, req: Request) -> Response {
    if req.method() != Method::POST || !editor.same_origin(&req) {
        return Error::from(StoreError::Missing).into_response();
    }
    (
        [(header::CACHE_CONTROL, "no-store")],
        editor.key.to_string(),
    )
        .into_response()
}

async fn guard(State(editor): State<Editor>, req: Request, next: Next) -> Response {
    let mut response = if editor.allows(&req) {
        next.run(req).await
    } else {
        Error::from(StoreError::Missing).into_response()
    };
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

pub fn routes(db: Option<PgPool>, editor: Editor) -> Router {
    let admin = editor.rooms.clone().map(guests::admin).unwrap_or_default();
    Router::new()
        .route("/api/v1/map-templates/{id}/combats", any(combats::create))
        .route("/api/v1/combats/{id}", any(combats::read))
        .route("/api/v1/combats/{id}/commands", any(combats::command))
        .route("/api/v1/combats/{id}/history", any(combats::history))
        .route("/api/v1/combats/{id}/targeting", any(targeting::preview))
        .route("/api/v1/combats/{id}/abilities", any(targeting::abilities))
        .route("/api/v1/profiles", any(profiles::collection))
        .route("/api/v1/profiles/{id}", any(profiles::item))
        .route("/api/v1/map-templates", any(collection))
        .route("/api/v1/map-templates/{id}", any(item))
        .with_state(db.clone())
        .merge(
            Router::new()
                .route(
                    "/api/v1/map-templates/{id}/test-encounters",
                    any(create_encounter),
                )
                .route(
                    "/api/v1/map-templates/{id}/skirmishes",
                    any(skirmishes::start),
                )
                .route("/api/v1/profiles/{id}/practice", any(practice::start))
                .with_state((db, editor.clone())),
        )
        .merge(
            Router::new()
                .route("/api/v1/skirmishes/{id}", any(skirmishes::read))
                .nest(
                    "/api/v1/skirmishes/{id}/combatants/{who}",
                    skirmishes::combatant_routes(),
                )
                .route("/api/v1/walks", any(walks::start))
                .route("/api/v1/walks/{id}", any(walks::read))
                .route("/api/v1/walks/{id}/preview", any(walks::preview))
                .route("/api/v1/walks/{id}/move", any(walks::commit))
                .route("/api/v1/practice/{id}", any(practice::read))
                .route("/api/v1/practice/{id}/damage", any(practice::damage))
                .route("/api/v1/test-encounters/{id}", any(read_encounter))
                .with_state(editor.clone()),
        )
        .merge(admin)
        .route_layer(middleware::from_fn_with_state(editor.clone(), guard))
        .merge(
            Router::new()
                .route("/api/v1/editor-session", any(session))
                .with_state(editor),
        )
}

fn revision(headers: &HeaderMap) -> Result<i32, Error> {
    let mut values = headers.get_all(header::IF_MATCH).iter();
    let header = values.next().ok_or_else(|| {
        Error::new(
            Status::PRECONDITION_REQUIRED,
            Code::RevisionRequired,
            "Supply the saved revision.",
        )
    })?;
    let n = header
        .to_str()
        .ok()
        .and_then(|v| v.strip_prefix('"'))
        .and_then(|v| v.strip_suffix('"'))
        .and_then(|v| v.parse::<i32>().ok())
        .ok_or_else(Error::bad)?;
    if n < 1 || header != format!(r#""{n}""#).as_str() || values.next().is_some() {
        return Err(Error::bad());
    }
    Ok(n)
}

fn require_json(req: &Request) -> Result<(), Error> {
    let mut types = req.headers().get_all(header::CONTENT_TYPE).iter();
    let mime = types
        .next()
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next());
    if !mime.is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json"))
        || types.next().is_some()
    {
        return Err(Error::new(
            Status::UNSUPPORTED_MEDIA_TYPE,
            Code::InvalidRequest,
            "Expected application/json.",
        ));
    }
    Ok(())
}

async fn json_body(req: Request) -> Result<axum::body::Bytes, Error> {
    require_json(&req)?;
    to_bytes(req.into_body(), MAX_BYTES)
        .await
        .map_err(|_| Error::size())
}

async fn document(req: Request) -> Result<ValidatedTemplate, Error> {
    let bytes = json_body(req).await?;
    parse_template(&bytes).map_err(|issue| {
        if issue.problem == Problem::InvalidDocument
            && serde_json::from_slice::<serde_json::Value>(&bytes).is_err()
        {
            return Error::bad();
        }
        let mut error = Error::new(
            Status::UNPROCESSABLE_ENTITY,
            Code::InvalidTemplate,
            "Check the map contents and schema version.",
        );
        error.1.issues.push(issue);
        error
    })
}

fn saved(status: Status, map: SavedTemplate) -> Response {
    (
        status,
        [(header::ETAG, format!(r#""{}""#, map.revision))],
        Json(map),
    )
        .into_response()
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Page {
    cursor: Option<String>,
}

async fn collection(State(db): State<Option<PgPool>>, req: Request) -> Result<Response, Error> {
    let pool = db.as_ref().ok_or(StoreError::Unavailable)?;
    match *req.method() {
        Method::GET => {
            let Query(page) = Query::<Page>::try_from_uri(req.uri()).map_err(|_| Error::bad())?;
            let after = page
                .cursor
                .map(|s| {
                    Uuid::parse_str(&s)
                        .map(TemplateId)
                        .map_err(|_| Error::bad())
                })
                .transpose()?;
            Ok(Json(templates::list(pool, after).await?).into_response())
        }
        Method::POST => Ok(saved(
            Status::CREATED,
            templates::create(pool, document(req).await?).await?,
        )),
        _ => Err(Error::method()),
    }
}

async fn item(
    State(db): State<Option<PgPool>>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    let pool = db.as_ref().ok_or(StoreError::Unavailable)?;
    let id = TemplateId(Uuid::parse_str(&raw).map_err(|_| Error::bad())?);
    match *req.method() {
        Method::GET => Ok(saved(Status::OK, templates::get(pool, id).await?)),
        Method::PUT => Ok(saved(
            Status::OK,
            templates::update(pool, id, revision(req.headers())?, document(req).await?).await?,
        )),
        Method::DELETE => {
            templates::delete(pool, id, revision(req.headers())?).await?;
            Ok(Status::NO_CONTENT.into_response())
        }
        _ => Err(Error::method()),
    }
}

async fn create_encounter(
    State((db, editor)): State<(Option<PgPool>, Editor)>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::POST {
        return Err(Error::method());
    }
    let id = TemplateId(Uuid::parse_str(&raw).map_err(|_| Error::bad())?);
    let input: CreateTestEncounter =
        serde_json::from_slice(&json_body(req).await?).map_err(|_| Error::bad())?;
    if input.expected_revision < 1 {
        return Err(Error::bad());
    }
    // get validates one complete row. Never combine a separate revision lookup
    // with a later document read or accept a caller-supplied snapshot.
    let saved = templates::get(db.as_ref().ok_or(StoreError::Unavailable)?, id).await?;
    if saved.revision != input.expected_revision {
        return Err(Error::new(
            Status::CONFLICT,
            Code::Conflict,
            "This map changed. Reload it before creating a test encounter.",
        ));
    }
    let snapshot = TestEncounter::capture(TestEncounterId(Uuid::new_v4()), &saved);
    let source = snapshot.source;
    *editor.encounter.lock().await = Some(Arc::new(snapshot));
    Ok((Status::CREATED, Json(source)).into_response())
}

async fn read_encounter(
    State(editor): State<Editor>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::GET {
        return Err(Error::method());
    }
    let id = TestEncounterId(Uuid::parse_str(&raw).map_err(|_| Error::bad())?);
    let current = editor.encounter.lock().await.clone();
    let snapshot = current.filter(|e| e.source.id == id).ok_or_else(|| {
        Error::new(
            Status::NOT_FOUND,
            Code::NotFound,
            "This test encounter expired or was replaced.",
        )
    })?;
    Ok(Json(snapshot.as_ref()).into_response())
}
