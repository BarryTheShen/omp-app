//! Against a real, throwaway server (never one in use): pairs with a one-time code, connects with the key it got, reads
//! the server's info and its launch folder's chats, and checks that an unknown key is refused as not paired.
//! Skipped unless both are set:
//!
//!   OMP_LIVE_ORIGIN=https://<server> OMP_LIVE_CODE=<code from `omp-app pair`> cargo test --test live -- --nocapture

use omp_core::client::{Connection, Ended, WELCOME_WITHIN};
use omp_core::origin::server_origin;
use omp_core::pairing::{CodeEntered, Pairing};
use omp_core::protocol::ClientInfo;
use serde_json::json;

fn me() -> ClientInfo {
    ClientInfo { name: "@omp-app/desktop".into(), version: env!("CARGO_PKG_VERSION").into() }
}

#[tokio::test]
async fn pair_connect_and_list_chats() {
    let (Ok(origin), Ok(code)) = (std::env::var("OMP_LIVE_ORIGIN"), std::env::var("OMP_LIVE_CODE")) else {
        eprintln!("skipped: OMP_LIVE_ORIGIN and OMP_LIVE_CODE are not set");
        return;
    };
    let origin = server_origin(&origin).expect("a server address");

    let entered = Pairing::new(&origin).enter_code(&code, "omp desktop live test").await.expect("pairing answered");
    let CodeEntered::Paired { key: Some(key), .. } = entered else { panic!("not paired: {entered:?}") };

    let connection = Connection::open(&origin, &key, me(), WELCOME_WITHIN).await.expect("connected with the new key");
    eprintln!("welcome: server {} omp {:?}", connection.welcome.server_version, connection.welcome.omp);
    let info = connection.call("A0.app", "serverInfo", json!({})).await.expect("serverInfo");
    let folder = info["launchFolder"].as_str().expect("a launch folder").to_owned();
    let listed = connection
        .call("A1.sessionFileStore", "listSessions", json!({ "folder": folder, "limit": 20 }))
        .await
        .expect("listSessions");
    let sessions = listed["sessions"].as_array().expect("sessions");
    eprintln!("{} chats in {folder}", sessions.len());

    // A wrong call is the server's error, and the connection stays up.
    let wrong = connection.call("A1.sessionFileStore", "listSessions", json!({ "folder": 7 })).await;
    assert!(matches!(wrong, Err(omp_core::client::CallError::App(_))), "{wrong:?}");
    assert!(connection.ended().is_none());
    connection.close();
    assert_eq!(connection.wait_ended().await, Ended::Closed);

    // A key the server never gave is refused as not paired, so the app pairs again instead of retrying for ever.
    let refused = Connection::open(&origin, &"x".repeat(43), me(), WELCOME_WITHIN).await;
    assert!(matches!(refused, Err(Ended::Unpaired)), "{:?}", refused.err());
}
