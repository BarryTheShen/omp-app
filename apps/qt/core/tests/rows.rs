//! The desktop app's rows against the web app's: for each chat in `fixtures/rows.json` (made by the web app's own
//! `buildRows` → `groupToolRuns` → `workingInGroup`, `fixtures/rows.ts`), the Rust rows in the same plain shape must be
//! the same, key for key: grouped as `rows`, and with Group tool calls off as `plain`.

use omp_core::rows::{build_rows, named_as_written, shape, transcript, ActiveTool, Notice, Row, Snapshot};
use serde_json::{json, Value};
use std::collections::HashMap;

fn snapshot(input: &Value) -> Snapshot {
    let text = |value: &Value, key: &str| value[key].as_str().unwrap_or_default().to_owned();
    Snapshot {
        entries: input["entries"].as_array().cloned().unwrap_or_default(),
        stream: Some(input["stream"].clone()).filter(|stream| !stream.is_null()),
        stream_done: input["streamDone"].as_bool().unwrap_or(false),
        active_tools: input["activeTools"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|tool| ActiveTool {
                id: text(tool, "toolCallId"),
                name: text(tool, "toolName"),
                args: tool["args"].clone(),
                intent: tool["intent"].as_str().map(str::to_owned),
                partial: String::new(),
            })
            .collect(),
        working: input["working"].as_bool().unwrap_or(false),
        shell: Some(&input["shell"]).filter(|shell| !shell.is_null()).map(|shell| {
            let method = if shell["method"] == "python" { "python" } else { "bash" };
            (method, text(shell, "input"), shell["excludeFromContext"].as_bool().unwrap_or(false))
        }),
        notices: input["notices"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|notice| Notice {
                services: vec![],
                seqs: vec![],
                id: notice["id"].as_i64().unwrap_or(0),
                text: text(notice, "text"),
                level: text(notice, "level"),
                after: notice["after"].as_str().map(str::to_owned),
            })
            .collect(),
        has_older: input["hasOlder"].as_bool().unwrap_or(false),
        gap: None,
    }
}

#[test]
fn every_chat_gives_the_web_apps_rows() {
    let chats: Value = serde_json::from_str(include_str!("fixtures/rows.json")).expect("rows.json is JSON");
    let chats = chats.as_array().expect("a list of chats");
    assert!(chats.len() >= 19);
    let mut failures = Vec::new();
    for chat in chats {
        for (grouping, field) in [(true, "rows"), (false, "plain")] {
            let rows: Vec<Value> =
                transcript(&snapshot(&chat["input"]), &mut HashMap::new(), grouping).iter().map(shape).collect();
            let expected = chat[field].as_array().cloned().expect("rows.json has both");
            if rows != expected {
                failures.push(format!(
                    "{} ({field}):\n  web:  {}\n  rust: {}",
                    chat["name"],
                    serde_json::to_string(&expected).unwrap(),
                    serde_json::to_string(&rows).unwrap()
                ));
            }
        }
    }
    assert!(failures.is_empty(), "rows differ from the web app's:\n{}", failures.join("\n"));
}

#[test]
fn a_group_keeps_its_key_when_older_calls_load_above_it() {
    let chats: Value = serde_json::from_str(include_str!("fixtures/rows.json")).unwrap();
    let crossing = chats.as_array().unwrap().iter().find(|chat| chat["name"] == "a run crosses replies").unwrap();
    let mut keys = HashMap::new();
    let whole = snapshot(&crossing["input"]);
    // First only the later half (c2's reply and after) is loaded: a call alone is no group yet. Then everything.
    let later = Snapshot { entries: whole.entries[3..].to_vec(), has_older: true, ..whole.clone() };
    transcript(&later, &mut keys, true);
    let first = transcript(&whole, &mut keys, true);
    let again = transcript(&whole, &mut keys, true);
    assert_eq!(first.iter().map(|row| row.key().to_owned()).collect::<Vec<_>>(), again.iter().map(|row| row.key().to_owned()).collect::<Vec<_>>());
    assert!(first.iter().any(|row| row.key() == "group:c1"));
}

#[test]
fn a_reply_keeps_its_row_as_it_ends() {
    let keys = |chat: Value, grouping: bool| -> Vec<String> {
        let mut rows = transcript(&snapshot(&chat), &mut HashMap::new(), grouping);
        named_as_written(&mut rows);
        rows.iter().map(|row| row.key().to_owned()).collect()
    };
    let ask = json!({ "type": "message", "id": "u1", "message": { "role": "user", "content": "hi", "timestamp": 1 } });
    let reply = json!({ "role": "assistant", "content": [{ "type": "text", "text": "# A long reply" }], "timestamp": 2 });
    let entry = json!({ "type": "message", "id": "a1", "message": reply });
    for grouping in [true, false] {
        let coming = keys(json!({ "entries": [ask], "stream": reply }), grouping);
        assert_eq!(coming, keys(json!({ "entries": [ask, entry] }), grouping));
        // Both there for a moment: no two rows of one name.
        let both = keys(json!({ "entries": [ask, entry], "stream": reply, "streamDone": true }), grouping);
        assert_eq!((both.len(), both[1] == both[2]), (3, false), "{both:?}");
    }
}

/// A request that failed before its first word, as omp writes it.
fn failed(id: &str, at: u64, error: &str) -> Value {
    json!({ "type": "message", "id": id, "message": {
        "role": "assistant", "content": [{ "type": "text", "text": "" }], "stopReason": "error", "errorMessage": error, "timestamp": at,
    } })
}

fn asked(id: &str, at: u64) -> Value {
    json!({ "type": "message", "id": id, "message": { "role": "user", "content": "hello", "timestamp": at } })
}

fn failures(rows: &[Row]) -> Vec<(usize, bool, &str)> {
    rows.iter()
        .filter_map(|row| match row {
            Row::Failure { tries, latest, error, .. } => Some((*tries, *latest, error.as_str())),
            _ => None,
        })
        .collect()
}

#[test]
fn a_request_that_fails_again_as_it_is_retried_is_one_row_that_counts_its_tries() {
    let mut chat = Snapshot {
        entries: vec![asked("u1", 1), failed("a1", 2, "503 Overloaded"), failed("a2", 3, "503 Overloaded"), failed("a3", 4, "401 Invalid API key")],
        ..Snapshot::default()
    };
    let rows = build_rows(&chat);
    assert_eq!(rows.len(), 2, "{rows:?}");
    assert_eq!(failures(&rows), [(3, true, "401 Invalid API key")]);
    // It stays the row of the first try, so its view stays as well.
    let once = Snapshot { entries: chat.entries[..2].to_vec(), ..Snapshot::default() };
    assert_eq!(rows[1].key(), build_rows(&once)[1].key());
    // A message of the person's between them starts the count anew.
    chat.entries.extend([asked("u2", 5), failed("a4", 6, "401 Invalid API key")]);
    assert_eq!(failures(&build_rows(&chat)), [(3, false, "401 Invalid API key"), (1, true, "401 Invalid API key")]);
}

#[test]
fn tries_with_the_same_missing_sign_in_told_between_them_are_one_row() {
    let missing = "No API key for provider: anthropic";
    let told = Notice { id: 1, text: missing.into(), level: "warning".into(), after: Some("m:assistant:2".into()), ..Notice::default() };
    let chat = Snapshot { entries: vec![failed("a1", 2, missing), failed("a2", 3, missing)], notices: vec![told], ..Snapshot::default() };
    let rows = build_rows(&chat);
    assert_eq!((rows.len(), failures(&rows)), (1, vec![(2, true, missing)]));
}
