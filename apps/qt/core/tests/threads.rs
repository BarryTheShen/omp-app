//! The desktop app's Workbench kept current as the web app's: for each change in `fixtures/threads.json` (made by the web
//! app's own `withChange`, `withNews` and `afterChange`, `fixtures/threads.ts`), the Rust list and shown thread must be the same,
//! and `None` where the web app reads them again.

use omp_core::threads::{after_change, asked, with_change, with_news};
use serde_json::{json, Value};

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
fn the_list_takes_what_changed_since_it_was_read_as_the_web_app_does() {
    let fixture = fixture();
    let news = fixture["news"].as_array().expect("news");
    assert_eq!(news.len(), 2);
    for case in news {
        assert_eq!(with_news(&case["list"], &case["news"]), Some(case["output"].clone()), "news {}", case["news"]);
    }
}

#[test]
fn a_list_held_is_read_by_its_stamp_unless_it_lacks_what_is_asked_for() {
    let start = json!({ "threads": [], "stamp": "run.7", "left": [] });
    let whole = json!({ "threads": [], "stamp": "run.8" });
    assert_eq!(asked(None, false, false), json!({ "closed": "recent" }));
    assert_eq!(asked(None, false, true), json!({ "closed": "recent", "since": "" }));
    assert_eq!(asked(Some(&start), false, true), json!({ "closed": "recent", "since": "run.7" }));
    // The start list names its older closed threads only by id: every thread needs the whole list.
    assert_eq!(asked(Some(&start), true, true), json!({ "since": "" }));
    assert_eq!(asked(Some(&whole), true, true), json!({ "since": "run.8" }));
    // A list kept by an older version of the app has no stamp.
    assert_eq!(asked(Some(&json!({ "threads": [] })), true, true), json!({ "since": "" }));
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
