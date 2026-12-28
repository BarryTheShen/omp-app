//! The person's own words under a thread's entries: they come beside its entries, and those held stay when they cannot be
//! read.

use futures_util::{SinkExt, StreamExt};
use omp_core::client::Connection;
use omp_core::protocol::ClientInfo;
use omp_core::threads;
use serde_json::{json, Value};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::Message;

const KEY: &str = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

/// A server with the thread `t1`, which answers `quotes` with `said`, null: with an error.
async fn linked(quotes: &str, said: Value) -> Connection {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let welcome = json!({ "type": "welcome", "protocol": "omp-app/1", "instanceId": "i", "serverVersion": "t",
        "omp": null, "capabilities": { "host.quotes": { "state": quotes } } });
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
        let _ = socket.send(Message::text(welcome.to_string())).await;
        while let Some(Ok(Message::Text(text))) = socket.next().await {
            let frame: Value = serde_json::from_str(&text).unwrap();
            let answer = match frame["method"].as_str() {
                Some("quotes") if said.is_null() => {
                    json!({ "type": "result", "id": frame["id"], "ok": false, "error": { "code": "internal", "message": "No." } })
                }
                Some("quotes") => {
                    assert_eq!(frame["args"], json!({ "id": "t1" }));
                    json!({ "type": "result", "id": frame["id"], "ok": true, "value": { "threads": said } })
                }
                Some("read") => json!({ "type": "result", "id": frame["id"], "ok": true,
                    "value": { "summary": { "id": "t1", "entries": 1 }, "entries": [{ "id": "e1", "at": 1 }] } }),
                _ => json!({ "type": "result", "id": frame["id"], "ok": true, "value": {} }),
            };
            let _ = socket.send(Message::text(answer.to_string())).await;
        }
    });
    let me = ClientInfo { name: "@omp-app/desktop".into(), version: "test".into() };
    Connection::open(&origin, KEY, me, Duration::from_secs(10)).await.unwrap()
}

#[tokio::test]
async fn a_thread_comes_with_the_persons_words_and_keeps_those_held_when_they_fail() {
    let words = |said: &str| json!({ "e1": [{ "thread": "t2", "entry": "e2", "title": "The letter", "at": 1, "words": said }] });
    let kept = json!({ "summary": { "id": "t1" }, "entries": [], "quotes": words("before") });
    let read = |connection: Connection| {
        let kept = kept.clone();
        async move { threads::read(&connection, "t1", Some(kept)).await.unwrap() }
    };
    let there = read(linked("available", json!({ "t1": words("now"), "t2": words("another's") })).await).await;
    assert_eq!(there["quotes"], words("now"));
    assert_eq!(there["entries"][0]["id"], "e1");
    // None stand there any more.
    assert_eq!(read(linked("available", json!({})).await).await.get("quotes"), None);
    // The thread shows all the same when they cannot be read, and an older server is not asked.
    assert_eq!(read(linked("available", Value::Null).await).await["quotes"], words("before"));
    assert_eq!(read(linked("unavailable", json!({ "t1": words("never asked") })).await).await["quotes"], words("before"));
}
