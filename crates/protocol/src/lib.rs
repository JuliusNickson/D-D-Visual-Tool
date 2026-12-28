//! M0 public, read-only connection protocol. Never serialize private room data.
use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DatabaseStatus {
    Ready,
    NotConfigured,
    Unavailable,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HealthResponse {
    pub status: String,
    pub protocol_version: u32,
    pub database: DatabaseStatus,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ClientMessage {
    Ping { protocol_version: u32 },
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ServerMessage {
    Hello { protocol_version: u32 },
    Pong { protocol_version: u32 },
    Error { code: String, message: String },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hello_wire_contract() {
        let hello = ServerMessage::Hello {
            protocol_version: PROTOCOL_VERSION,
        };
        assert_eq!(
            serde_json::to_value(&hello).unwrap(),
            serde_json::json!({"type": "hello", "protocolVersion": 1})
        );
    }

    #[test]
    fn parses_ping_and_rejects_unknown_message() {
        assert_eq!(
            serde_json::from_str::<ClientMessage>(r#"{"type":"ping","protocolVersion":1}"#)
                .unwrap(),
            ClientMessage::Ping {
                protocol_version: 1
            }
        );
        assert!(serde_json::from_str::<ClientMessage>(r#"{"type":"move"}"#).is_err());
    }
}
