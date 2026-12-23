//! A whole turn against a real, throwaway server (its fake model): a new chat, a message, the reply followed by its
//! events into `ChatState`, its rows, then the chat opened again from its file as another window would. Skipped unless
//! both are set:
//!
//!   OMP_LIVE_ORIGIN=https://<server> OMP_LIVE_CODE=<code from `omp-app pair`> cargo test --test live_chat -- --nocapture

use omp_core::chat::ChatState;
use omp_core::client::{Connection, WELCOME_WITHIN};
use omp_core::follow;
use omp_core::origin::server_origin;
use omp_core::pairing::{CodeEntered, Pairing};
use omp_core::protocol::ClientInfo;
use omp_core::rows::{shape, transcript};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}

#[tokio::test]
async fn a_turn_followed_live_and_read_back_from_the_file() {
    let (Ok(origin), Ok(code)) = (std::env::var("OMP_LIVE_ORIGIN"), std::env::var("OMP_LIVE_CODE")) else {
        eprintln!("skipped: OMP_LIVE_ORIGIN and OMP_LIVE_CODE are not set");
        return;
    };
    let origin = server_origin(&origin).unwrap();
    let CodeEntered::Paired { key: Some(key), .. } = Pairing::new(&origin).enter_code(&code, "omp desktop live chat").await.unwrap()
    else {
        panic!("not paired");
    };
    let me = ClientInfo { name: "@omp-app/desktop".into(), version: "test".into() };
    let connection = Connection::open(&origin, &key, me.clone(), WELCOME_WITHIN).await.unwrap();
    let info = connection.call("A0.app", "serverInfo", json!({})).await.unwrap();
    let folder = info["launchFolder"].as_str().unwrap().to_owned();

    let mut followed = follow::open_new(&connection, &folder).await.expect("a new chat");
    let mut state = ChatState::new(now);
    let started = follow::send(&connection, &followed.thread_id, "hello from the desktop", &[], follow::Delivery::Prompt, None)
        .await
        .expect("sent");
    eprintln!("prompt answered: {started}");
    let ended = tokio::time::timeout(Duration::from_secs(90), async {
        while let Some(event) = followed.events.recv().await {
            let payload: Value = event.payload;
            state.apply(&payload);
            if follow::ends_turn(&payload) {
                return true;
            }
        }
        false
    })
    .await
    .expect("the turn ended within 90 s");
    assert!(ended, "the event stream ended before the turn did");
    let rows: Vec<Value> = transcript(&state.snapshot(), &mut HashMap::new(), true).iter().map(shape).collect();
    eprintln!("live rows: {}", serde_json::to_string(&rows).unwrap());
    assert!(rows.iter().any(|row| row["kind"] == "entry" && row["blocks"].is_null()), "the message is shown");
    assert!(rows.iter().any(|row| row["blocks"].is_array()), "a reply is shown");

    // Another window opens it from its file and shows the same rows under the same keys.
    tokio::time::sleep(Duration::from_millis(500)).await;
    let second = Connection::open(&origin, &key, me, WELCOME_WITHIN).await.unwrap();
    let mut again = ChatState::new(now);
    let reopened = follow::open(&second, &followed.thread_id, None, &mut again, |_| {}, &follow::OlderAsked::default()).await.expect("opened again");
    assert!(reopened.session_file.is_some(), "the chat has its file now");
    let from_file: Vec<Value> = transcript(&again.snapshot(), &mut HashMap::new(), true).iter().map(shape).collect();
    eprintln!("file rows: {}", serde_json::to_string(&from_file).unwrap());
    let keys = |rows: &[Value]| rows.iter().map(|row| row["key"].clone()).collect::<Vec<_>>();
    assert_eq!(keys(&from_file), keys(&rows), "the file's rows keep the live rows' keys");
    follow::close(&second, &followed.thread_id).await;
}
