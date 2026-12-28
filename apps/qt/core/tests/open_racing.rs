//! A try that stalls (a lost handshake packet on a lossy link) gets a spare beside it, which the server welcomes first.

use futures_util::{SinkExt, StreamExt};
use omp_core::client::Connection;
use omp_core::protocol::ClientInfo;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::Message;

const KEY: &str = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
const WELCOME: &str =
    r#"{"type":"welcome","protocol":"omp-app/1","instanceId":"i","serverVersion":"t","omp":null,"capabilities":{}}"#;

fn me() -> ClientInfo {
    ClientInfo { name: "@omp-app/desktop".into(), version: "test".into() }
}

/// A server that leaves its first connection unwelcomed (it never answers the hello) and welcomes the others at once.
async fn server(accepted: Arc<AtomicUsize>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            let number = accepted.fetch_add(1, Ordering::SeqCst) + 1;
            tokio::spawn(async move {
                let mut socket = tokio_tungstenite::accept_hdr_async(stream, |request: &Request, mut response: Response| {
                    let asked = request.headers().get("sec-websocket-protocol").and_then(|v| v.to_str().ok()).unwrap_or("");
                    let first = asked.split(',').next().unwrap_or("").trim().to_owned();
                    response.headers_mut().insert("sec-websocket-protocol", first.parse().unwrap());
                    Ok(response)
                })
                .await
                .unwrap();
                let _hello = socket.next().await;
                if number > 1 {
                    let _ = socket.send(Message::text(WELCOME)).await;
                }
                while socket.next().await.is_some() {}
            });
        }
    });
    origin
}

#[tokio::test]
async fn a_try_that_stalls_gets_a_spare_which_is_welcomed_first() {
    let accepted = Arc::new(AtomicUsize::new(0));
    let origin = server(Arc::clone(&accepted)).await;
    let started = Instant::now();
    let connection =
        Connection::open_racing(&origin, KEY, me(), Duration::from_secs(10), Duration::from_millis(300)).await;
    assert!(connection.is_ok());
    // The spare's welcome, soon after it went: not the stalled try's limit of 10 s.
    assert!(started.elapsed() < Duration::from_secs(3));
    assert_eq!(accepted.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn a_try_welcomed_in_time_gets_no_spare() {
    let accepted = Arc::new(AtomicUsize::new(1));
    let origin = server(Arc::clone(&accepted)).await;
    let connection =
        Connection::open_racing(&origin, KEY, me(), Duration::from_secs(10), Duration::from_millis(1_500)).await;
    assert!(connection.is_ok());
    tokio::time::sleep(Duration::from_millis(1_700)).await;
    assert_eq!(accepted.load(Ordering::SeqCst), 2);
}
