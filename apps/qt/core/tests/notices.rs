//! The desktop app reads omp's other messages and the app's notices as the web app's transcript does: each case of
//! `fixtures/notices.json` (made by the web app's own functions, `fixtures/notices.ts`) must come out the same.

use omp_core::notices::{
    content_text, delivered_text, describe_notice, fmt_duration, fmt_tokens, job_rows, notice_folds, notice_start,
    split_app_notice, without_wrapper, NoticeView,
};
use serde_json::{json, Value};

fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/notices.json")).expect("notices.json is JSON")
}

fn cases<'a>(fixture: &'a Value, name: &str) -> &'a Vec<Value> {
    let cases = fixture[name].as_array().expect(name);
    assert!(!cases.is_empty(), "{name} has cases");
    cases
}

#[test]
fn numbers_read_as_the_web_app_writes_them() {
    let fixture = fixture();
    for case in cases(&fixture, "durations") {
        let ms = case["input"].as_f64().unwrap_or(f64::NAN);
        assert_eq!(fmt_duration(ms), case["output"].as_str().unwrap(), "duration {ms}");
    }
    for case in cases(&fixture, "tokens") {
        let n = case["input"].as_f64().unwrap();
        assert_eq!(fmt_tokens(n), case["output"].as_str().unwrap(), "tokens {n}");
    }
}

#[test]
fn notices_and_wrappers_split_as_the_web_app_does() {
    let fixture = fixture();
    for case in cases(&fixture, "splits") {
        let ours = split_app_notice(case["input"].as_str().unwrap()).map_or(Value::Null, |notice| json!(notice));
        assert_eq!(ours, case["output"], "message {}", case["input"]);
    }
    for case in cases(&fixture, "wrapped") {
        assert_eq!(without_wrapper(case["input"].as_str().unwrap()), case["output"].as_str().unwrap(), "text {}", case["input"]);
    }
}

#[test]
fn jobs_and_what_they_delivered_read_as_the_web_app_does() {
    let fixture = fixture();
    for case in cases(&fixture, "jobs") {
        assert_eq!(json!(job_rows(&case["input"])), case["output"], "details {}", case["input"]);
    }
    for case in cases(&fixture, "delivered") {
        assert_eq!(delivered_text(&case["input"]), case["output"].as_str().unwrap(), "content {}", case["input"]);
        assert_eq!(content_text(&case["input"]), case["text"].as_str().unwrap(), "content {}", case["input"]);
    }
}

#[test]
fn omps_messages_are_described_folded_and_started_as_the_web_app_does() {
    let fixture = fixture();
    for case in cases(&fixture, "notices") {
        let view = describe_notice(case["type"].as_str().unwrap(), &case["details"], case["text"].as_str().unwrap());
        assert_eq!(json!(view), case["output"], "notice {}", case["type"]);
        assert_eq!(notice_folds(&view), case["folds"].as_bool().unwrap(), "folds {}", case["type"]);
    }
    for case in cases(&fixture, "starts") {
        let body = case["input"].as_str().unwrap();
        assert_eq!(notice_start(body), case["output"].as_str().unwrap(), "start {body:?}");
        let view = NoticeView { known: true, heading: None, rows: vec![], body: body.to_owned() };
        assert_eq!(notice_folds(&view), case["folds"].as_bool().unwrap(), "folds {body:?}");
    }
}
