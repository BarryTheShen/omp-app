//! The older messages a chat's view asks for while the chat's omp still starts: they are read from its file at once.

use futures_util::{SinkExt, StreamExt};
use omp_core::chat::ChatState;
use omp_core::client::Connection;
use omp_core::follow::{open, OlderAsked};
use omp_core::protocol::ClientInfo;
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::Message;

const KEY: &str = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

fn said(id: &str) -> Value {
    json!({ "type": "message", "id": id, "message": { "role": "user", "content": id, "timestamp": 1 } })
}

/// A server whose chat opens only once its file's window before `b` was read, and which reads that window only once.
async fn server() -> String {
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
        let (mut opening, mut read) = (Value::Null, false);
        while let Some(Ok(Message::Text(text))) = socket.next().await {
            let frame: Value = serde_json::from_str(&text).unwrap();
            let mut answers = Vec::new();
            match (frame["method"].as_str(), frame["args"]["before"].as_str()) {
                (Some("open"), _) => opening = frame["id"].clone(),
                (Some("readEntryWindow"), None) => {
                    answers.push((frame["id"].clone(), json!({ "entries": [said("b"), said("c")], "hasOlder": true })))
                }
                (Some("readEntryWindow"), Some("b")) => {
                    read = true;
                    answers.push((frame["id"].clone(), json!({ "entries": [said("a")], "hasOlder": false })));
                }
                _ if frame["id"].is_string() => answers.push((frame["id"].clone(), json!({}))),
                _ => {}
            }
            if read && !opening.is_null() {
                answers.push((opening.take(), json!({ "threadId": "chat-1", "sessionFile": "/s.jsonl" })));
            }
            for (id, value) in answers {
                let answer = json!({ "type": "result", "id": id, "ok": true, "value": value });
                let _ = socket.send(Message::text(answer.to_string())).await;
            }
        }
    });
    origin
}

#[tokio::test]
async fn older_messages_asked_for_while_the_chat_opens_do_not_wait_for_it() {
    let me = ClientInfo { name: "@omp-app/desktop".into(), version: "test".into() };
    let connection = Connection::open(&server().await, KEY, me, Duration::from_secs(10)).await.unwrap();
    let (mut state, older) = (ChatState::new(|| 0), OlderAsked::default());
    let shown = Mutex::new(Vec::<usize>::new());
    let opening = open(
        &connection,
        "chat-1",
        Some("/s.jsonl"),
        &mut state,
        // The view is not full yet, as each window lands.
        |state| {
            shown.lock().unwrap().push(state.window_entries().len());
            older.ask();
        },
        &older,
    );
    let opened = tokio::time::timeout(Duration::from_secs(5), opening).await.expect("the older window opened the chat");
    assert_eq!(opened.unwrap().thread_id, "chat-1");
    assert_eq!(*shown.lock().unwrap(), [2, 3]);
    let ids: Vec<&str> = state.window_entries().iter().map(|entry| entry["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["a", "b", "c"]);
    // Asked for once more with nothing older: the caller hears of it.
    assert!(older.take());
    assert!(!older.take());
}
