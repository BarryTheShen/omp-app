//! The desktop app's rows against the web app's: for each chat in `fixtures/rows.json` (made by the web app's own
//! `buildRows` → `groupToolRuns` → `workingInGroup`, `fixtures/rows.ts`), the Rust rows in the same plain shape must be
//! the same, key for key: grouped as `rows`, and with Group tool calls off as `plain`.

use omp_core::rows::{shape, transcript, ActiveTool, Notice, Snapshot};
use serde_json::Value;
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
                share: None,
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
