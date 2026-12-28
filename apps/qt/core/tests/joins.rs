//! A message sent to a chat taken for idle whose omp works (a turn that began while the link was down) joins that turn.

use futures_util::{SinkExt, StreamExt};
use omp_core::client::Connection;
use omp_core::follow::{send, Delivery};
use omp_core::protocol::ClientInfo;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::Message;

const KEY: &str = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

#[tokio::test]
async fn a_message_refused_because_omp_works_goes_into_its_turn() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let calls = Arc::new(Mutex::new(Vec::<Value>::new()));
    let told = Arc::clone(&calls);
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
        while let Some(Ok(Message::Text(text))) = socket.next().await {
            let frame: Value = serde_json::from_str(&text).unwrap();
            told.lock().unwrap().push(frame["args"].clone());
            let answer = if frame["args"]["params"]["streamingBehavior"].is_null() {
                json!({ "type": "result", "id": frame["id"], "ok": false,
                    "error": { "code": "agent_busy", "message": "omp is still working on something.", "retryable": true } })
            } else {
                json!({ "type": "result", "id": frame["id"], "ok": true, "value": { "resultFollows": true } })
            };
            let _ = socket.send(Message::text(answer.to_string())).await;
        }
    });
    let me = ClientInfo { name: "@omp-app/desktop".into(), version: "test".into() };
    let connection = Connection::open(&origin, KEY, me, Duration::from_secs(10)).await.unwrap();
    let answer = send(&connection, "chat-1", "go on", &[], Delivery::Prompt, Some("s1")).await;
    assert_eq!(answer.unwrap()["resultFollows"], true);
    let calls = calls.lock().unwrap();
    assert_eq!(calls.len(), 2);
    assert_eq!((&calls[0]["sendId"], &calls[0]["params"]), (&json!("s1"), &json!({ "text": "go on" })));
    // Another id: the server answers a known one as it did the first time.
    assert_eq!(calls[1]["sendId"], "s1-joins");
    assert_eq!(calls[1]["params"], json!({ "text": "go on", "streamingBehavior": "steer" }));
}
