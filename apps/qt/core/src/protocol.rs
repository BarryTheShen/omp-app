//! The app protocol's frames, as `packages/contracts/src/core/envelope.ts` defines them. The shapes are held to the
//! contracts by `tests/frames.rs`: every frame in `tests/fixtures/frames.json` (made and checked by the contracts' own
//! schemas, `tests/fixtures/frames.ts`) reads into these types and writes back to the same JSON.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// The app protocol the client speaks (`APP_PROTOCOL`).
pub const APP_PROTOCOL: &str = "omp-app/1";
/// The socket's own protocol, offered with the device's key (`SOCKET_PROTOCOL`).
pub const SOCKET_PROTOCOL: &str = "omp-app";
/// The key goes in the socket's protocols after this (`SOCKET_DEVICE_PROTOCOL_PREFIX`).
pub const SOCKET_DEVICE_PROTOCOL_PREFIX: &str = "omp-app.device.";

/// Whether `key` has a device key's shape (`DEVICE_KEY_SHAPE`, 43 characters of base64url): only such a key is offered.
pub fn is_device_key(key: &str) -> bool {
    key.len() == 43 && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClientInfo {
    pub name: String,
    pub version: String,
}

/// The lighter forms the app asks for in its hello (the contracts' `LIGHT_WANTS`): a streaming reply's increments, not the
/// whole reply again with each; a tool's result as its closed card shows it, read whole when the card opens. On one
/// evening's link the whole results of a busy chat kept everything else waiting (Dec 22).
pub const LIGHT_WANTS: [&str; 2] = ["message-deltas", "light-results"];

/// What the client sends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ClientFrame {
    Hello {
        protocols: Vec<String>,
        client: ClientInfo,
        /// What this app takes in a lighter form, from the first frame on (`LIGHT_WANTS`); an older server passes over it.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        wants: Vec<String>,
    },
    Call {
        id: String,
        port: String,
        method: String,
        args: Value,
    },
    Cancel {
        id: String,
    },
    Subscribe {
        id: String,
        stream: String,
        #[serde(rename = "afterSeq", default, skip_serializing_if = "Option::is_none")]
        after_seq: Option<u64>,
    },
    Unsubscribe {
        id: String,
        stream: String,
    },
}

/// A failed call's error (`AppError`): its code, words and whether a retry may work; the rest as the server sent it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppError {
    pub code: String,
    pub message: String,
    pub retryable: bool,
    #[serde(flatten)]
    pub details: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OmpVersion {
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Welcome {
    pub protocol: String,
    /// Changes when the server restarts; stream seqs restart with it.
    pub instance_id: String,
    pub server_version: String,
    pub omp: Option<OmpVersion>,
    pub capabilities: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Event {
    pub stream: String,
    pub seq: u64,
    /// In a replay, the first seq this frame stands for (the pieces before it were left out).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<u64>,
    pub payload: Value,
}

/// What the server sends. A result is `ok` with a value or not with an error (`ResultFrame`).
#[derive(Debug, Clone, PartialEq)]
pub enum ServerFrame {
    Welcome(Welcome),
    Result { id: String, outcome: Result<Value, AppError> },
    Event(Event),
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Wire {
    Welcome(Welcome),
    Result {
        id: String,
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        value: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<AppError>,
    },
    Event(Event),
}

#[derive(Debug, thiserror::Error)]
pub enum FrameError {
    #[error("not a frame of the app protocol: {0}")]
    Shape(#[from] serde_json::Error),
    #[error("a result frame without its {0}")]
    Missing(&'static str),
}

impl ServerFrame {
    pub fn parse(text: &str) -> Result<Self, FrameError> {
        Ok(match serde_json::from_str::<Wire>(text)? {
            Wire::Welcome(welcome) => ServerFrame::Welcome(welcome),
            Wire::Event(event) => ServerFrame::Event(event),
            Wire::Result { id, ok: true, value, .. } => {
                // A call whose value is `undefined` sends no `value`: it reads as null.
                ServerFrame::Result { id, outcome: Ok(value.unwrap_or(Value::Null)) }
            }
            Wire::Result { id, ok: false, error, .. } => ServerFrame::Result {
                id,
                outcome: Err(error.ok_or(FrameError::Missing("error"))?),
            },
        })
    }

    pub fn to_json(&self) -> Value {
        let wire = match self.clone() {
            ServerFrame::Welcome(welcome) => Wire::Welcome(welcome),
            ServerFrame::Event(event) => Wire::Event(event),
            ServerFrame::Result { id, outcome: Ok(value) } => {
                Wire::Result { id, ok: true, value: Some(value), error: None }
            }
            ServerFrame::Result { id, outcome: Err(error) } => {
                Wire::Result { id, ok: false, value: None, error: Some(error) }
            }
        };
        serde_json::to_value(wire).expect("frames always serialize")
    }
}

impl ClientFrame {
    pub fn to_text(&self) -> String {
        serde_json::to_string(self).expect("frames always serialize")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_of_any_other_shape_is_not_offered() {
        assert!(is_device_key(&"a".repeat(43)));
        assert!(is_device_key("abcdefghijklmnopqrstuvwxyzABCDEFGHIJ-_01234"));
        assert!(!is_device_key(&"a".repeat(42)));
        assert!(!is_device_key(&"a".repeat(44)));
        assert!(!is_device_key(&format!("{}=", "a".repeat(42))));
        assert!(!is_device_key(&format!("{} ", "a".repeat(42))));
    }

    #[test]
    fn a_failed_result_without_its_error_is_no_frame() {
        let text = r#"{"type":"result","id":"1","ok":false}"#;
        assert!(matches!(ServerFrame::parse(text), Err(FrameError::Missing("error"))));
    }

    #[test]
    fn a_result_without_a_value_reads_as_null() {
        let frame = ServerFrame::parse(r#"{"type":"result","id":"7","ok":true}"#).unwrap();
        assert_eq!(frame, ServerFrame::Result { id: "7".into(), outcome: Ok(Value::Null) });
    }
}
