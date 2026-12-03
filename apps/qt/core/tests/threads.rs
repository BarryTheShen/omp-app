//! The desktop app's Workbench kept current as the web app's: for each change in `fixtures/threads.json` (made by the web
//! app's own `withChange` and `afterChange`, `fixtures/threads.ts`), the Rust list and shown thread must be the same,
//! and `None` where the web app reads them again.

use omp_core::threads::{after_change, with_change};
use serde_json::Value;

fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/threads.json")).expect("threads.json is JSON")
}

#[test]
fn the_list_takes_a_change_as_the_web_app_does() {
    let fixture = fixture();
    let changes = fixture["changes"].as_array().expect("changes");
    assert!(changes.len() >= 10);
    for case in changes {
        let ours = with_change(&case["list"], &case["change"]).unwrap_or(Value::Null);
        assert_eq!(ours, case["output"], "change {}", case["change"]);
    }
}

#[test]
fn a_shown_thread_takes_a_change_as_the_web_app_does() {
    let fixture = fixture();
    for case in fixture["reads"].as_array().expect("reads") {
        let shown = (!case["shown"].is_null()).then_some(&case["shown"]);
        let ours = after_change(shown, &case["change"]).unwrap_or(Value::Null);
        assert_eq!(ours, case["output"], "change {}", case["change"]);
    }
}
