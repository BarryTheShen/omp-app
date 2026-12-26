//! A chat opened after the server let its first events go: what omp has of the reply so far comes in its place among the
//! events, so the pieces after it have something to add to.

use futures_util::{SinkExt, StreamExt};
use omp_core::client::{Connection, HISTORY_LOST};
use omp_core::protocol::ClientInfo;
use serde_json::{json, Value};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::Message;

const KEY: &str = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
const STREAM: &str = "A0.chatSession/event/chat-1";

/// A server whose replay of the chat starts too late; `answers_live`: whether its chat host knows `live_events`.
async fn server(answers_live: bool) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let mut socket = tokio_tungstenite::accept_hdr_async(stream, |request: &Request, mut response: Response| {
            let asked = request.headers().get("sec-websocket-protocol").and_then(|v| v.to_str().ok()).unwrap_or("");
            let first = asked.split(',').next().unwrap_or("").trim().to_owned();
            response.headers_mut().insert("sec-websocket-protocol", first.parse().unwrap());
            Ok(response)
        })
        .await
        .unwrap();
        let _hello = socket.next().await;
        let welcome = json!({ "type": "welcome", "protocol": "omp-app/1", "instanceId": "i", "serverVersion": "t",
            "omp": null, "capabilities": {} });
        let _ = socket.send(Message::text(welcome.to_string())).await;
        let piece = |seq: u64, text: &str| {
            json!({ "type": "event", "stream": STREAM, "seq": seq,
                "payload": { "kind": "event", "event": { "type": "message_update", "delta": text } } })
        };
        while let Some(Ok(Message::Text(text))) = socket.next().await {
            let frame: Value = serde_json::from_str(&text).unwrap();
            let id = frame["id"].clone();
            let said = match (frame["type"].as_str().unwrap(), frame.get("afterSeq").is_some()) {
                ("subscribe", true) => vec![json!({ "type": "result", "id": id, "ok": false,
                    "error": { "code": "conflict", "message": "gone", "retryable": false } })],
                ("subscribe", false) => {
                    vec![json!({ "type": "result", "id": id, "ok": true, "value": null }), piece(700, "before ")]
                }
                ("call", _) if answers_live => vec![
                    json!({ "type": "result", "id": id, "ok": true, "value": { "events": [
                        { "type": "message_start", "message": { "role": "assistant", "content": "so far" } } ] } }),
                    piece(701, "after"),
                ],
                ("call", _) => vec![
                    json!({ "type": "result", "id": id, "ok": false,
                        "error": { "code": "invalid_args", "message": "unknown method", "retryable": false } }),
                    piece(701, "after"),
                ],
                _ => Vec::new(),
            };
            for frame in said {
                let _ = socket.send(Message::text(frame.to_string())).await;
            }
        }
    });
    origin
}

/// What the stream brought, in order: each payload's kind or its event's type.
async fn brought(answers_live: bool, count: usize) -> Vec<String> {
    let origin = server(answers_live).await;
    let me = ClientInfo { name: "@omp-app/desktop".into(), version: "test".into() };
    let connection = Connection::open(&origin, KEY, me, Duration::from_secs(10)).await.unwrap();
    let mut events = connection.subscribe(STREAM, Some(0)).unwrap();
    let mut seen = Vec::new();
    while seen.len() < count {
        let event = tokio::time::timeout(Duration::from_secs(5), events.recv()).await.unwrap().unwrap();
        let kind = event.payload["event"]["type"].as_str().or(event.payload["kind"].as_str()).unwrap();
        let text = event.payload["event"]["delta"].as_str().unwrap_or_default().trim();
        seen.push(format!("{kind} {text}").trim().to_owned());
    }
    seen
}

#[tokio::test]
async fn a_reply_under_way_comes_between_the_events_before_and_after_it() {
    assert_eq!(brought(true, 4).await, [HISTORY_LOST, "message_update before", "message_start", "message_update after"]);
}

#[tokio::test]
async fn a_chat_host_that_does_not_know_the_call_leaves_the_events_as_they_come() {
    assert_eq!(brought(false, 3).await, [HISTORY_LOST, "message_update before", "message_update after"]);
}
