//! The desktop app's chat against the web app's store: for each chat in `fixtures/events.json` (a window of its file,
//! then the server's events, with the rows and the status the web app's own `ChatStore` showed at each mark),
//! `ChatState` must give the same rows and the same status (the working line's step and start, the pause, whether the
//! turn goes on, the toast) at the same marks.

use omp_core::chat::ChatState;
use omp_core::rows::{shape, transcript};
use serde_json::Value;
use std::collections::HashMap;

#[test]
fn every_mark_shows_the_web_apps_rows() {
    let chats: Value = serde_json::from_str(include_str!("fixtures/events.json")).expect("events.json is JSON");
    let chats = chats.as_array().expect("a list of chats");
    assert!(chats.len() >= 8);
    let mut failures = Vec::new();
    for chat in chats {
        let now = chat["now"].as_i64().unwrap();
        let mut state = ChatState::new(move || now);
        state.set_window(chat["window"].as_array().cloned().unwrap_or_default(), chat["hasOlder"] == true, false);
        let mut marks = chat["snaps"].as_array().unwrap().iter();
        for step in chat["steps"].as_array().unwrap() {
            if step.get("snap").is_none() {
                state.apply(&step["payload"]);
                continue;
            }
            let mark = marks.next().expect("a mark for each snap");
            let rows: Vec<Value> = transcript(&state.snapshot(), &mut HashMap::new(), true).iter().map(shape).collect();
            let expected = mark["rows"].as_array().cloned().unwrap_or_default();
            if rows != expected {
                failures.push(format!(
                    "{} / {}:\n  web:  {}\n  rust: {}",
                    chat["name"],
                    mark["name"],
                    serde_json::to_string(&expected).unwrap(),
                    serde_json::to_string(&rows).unwrap()
                ));
            }
            let status = state.status().to_json();
            if status != mark["status"] {
                failures.push(format!(
                    "{} / {} (status):\n  web:  {}\n  rust: {}",
                    chat["name"],
                    mark["name"],
                    mark["status"],
                    status
                ));
            }
        }
    }
    assert!(failures.is_empty(), "rows or status differ from the web app's store:\n{}", failures.join("\n"));
}

#[test]
fn an_older_window_goes_in_front_without_repeating_what_is_shown() {
    let entry = |id: &str, time: i64| {
        serde_json::json!({"type": "message", "id": id, "message": {"role": "user", "content": [], "timestamp": time}})
    };
    let mut state = ChatState::new(|| 0);
    state.set_window(vec![entry("b", 2), entry("c", 3)], true, false);
    assert_eq!(state.oldest_id(), Some("b"));
    state.prepend_window(vec![entry("a", 1), entry("b", 2)], false);
    assert_eq!(state.oldest_id(), Some("a"));
    assert!(!state.has_older());
    assert_eq!(state.snapshot().entries.len(), 3);
    // The newest window read again keeps the older entries loaded above it.
    state.set_window(vec![entry("b", 2), entry("c", 3), entry("d", 4)], true, false);
    assert_eq!(state.snapshot().entries.len(), 4);
    assert!(!state.has_older());
}
