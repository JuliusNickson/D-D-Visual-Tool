//! Process-local saved rooms. The guest listener is separate from editor routes.
mod sync;
use super::*;
use crate::multiplayer::{Projection, Reveal, RoomPermissions};
use combat_core::EncounterId;
use protocol::multiplayer::*;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

const INVITE: u32 = 900;
const SESSION: u32 = 8 * 3600;
type DigestKey = [u8; 32];
type Denial = Status;
const DENIED: Status = Status::NOT_FOUND;

fn issue() -> (String, DigestKey) {
    let secret = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let digest = Sha256::digest(secret.as_bytes()).into();
    (secret, digest)
}

struct Grant {
    digest: DigestKey,
    active: bool,
    stream: sync::Cursor,
    until: Instant,
}

struct Room {
    fight: EncounterId,
    dm: Uuid,
    permissions: RoomPermissions,
    grants: HashMap<Uuid, Grant>,
}

impl Room {
    fn prune(&mut self, now: Instant) {
        self.grants.retain(|id, g| {
            if now < g.until {
                return true;
            }
            let _ = self.permissions.revoke(self.dm, *id);
            false
        });
    }

    fn lookup(&self, secret: &str, active: bool, now: Instant) -> Result<Uuid, Denial> {
        let digest: DigestKey = Sha256::digest(secret.as_bytes()).into();
        self.grants
            .iter()
            .find(|(_, g)| g.active == active && now < g.until && g.digest == digest)
            .map(|(id, _)| *id)
            .ok_or(DENIED)
    }

    fn redeem(&mut self, secret: &str, now: Instant) -> Result<AudienceSession, Denial> {
        let id = self.lookup(secret, false, now)?;
        let (session, digest) = issue();
        self.grants.insert(
            id,
            Grant {
                digest,
                active: true,
                stream: Default::default(),
                until: now + Duration::from_secs(SESSION.into()),
            },
        );
        Ok(AudienceSession {
            session,
            expires_in_seconds: SESSION,
        })
    }
}

#[derive(Default)]
struct Registry {
    rooms: HashMap<Uuid, Room>,
    window: Option<Instant>,
    requests: u32,
}

#[derive(Clone)]
pub struct Rooms {
    db: PgPool,
    port: u16,
    registry: Arc<Mutex<Registry>>,
    sockets: Arc<tokio::sync::Semaphore>,
}

impl Rooms {
    pub fn new(db: PgPool, port: u16) -> Self {
        Self {
            db,
            port,
            registry: Arc::default(),
            sockets: Arc::new(tokio::sync::Semaphore::new(32)),
        }
    }

    pub fn audience(self) -> Router {
        Router::new()
            .route("/api/v1/guest/{room}/join", any(join))
            .route("/api/v1/guest/{room}/ws", axum::routing::get(sync::upgrade))
            .route("/api/v1/guest/{room}/commands", any(sync::command))
            .route("/api/v1/guest/{room}/snapshot", any(snapshot))
            .route_layer(middleware::from_fn_with_state(self.clone(), guest_guard))
            .with_state(self)
    }
}

pub(super) fn admin(rooms: Rooms) -> Router {
    Router::new()
        .route("/api/v1/combats/{fight}/rooms", any(create))
        .route("/api/v1/saved-rooms/{room}/invitations", any(invite))
        .route("/api/v1/saved-rooms/{room}/members/{member}", any(revoke))
        .route("/api/v1/saved-rooms/{room}", any(close))
        .with_state(rooms)
}

async fn guest_guard(State(state): State<Rooms>, req: Request, next: Next) -> Response {
    let allowed = guest_origin(&req, state.port);
    let mut response = if allowed {
        let mut registry = state.registry.lock().await;
        let now = Instant::now();
        if registry
            .window
            .is_none_or(|start| now.duration_since(start) >= Duration::from_secs(60))
        {
            registry.window = Some(now);
            registry.requests = 0;
        }
        if registry.requests >= 240 {
            Status::TOO_MANY_REQUESTS.into_response()
        } else {
            registry.requests += 1;
            drop(registry);
            next.run(req).await
        }
    } else {
        DENIED.into_response()
    };
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

async fn create(
    State(state): State<Rooms>,
    Path(fight): Path<Uuid>,
    req: Request,
) -> Result<Json<SavedRoom>, Denial> {
    if req.method() != Method::POST {
        return Err(Status::METHOD_NOT_ALLOWED);
    }
    let fight = EncounterId(fight);
    crate::combats::load(&state.db, fight)
        .await
        .map_err(|_| DENIED)?;
    let mut registry = state.registry.lock().await;
    if registry.rooms.len() >= 16 {
        return Err(Status::CONFLICT);
    }
    let room_id = Uuid::new_v4();
    let dm = Uuid::new_v4();
    registry.rooms.insert(
        room_id,
        Room {
            fight,
            dm,
            permissions: RoomPermissions::new(fight.0, dm).map_err(|_| DENIED)?,
            grants: HashMap::new(),
        },
    );
    Ok(Json(SavedRoom { room_id }))
}

async fn invite(
    State(state): State<Rooms>,
    Path(id): Path<Uuid>,
    req: Request,
) -> Result<Json<RoomInvitation>, Denial> {
    let spec: InviteSpec = walks::input(req, 256 * 1024)
        .await
        .map_err(|_| Status::BAD_REQUEST)?;
    let fight = state
        .registry
        .lock()
        .await
        .rooms
        .get(&id)
        .ok_or(DENIED)?
        .fight;
    let full = combats::view(
        crate::combats::load(&state.db, fight)
            .await
            .map_err(|_| DENIED)?,
    );
    let map = &full.document.map_data;
    let valid_cells: std::collections::HashSet<_> = map
        .surfaces
        .iter()
        .map(|s| protocol::template::MapCell {
            x: s.x,
            y: s.y,
            z: s.z,
        })
        .chain(full.terrain.collapsed.iter().copied())
        .collect();
    let objects: std::collections::HashSet<_> = map
        .edges
        .iter()
        .map(|e| e.id)
        .chain(map.connections.iter().map(|c| c.id))
        .chain(map.props.iter().map(|p| p.id))
        .collect();
    if spec.cells.len() > valid_cells.len()
        || spec.objects.len() > objects.len()
        || spec.tokens.len() > full.combatants.len()
        || spec.cells.iter().any(|c| !valid_cells.contains(c))
        || spec.objects.iter().any(|i| !objects.contains(i))
        || spec
            .tokens
            .iter()
            .any(|t| !full.combatants.iter().any(|c| c.id == *t))
    {
        return Err(Status::BAD_REQUEST);
    }
    let mut registry = state.registry.lock().await;
    let room = registry.rooms.get_mut(&id).ok_or(DENIED)?;
    let now = Instant::now();
    room.prune(now);
    let member_id = Uuid::new_v4();
    room.permissions
        .set_member(room.dm, member_id, spec.role, &spec.owned, &full)
        .map_err(|_| Status::CONFLICT)?;
    room.permissions
        .reveal(
            room.dm,
            member_id,
            Reveal::new(spec.cells, spec.objects, spec.tokens),
        )
        .map_err(|_| DENIED)?;
    let (invite, digest) = issue();
    room.grants.insert(
        member_id,
        Grant {
            digest,
            active: false,
            stream: Default::default(),
            until: now + Duration::from_secs(INVITE.into()),
        },
    );
    Ok(Json(RoomInvitation {
        member_id,
        invite,
        expires_in_seconds: INVITE,
    }))
}

async fn revoke(
    State(state): State<Rooms>,
    Path((id, member)): Path<(Uuid, Uuid)>,
    req: Request,
) -> Result<Status, Denial> {
    if req.method() != Method::DELETE {
        return Err(Status::METHOD_NOT_ALLOWED);
    }
    let mut registry = state.registry.lock().await;
    let room = registry.rooms.get_mut(&id).ok_or(DENIED)?;
    room.permissions
        .revoke(room.dm, member)
        .map_err(|_| DENIED)?;
    room.grants.remove(&member);
    Ok(Status::NO_CONTENT)
}

async fn close(
    State(state): State<Rooms>,
    Path(id): Path<Uuid>,
    req: Request,
) -> Result<Status, Denial> {
    if req.method() != Method::DELETE {
        return Err(Status::METHOD_NOT_ALLOWED);
    }
    state
        .registry
        .lock()
        .await
        .rooms
        .remove(&id)
        .ok_or(DENIED)?;
    Ok(Status::NO_CONTENT)
}

async fn join(
    State(state): State<Rooms>,
    Path(id): Path<Uuid>,
    req: Request,
) -> Result<Json<AudienceSession>, Denial> {
    let input: RedeemInvitation = walks::input(req, 512).await.map_err(|_| DENIED)?;
    let mut registry = state.registry.lock().await;
    let room = registry.rooms.get_mut(&id).ok_or(DENIED)?;
    room.redeem(&input.invite, Instant::now()).map(Json)
}

async fn snapshot(
    State(state): State<Rooms>,
    Path(id): Path<Uuid>,
    req: Request,
) -> Result<Json<AudienceCombatView>, Denial> {
    if req.method() != Method::GET {
        return Err(DENIED);
    }
    let token = bearer(&req)?;
    let fight = {
        let registry = state.registry.lock().await;
        let room = registry.rooms.get(&id).ok_or(DENIED)?;
        room.lookup(token, true, Instant::now())?;
        room.fight
    };
    let saved = crate::combats::load(&state.db, fight)
        .await
        .map_err(|_| DENIED)?;
    // Recheck after database I/O so revocation or closure during load takes effect.
    let registry = state.registry.lock().await;
    let room = registry.rooms.get(&id).ok_or(DENIED)?;
    let member = room.lookup(token, true, Instant::now())?;
    match room
        .permissions
        .project_saved(member, saved)
        .map_err(|_| DENIED)?
    {
        Projection::Audience(view) => Ok(Json(*view)),
        Projection::Dm(_) => Err(DENIED),
    }
}

fn bearer(req: &Request) -> Result<&str, Denial> {
    let mut headers = req.headers().get_all(header::AUTHORIZATION).iter();
    let token = headers
        .next()
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .ok_or(DENIED)?;
    if headers.next().is_some() || token.len() != 64 {
        return Err(DENIED);
    }
    Ok(token)
}

fn guest_origin(req: &Request, port: u16) -> bool {
    let host = format!("127.0.0.1:{}", port);
    let matches = |name: &str, value: &str| {
        let mut it = req.headers().get_all(name).iter();
        it.next().is_some_and(|h| h == value) && it.next().is_none()
    };
    req.uri().query().is_none()
        && matches("host", &host)
        && matches("sec-fetch-site", "same-origin")
        && (matches("origin", &format!("http://{host}"))
            || (req.method() == Method::GET && !req.headers().contains_key(header::ORIGIN)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_expire_at_boundary_and_change_purpose() {
        let now = Instant::now();
        let dm = Uuid::new_v4();
        let fight = EncounterId(Uuid::new_v4());
        let (invite, digest) = issue();
        let mut room = Room {
            dm,
            fight,
            permissions: RoomPermissions::new(fight.0, dm).unwrap(),
            grants: HashMap::from([(
                Uuid::new_v4(),
                Grant {
                    active: false,
                    stream: Default::default(),
                    digest,
                    until: now + Duration::from_secs(1),
                },
            )]),
        };
        assert!(room.lookup(&invite, true, now).is_err());
        assert!(room.redeem(&invite, now + Duration::from_secs(1)).is_err());
        let session = room.redeem(&invite, now).unwrap().session;
        assert!(room.redeem(&invite, now).is_err());
        assert!(room.redeem(&session, now).is_err());
        assert!(room.lookup(&session, true, now).is_ok());
        assert!(room
            .lookup(&session, true, now + Duration::from_secs(SESSION.into()))
            .is_err());
    }

    #[tokio::test]
    async fn origin_and_shared_guest_rate_budget() {
        use axum::body::Body;
        use tower::ServiceExt;
        let db = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/test")
            .unwrap();
        let rooms = Rooms::new(db, 3012);
        let router = rooms.clone().audience();
        let path = format!("/api/v1/guest/{}/join", Uuid::new_v4());
        let request = |origin: &str| {
            Request::post(&path)
                .header("host", "127.0.0.1:3012")
                .header("origin", origin)
                .header("sec-fetch-site", "same-origin")
                .header("content-type", "application/json")
                .body(Body::from("{}"))
                .unwrap()
        };
        let origin = "http://127.0.0.1:3012";
        let mut duplicate = request(origin);
        duplicate
            .headers_mut()
            .append("origin", origin.parse().unwrap());
        for req in [duplicate, request("http://127.0.0.1:5173")] {
            let response = router.clone().oneshot(req).await.unwrap();
            assert_eq!(response.status(), 404);
            assert_eq!(response.headers()["cache-control"], "no-store");
        }
        assert_eq!(rooms.registry.lock().await.requests, 0);
        for _ in 0..240 {
            assert_eq!(
                router
                    .clone()
                    .oneshot(request(origin))
                    .await
                    .unwrap()
                    .status(),
                404
            );
        }
        assert_eq!(router.oneshot(request(origin)).await.unwrap().status(), 429);
    }
}
