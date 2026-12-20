//! Workbench's threads (`A0.threads`), kept current as the web app's panel keeps them (`panels/workbench/threads.ts`):
//! the list is read once per connection, then each `changed` puts the thread's new summary in its place, or the list is
//! read again when the change cannot be placed; a thread shown is read, then kept with the new summary when no entry was
//! added, else read again. `tests/threads.rs` holds `with_change` and `after_change` to the web app's own functions.

use std::cmp::Ordering;

use serde_json::Value;

use crate::client::{CallError, Connection};

/// The port, and the stream every device hears a thread change on.
pub const PORT: &str = "A0.threads";
pub const CHANGED: &str = "A0.threads/changed";

/// The list with a changed thread as the change has it, in the server's order (latest entry first); `None` when the list
/// must be read again instead: the main chat changed, the server sent no summary, or the thread's chat is one the list
/// does not name yet (the web's `withChange`).
pub fn with_change(list: &Value, change: &Value) -> Option<Value> {
    let summary = change.get("summary")?;
    if change["id"].is_null() {
        return None;
    }
    let owner = &summary["owner"];
    if !owner.is_null() {
        let named = list["chats"].as_array().is_some_and(|chats| chats.iter().any(|chat| chat["threadId"] == *owner));
        if !named {
            return None;
        }
    }
    let mut threads: Vec<Value> =
        list["threads"].as_array()?.iter().filter(|thread| thread["id"] != summary["id"]).cloned().collect();
    threads.push(summary.clone());
    // Newest first; the same time, the greater id first (as the web app sorts them).
    threads.sort_by(|left, right| {
        let (left_at, right_at) = (left["updatedAt"].as_f64().unwrap_or(0.0), right["updatedAt"].as_f64().unwrap_or(0.0));
        right_at.partial_cmp(&left_at).unwrap_or(Ordering::Equal).then_with(|| {
            let (left_id, right_id) = (left["id"].as_str().unwrap_or(""), right["id"].as_str().unwrap_or(""));
            if right_id < left_id { Ordering::Less } else { Ordering::Greater }
        })
    });
    let mut next = list.clone();
    next["threads"] = Value::Array(threads);
    // A thread named only by id (closed long ago) that moved is listed whole from now on. `get_mut`: indexing a list
    // without `left` would add `"left": null` to it.
    if let Some(groups) = next.get_mut("left").and_then(Value::as_array_mut) {
        for group in groups {
            if let Some(ids) = group["ids"].as_array_mut() {
                ids.retain(|id| *id != summary["id"]);
            }
        }
    }
    Some(next)
}

/// A shown thread (`{summary, entries}`) after a change, without reading it again: the new summary over the entries it
/// shows, when no entry was added, or with the one entry the change carries appended; `None`: read it (an older server
/// sends no entry; a change missed meanwhile leaves a gap) (the web's `afterChange`).
pub fn after_change(shown: Option<&Value>, change: &Value) -> Option<Value> {
    let shown = shown?;
    let summary = change.get("summary")?;
    let entries = shown["entries"].as_array()?;
    let count = summary["entries"].as_u64()?;
    if count == entries.len() as u64 {
        return Some(serde_json::json!({ "summary": summary, "entries": entries }));
    }
    let entry = change.get("entry")?;
    if count != entries.len() as u64 + 1 || entries.iter().any(|each| each["id"] == entry["id"]) {
        return None;
    }
    let mut grown = entries.clone();
    grown.push(entry.clone());
    Some(serde_json::json!({ "summary": summary, "entries": grown }))
}

/// The list: the threads, the main chat, the owning chats' names and the briefing. Unless `all`, the start list: open
/// threads and closed ones active lately, the other closed ones only by id (`left`), as the web app reads it at start
/// (a whole list was 256 KB, 304 of its 353 threads closed).
pub async fn list(connection: &Connection, all: bool) -> Result<Value, CallError> {
    let args = if all { serde_json::json!({}) } else { serde_json::json!({ "closed": "recent" }) };
    connection.call(PORT, "list", args).await
}

/// One thread: its summary and every entry.
pub async fn read(connection: &Connection, id: &str) -> Result<Value, CallError> {
    connection.call(PORT, "read", serde_json::json!({ "id": id })).await
}

/// One chat's open threads in full (`{threads: [{summary, entries}]}`), read once the chat opened so any of them shows at
/// once; `have` (thread id → entry count) names those this computer holds already, which the server leaves out when
/// their count is the same (the web's `preloadOpenThreads`).
pub async fn read_open(connection: &Connection, owner: &str, have: &serde_json::Map<String, Value>) -> Result<Value, CallError> {
    connection.call(PORT, "readOpen", serde_json::json!({ "owner": owner, "have": have })).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_change_from_a_chat_the_list_does_not_name_reads_the_list_again() {
        let list = json!({ "threads": [], "mainChat": null, "chats": [{ "threadId": "a", "title": null }] });
        let summary = json!({ "id": "t1", "owner": "b", "updatedAt": 5 });
        assert_eq!(with_change(&list, &json!({ "id": "t1", "at": 5, "summary": summary })), None);
        let mine = json!({ "id": "t1", "owner": "a", "updatedAt": 5 });
        let next = with_change(&list, &json!({ "id": "t1", "at": 5, "summary": mine })).unwrap();
        assert_eq!(next["threads"][0]["id"], "t1");
    }

    #[test]
    fn a_change_carrying_its_entry_is_appended_and_a_gap_is_read_again() {
        let shown = json!({ "summary": { "id": "t", "entries": 1 }, "entries": [{ "id": "e1" }] });
        let next = after_change(
            Some(&shown),
            &json!({ "id": "t", "summary": { "id": "t", "entries": 2 }, "entry": { "id": "e2" } }),
        )
        .unwrap();
        assert_eq!(next["entries"], json!([{ "id": "e1" }, { "id": "e2" }]));
        let gap = json!({ "id": "t", "summary": { "id": "t", "entries": 3 }, "entry": { "id": "e3" } });
        assert_eq!(after_change(Some(&shown), &gap), None);
        let older = json!({ "id": "t", "summary": { "id": "t", "entries": 2 } });
        assert_eq!(after_change(Some(&shown), &older), None);
        let seen = json!({ "id": "t", "summary": { "id": "t", "entries": 1, "seenAt": 4 } });
        assert_eq!(after_change(Some(&shown), &seen).unwrap()["summary"]["seenAt"], 4);
    }

    #[test]
    fn a_thread_named_only_by_id_that_moves_is_listed_whole() {
        let list = json!({
            "threads": [], "mainChat": null, "chats": [{ "threadId": "a", "title": null }],
            "left": [{ "owner": "a", "ids": ["old-1", "old-2"] }],
        });
        let reopened = json!({ "id": "old-1", "owner": "a", "updatedAt": 9, "state": "open" });
        let next = with_change(&list, &json!({ "id": "old-1", "at": 9, "summary": reopened })).unwrap();
        assert_eq!(next["threads"][0]["id"], "old-1");
        assert_eq!(next["left"], json!([{ "owner": "a", "ids": ["old-2"] }]));
    }
}
