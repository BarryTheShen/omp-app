//! The part of a helper's log its view holds (the web's `useAgentTranscript`): where the lines read start (older
//! reads end there) and end (newer ones start there), and their entries, from `readSubagent`'s pages
//! (`{fromByte, nextByte, reset, entries}`).

use crate::notices::{content_text, split_app_notice};
use serde_json::Value;

#[derive(Debug, Default, PartialEq)]
pub struct LogRead {
    /// Where the first line read starts: 0 once the log's beginning is read.
    pub start: i64,
    /// Where a read of what is written after goes on.
    pub next: i64,
    pub entries: Vec<Value>,
}

fn byte(page: &Value, key: &str) -> i64 {
    page[key].as_i64().unwrap_or(0)
}

pub fn entries(page: &Value) -> Vec<Value> {
    page["entries"].as_array().cloned().unwrap_or_default()
}

/// The first message of a log: what the helper was told.
pub fn brief(entries: &[Value]) -> Option<String> {
    entries.iter()
        .filter(|entry| entry["type"] == "message" && entry["message"]["role"] == "user")
        .map(|entry| content_text(&entry["message"]["content"]).trim().to_owned())
        .find(|text| !text.is_empty() && split_app_notice(text).is_none())
}

/// The model it runs (`provider/id:level`): the last one its log names.
pub fn model(entries: &[Value]) -> Option<&str> {
    entries.iter().rev().find(|entry| entry["type"] == "model_change").and_then(|entry| entry["model"].as_str())
}

impl LogRead {
    /// The newest part of the log, read as it opens (or again after the file was replaced).
    pub fn open(&mut self, page: &Value) {
        *self = Self { start: byte(page, "fromByte"), next: byte(page, "nextByte"), entries: entries(page) };
    }

    /// A part read before the first line held: its entries go first.
    pub fn prepend(&mut self, page: &Value) {
        self.start = byte(page, "fromByte");
        let mut older = entries(page);
        older.append(&mut self.entries);
        self.entries = older;
    }

    /// A part of what was written after: its entries go last. Gives where the page started and whether it brought any.
    pub fn append(&mut self, page: &Value) -> (i64, bool) {
        let from = byte(page, "fromByte");
        self.next = byte(page, "nextByte");
        let mut fresh = entries(page);
        let grew = !fresh.is_empty();
        self.entries.append(&mut fresh);
        (from, grew)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn page(from: i64, next: i64, ids: &[&str]) -> Value {
        json!({ "fromByte": from, "nextByte": next, "reset": false, "entries": ids.iter().map(|id| json!({ "id": id })).collect::<Vec<_>>() })
    }

    fn ids(log: &LogRead) -> Vec<&str> {
        log.entries.iter().map(|entry| entry["id"].as_str().unwrap()).collect()
    }

    #[test]
    fn opens_on_the_newest_part_then_reads_older_parts_before_it_and_new_lines_after_it() {
        let mut log = LogRead::default();
        log.open(&page(500, 900, &["c", "d"]));
        assert_eq!((log.start, log.next), (500, 900));
        log.prepend(&page(0, 500, &["a", "b"]));
        assert_eq!(log.start, 0);
        assert_eq!(ids(&log), ["a", "b", "c", "d"]);
        assert_eq!(log.append(&page(900, 1000, &["e"])), (900, true));
        // The last page of what was written after brings no more bytes and no entries.
        assert_eq!(log.append(&page(1000, 1000, &[])), (1000, false));
        assert_eq!(ids(&log), ["a", "b", "c", "d", "e"]);
        assert_eq!(log.next, 1000);
    }

    #[test]
    fn a_replaced_file_opens_again_on_its_newest_part() {
        let mut log = LogRead::default();
        log.open(&page(0, 900, &["a", "b"]));
        log.open(&page(100, 300, &["x"]));
        assert_eq!(log, LogRead { start: 100, next: 300, entries: vec![json!({ "id": "x" })] });
    }

    #[test]
    fn what_it_was_told_and_its_model_are_in_its_log() {
        let user = |text: &str| json!({ "type": "message", "message": { "role": "user", "content": [{ "type": "text", "text": text }] } });
        let change = |model: &str| json!({ "type": "model_change", "model": model });
        let log = [json!({ "type": "session" }), change("a/one"), user("<app-notice source=\"wake\">\nup\n</app-notice>"), user(" Read the logs\n"), change("a/two:high"), user("And now?")];
        assert_eq!((brief(&log), model(&log)), (Some("Read the logs".to_owned()), Some("a/two:high")));
        assert_eq!((brief(&log[..2]), model(&log[..1])), (None, None));
    }
}
