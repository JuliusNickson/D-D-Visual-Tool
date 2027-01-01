pub mod combats;
pub mod library;
pub mod multiplayer;
pub mod room;
pub mod terrain;
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    http::StatusCode,
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use protocol::{ClientMessage, DatabaseStatus, HealthResponse, ServerMessage, PROTOCOL_VERSION};
use sqlx::PgPool;

#[derive(Clone, Default)]
pub struct AppState {
    pub db: Option<PgPool>,
}

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/api/v1/ws", get(websocket))
        .with_state(state)
        .merge(room::routes())
}

async fn health(State(state): State<AppState>) -> impl IntoResponse {
    let database = match &state.db {
        None => DatabaseStatus::NotConfigured,
        Some(pool) if persistence::ready(pool).await => DatabaseStatus::Ready,
        Some(_) => DatabaseStatus::Unavailable,
    };
    let (code, status) = if database == DatabaseStatus::Unavailable {
        (StatusCode::SERVICE_UNAVAILABLE, "degraded")
    } else {
        (StatusCode::OK, "ok")
    };
    (
        code,
        Json(HealthResponse {
            status: status.into(),
            protocol_version: PROTOCOL_VERSION,
            database,
        }),
    )
}

async fn websocket(ws: WebSocketUpgrade) -> impl IntoResponse {
    ws.max_message_size(8192)
        .max_frame_size(8192)
        .on_upgrade(handle_socket)
}

async fn send(socket: &mut WebSocket, message: ServerMessage) -> Result<(), axum::Error> {
    // ServerMessage is intentionally limited to JSON-serializable fields.
    let json = serde_json::to_string(&message).map_err(axum::Error::new)?;
    socket.send(Message::Text(json.into())).await
}

async fn handle_socket(mut socket: WebSocket) {
    if send(
        &mut socket,
        ServerMessage::Hello {
            protocol_version: PROTOCOL_VERSION,
        },
    )
    .await
    .is_err()
    {
        return;
    }
    while let Some(Ok(message)) = socket.recv().await {
        let response = match message {
            Message::Text(text) => match serde_json::from_str::<ClientMessage>(&text) {
                Ok(ClientMessage::Ping {
                    protocol_version: PROTOCOL_VERSION,
                }) => ServerMessage::Pong {
                    protocol_version: PROTOCOL_VERSION,
                },
                Ok(ClientMessage::Ping { .. }) => ServerMessage::Error {
                    code: "version_mismatch".into(),
                    message: "Unsupported protocol version.".into(),
                },
                Err(_) => ServerMessage::Error {
                    code: "invalid_message".into(),
                    message: "Only protocol ping is supported in M0.".into(),
                },
            },
            Message::Close(_) => break,
            _ => continue,
        };
        if send(&mut socket, response).await.is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::{to_bytes, Body},
        http::Request,
    };
    use tower::ServiceExt;

    #[tokio::test]
    async fn health_without_database_is_explicit() {
        let response = app(AppState::default())
            .oneshot(
                Request::builder()
                    .uri("/health")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = to_bytes(response.into_body(), 4096).await.unwrap();
        let parsed: HealthResponse = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed.database, DatabaseStatus::NotConfigured);
        assert_eq!(parsed.protocol_version, PROTOCOL_VERSION);
    }
}
