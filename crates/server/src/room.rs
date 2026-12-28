//! Single shared, ephemeral localhost room. No private encounter data enters this demo.
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use combat_core::{Encounter, EntityId, MoveError, DEMO_HERO};
use grid_engine::{GridPosition, StepError, FEET_PER_CELL};
use protocol::{MapView, Position, Rejection, RoomCommand, RoomEvent, TokenView, PROTOCOL_VERSION};
use std::{collections::VecDeque, sync::Arc};
use tokio::sync::{broadcast, Mutex};
use uuid::Uuid;

pub const DEMO_ROOM: &str = "demo";
const HISTORY: usize = 256;

struct Room {
    encounter: Encounter,
    changes: broadcast::Sender<RoomEvent>,
    recent: VecDeque<(Uuid, RoomCommand, RoomEvent)>,
}

type Shared = Arc<Mutex<Room>>;

pub fn routes() -> Router {
    Router::new()
        .route("/api/v1/maps/demo", get(map))
        .route("/api/v1/rooms/demo/ws", get(upgrade))
        .with_state(Arc::new(Mutex::new(Room::new())))
}

fn position(p: GridPosition) -> Position {
    Position {
        x: p.x,
        y: p.y,
        z: p.z,
    }
}

fn map_view(encounter: &Encounter) -> MapView {
    let field = encounter.map();
    MapView {
        id: DEMO_ROOM.into(),
        width: field.bounds.width,
        height: field.bounds.height,
        elevation: field.bounds.min_elevation,
        cell_feet: FEET_PER_CELL,
        floor_asset_id: "dungeon_floor_stone".into(),
        blocked: field.blocked.iter().copied().map(position).collect(),
    }
}

fn rejection(reason: MoveError) -> Rejection {
    match reason {
        MoveError::Forbidden => Rejection::Forbidden,
        MoveError::StaleRevision => Rejection::StaleRevision,
        MoveError::RevisionExhausted => Rejection::RevisionExhausted,
        MoveError::InvalidStep(error) => match error {
            StepError::Blocked => Rejection::Blocked,
            StepError::Occupied => Rejection::Occupied,
            StepError::OutsideMap => Rejection::OutsideMap,
            StepError::NotCardinal => Rejection::NotCardinal,
        },
    }
}

impl Room {
    fn new() -> Self {
        Self {
            encounter: Encounter::demo(),
            changes: broadcast::channel(64).0,
            recent: VecDeque::new(),
        }
    }

    fn snapshot(&self) -> RoomEvent {
        RoomEvent::Snapshot {
            protocol_version: PROTOCOL_VERSION,
            room_id: DEMO_ROOM.into(),
            revision: self.encounter.revision(),
            map: map_view(&self.encounter),
            tokens: self
                .encounter
                .tokens()
                .iter()
                .map(|token| TokenView {
                    entity_id: token.id.0,
                    name: token.name.into(),
                    position: position(token.position),
                    controllable: token.id == DEMO_HERO,
                    asset_id: "token_base_generic".into(),
                })
                .collect(),
        }
    }

    // Capture both under one lock so no event can fall between them.
    fn subscribe(&self) -> (RoomEvent, broadcast::Receiver<RoomEvent>) {
        (self.snapshot(), self.changes.subscribe())
    }

    fn reject(&self, request_id: Option<Uuid>, code: Rejection) -> RoomEvent {
        RoomEvent::Rejected {
            protocol_version: PROTOCOL_VERSION,
            room_id: DEMO_ROOM.into(),
            request_id,
            revision: self.encounter.revision(),
            code,
        }
    }

    // A new successful move reaches every subscriber through one ordered broadcast.
    // Errors, resync and retries go only to the requesting socket.
    fn apply(&mut self, command: RoomCommand) -> Option<RoomEvent> {
        let (version, requested_room, id) = match &command {
            RoomCommand::Move {
                protocol_version,
                room_id,
                request_id,
                ..
            } => (*protocol_version, room_id, Some(*request_id)),
            RoomCommand::Resync {
                protocol_version,
                room_id,
            } => (*protocol_version, room_id, None),
        };
        if version != PROTOCOL_VERSION {
            return Some(self.reject(id, Rejection::VersionMismatch));
        }
        if requested_room != DEMO_ROOM {
            return Some(self.reject(id, Rejection::WrongRoom));
        }
        let RoomCommand::Move {
            request_id,
            expected_revision,
            ref payload,
            ..
        } = command
        else {
            return Some(self.snapshot());
        };
        if let Some((_, old, event)) = self.recent.iter().find(|(key, _, _)| *key == request_id) {
            return Some(if old == &command {
                event.clone()
            } else {
                self.reject(id, Rejection::RequestConflict)
            });
        }
        let Position { x, y, z } = payload.destination;
        let outcome = self.encounter.move_token(
            DEMO_HERO,
            EntityId(payload.entity_id),
            expected_revision,
            GridPosition { x, y, z },
        );
        let event = match outcome {
            Ok(revision) => RoomEvent::EntityMoved {
                protocol_version: PROTOCOL_VERSION,
                room_id: DEMO_ROOM.into(),
                request_id,
                revision,
                entity_id: payload.entity_id,
                position: payload.destination,
            },
            Err(reason) => self.reject(id, rejection(reason)),
        };
        if self.recent.len() == HISTORY {
            self.recent.pop_front();
        }
        self.recent.push_back((request_id, command, event.clone()));
        if outcome.is_ok() {
            let _ = self.changes.send(event);
            None
        } else {
            Some(event)
        }
    }
}

async fn map(State(room): State<Shared>) -> Json<MapView> {
    Json(map_view(&room.lock().await.encounter))
}

fn local_host(value: &str) -> bool {
    value.parse::<axum::http::uri::Authority>().is_ok_and(|a| {
        matches!(a.host(), "127.0.0.1" | "localhost" | "[::1]") && !value.contains('@')
    })
}

fn local_request(headers: &HeaderMap) -> bool {
    let host_ok = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .is_some_and(local_host);
    // Native test clients omit Origin. Browsers must be running locally.
    host_ok
        && headers.get(header::ORIGIN).is_none_or(|v| {
            v.to_str()
                .ok()
                .and_then(|s| {
                    s.strip_prefix("http://")
                        .or_else(|| s.strip_prefix("https://"))
                })
                .is_some_and(local_host)
        })
}

async fn upgrade(
    State(room): State<Shared>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    if !local_request(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    ws.max_message_size(8192)
        .max_frame_size(8192)
        .on_upgrade(move |socket| serve(socket, room))
}

async fn write_event(socket: &mut WebSocket, event: &RoomEvent) -> Result<(), axum::Error> {
    let json = serde_json::to_string(event).map_err(axum::Error::new)?;
    socket.send(Message::Text(json.into())).await
}

async fn serve(mut socket: WebSocket, room: Shared) {
    let (initial, mut changes) = room.lock().await.subscribe();
    if write_event(&mut socket, &initial).await.is_err() {
        return;
    }
    loop {
        let event = tokio::select! {
            message = socket.recv() => {
                let command = match message {
                    Some(Ok(Message::Text(text))) => serde_json::from_str::<RoomCommand>(&text).ok(),
                    Some(Ok(Message::Binary(_))) => None,
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                    _ => break,
                };
                let mut state = room.lock().await;
                match command {
                    Some(cmd) => {
                        let Some(event) = state.apply(cmd) else { continue };
                        if matches!(event, RoomEvent::Snapshot { .. }) {
                            changes = state.changes.subscribe();
                        }
                        event
                    }
                    None => state.reject(None, Rejection::InvalidMessage),
                }
            }
            change = changes.recv() => match change {
                Ok(event) => event,
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    let (snapshot, rx) = room.lock().await.subscribe();
                    changes = rx;
                    snapshot
                }
                Err(broadcast::error::RecvError::Closed) => break,
            },
        };
        if write_event(&mut socket, &event).await.is_err() {
            break;
        }
    }
}

/// Used by the fixture exporter and by the wire-contract test.
pub fn demo_snapshot() -> RoomEvent {
    Room::new().snapshot()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restricts_browser_origins_and_hostnames() {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "127.0.0.1:3001".parse().unwrap());
        assert!(local_request(&headers));
        headers.insert(header::ORIGIN, "http://localhost:5173".parse().unwrap());
        assert!(local_request(&headers));
        headers.insert(
            header::ORIGIN,
            "https://localhost.example.org".parse().unwrap(),
        );
        assert!(!local_request(&headers));
        headers.remove(header::ORIGIN);
        headers.insert(header::HOST, "example.org".parse().unwrap());
        assert!(!local_request(&headers));
    }
}
