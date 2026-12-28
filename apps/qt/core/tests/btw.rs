//! The side questions against the web app's store: for each chat in `fixtures/btw.json` (reads, events, asks, picks,
//! the panel shown or put away), `Btw` must hold what the web app's own `BtwStore` held at each mark, take the same
//! payloads, and say the same status lines.

use omp_core::btw::Btw;
use serde_json::Value;

#[test]
fn every_mark_holds_the_web_apps_side_questions() {
    let chats: Value = serde_json::from_str(include_str!("fixtures/btw.json")).expect("btw.json is JSON");
    let chats = chats.as_array().expect("a list of chats");
    assert!(chats.len() >= 2);
    let mut failures = Vec::new();
    let mut marks = 0;
    for chat in chats {
        let now = chat["now"].as_i64().unwrap();
        let mut btw = Btw::new(move || now);
        let mut snaps = chat["snaps"].as_array().unwrap().iter();
        let mut applied = Vec::new();
        for step in chat["steps"].as_array().unwrap() {
            if let Some(records) = step.get("records") {
                btw.set_records(records.as_array().unwrap());
            } else if let Some(record) = step.get("asked") {
                btw.asked(record);
            } else if let Some(id) = step.get("select") {
                btw.select(id.as_str().unwrap());
            } else if let Some(shown) = step.get("shown") {
                btw.set_shown(shown.as_bool().unwrap());
            } else if let Some(payload) = step.get("payload") {
                applied.push(Value::Bool(btw.apply(payload)));
            } else {
                let mark = snaps.next().expect("a mark for each snap");
                marks += 1;
                let said: Vec<Value> = btw.take_said().into_iter().map(Value::from).collect();
                let qt = (btw.view(), Value::Array(said), Value::Array(std::mem::take(&mut applied)));
                let web = (mark["view"].clone(), mark["said"].clone(), mark["applied"].clone());
                if qt != web {
                    failures.push(format!("{} / {}:\n  qt:  {:?}\n  web: {:?}", chat["name"], mark["name"], qt, web));
                }
            }
        }
    }
    assert!(marks >= 18);
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
