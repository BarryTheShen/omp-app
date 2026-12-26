//! A link that dies without closing (a plane's Wi-Fi): the check ends it, so the app says offline and connects again;
//! a slow link that still brings frames is kept.

use futures_util::{SinkExt, StreamExt};
use omp_core::client::{Connection, Ended};
use omp_core::protocol::ClientInfo;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::Message;

const KEY: &str = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

fn me() -> ClientInfo {
    ClientInfo { name: "@omp-app/desktop".into(), version: "test".into() }
}

/// A server that welcomes the app and then answers nothing; with `chatty`, it sends an event every 200 ms meanwhile.
async fn server(chatty: bool) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        // The app asks for its protocol (and its key as a second one); the server names the first, as the app's does.
        let mut socket = tokio_tungstenite::accept_hdr_async(stream, |request: &Request, mut response: Response| {
            let asked = request.headers().get("sec-websocket-protocol").and_then(|v| v.to_str().ok()).unwrap_or("");
            let first = asked.split(',').next().unwrap_or("").trim().to_owned();
            response.headers_mut().insert("sec-websocket-protocol", first.parse().unwrap());
            Ok(response)
        })
        .await
        .unwrap();
        let _hello = socket.next().await;
        let welcome = r#"{"type":"welcome","protocol":"omp-app/1","instanceId":"i","serverVersion":"t","omp":null,"capabilities":{}}"#;
        socket.send(Message::text(welcome)).await.unwrap();
        let mut seq = 0;
        loop {
            tokio::select! {
                // Every call goes unanswered, as on a link that died.
                incoming = socket.next() => if incoming.is_none() { return },
                () = tokio::time::sleep(Duration::from_millis(200)), if chatty => {
                    seq += 1;
                    let event = format!(r#"{{"type":"event","stream":"s","seq":{seq},"payload":{{}}}}"#);
                    if socket.send(Message::text(event)).await.is_err() { return }
                }
            }
        }
    });
    origin
}

#[tokio::test]
async fn a_link_that_brings_nothing_is_ended_as_lost() {
    let origin = server(false).await;
    let connection = Connection::open(&origin, KEY, me(), Duration::from_secs(5)).await.unwrap();
    assert!(!connection.check(Duration::from_millis(600)).await);
    assert!(matches!(connection.ended(), Some(Ended::Lost(words)) if words.contains("stopped answering")));
}

#[tokio::test]
async fn a_slow_link_that_still_brings_frames_is_kept() {
    let origin = server(true).await;
    let connection = Connection::open(&origin, KEY, me(), Duration::from_secs(5)).await.unwrap();
    assert!(connection.check(Duration::from_millis(600)).await);
    assert_eq!(connection.ended(), None);
}
