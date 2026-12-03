//! The desktop app's frames against the contracts': every frame in `fixtures/frames.json` (made and checked by the
//! contracts' schemas, `fixtures/frames.ts`) reads into the Rust types and writes back as the same JSON, so a field the
//! Rust side names differently, drops or adds fails here.

use omp_core::protocol::{ClientFrame, ServerFrame};
use serde_json::Value;

fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/frames.json")).expect("frames.json is JSON")
}

#[test]
fn every_client_frame_reads_and_writes_back_the_same() {
    let frames = fixture()["client"].as_array().unwrap().clone();
    assert!(frames.len() >= 7);
    for frame in frames {
        let read: ClientFrame = serde_json::from_value(frame.clone()).unwrap_or_else(|e| panic!("{frame}: {e}"));
        let written: Value = serde_json::from_str(&read.to_text()).unwrap();
        assert_eq!(written, frame);
    }
}

#[test]
fn every_server_frame_reads_and_writes_back_the_same() {
    let frames = fixture()["server"].as_array().unwrap().clone();
    assert!(frames.len() >= 7);
    for frame in frames {
        let read = ServerFrame::parse(&frame.to_string()).unwrap_or_else(|e| panic!("{frame}: {e}"));
        assert_eq!(read.to_json(), frame);
    }
}

#[test]
fn a_failed_call_keeps_the_servers_details() {
    let frames = fixture()["server"].as_array().unwrap().clone();
    let failed = frames.iter().find(|f| f["ok"] == Value::Bool(false)).unwrap();
    let ServerFrame::Result { outcome: Err(error), .. } = ServerFrame::parse(&failed.to_string()).unwrap() else {
        panic!("not a failed result");
    };
    assert_eq!(error.code, "not_found");
    assert!(!error.retryable);
    assert_eq!(error.details["notFoundReason"], "chat_gone");
}
