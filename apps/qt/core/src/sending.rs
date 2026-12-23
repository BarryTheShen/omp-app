//! A message of the person's on its way into a chat, shown in the transcript from the press on (the web's
//! `sendStarted`): over a slow link the server's answer alone took up to a minute, in which the box was empty and the
//! message nowhere to be seen (the owner, from China, Dec 22). It goes once the chat holds omp's own copy of it, and
//! comes back into the box, its pictures with it, when it did not get there.

use crate::chat::ChatState;
use serde_json::{json, Value};

/// The row the chat ends with while omp works: a message on its way stands above it, as it will once omp has it.
const WORKING: &str = "[\"live:working\",";

#[derive(Clone, Debug)]
pub struct Sending {
    pub id: u64,
    /// The server's name for it, and its name among those not sent yet (`unsent`).
    pub send_id: String,
    /// The chat it goes to; empty for a new one that has no id yet.
    pub thread_id: String,
    pub text: String,
    /// omp's image blocks.
    pub images: Vec<Value>,
    /// The time of the chat's newest message when it was sent: omp's copy of it is later than that.
    pub after: f64,
    /// omp took it: its turn brings the message back.
    pub taken: bool,
    /// The queue it goes into (`steering`, `followUp`) when a reply runs: it stands over the box (`queued.rs`), not in
    /// the chat.
    pub queue: Option<&'static str>,
    /// Its rows as the list takes them: `["key","row"]`, a comma between two.
    pub rows: String,
}

impl Sending {
    /// The chat hears that this message went out. Whether it holds omp's copy already: a chat that was still `opening`
    /// hears of it late, when the reply may even be over. Any other hears of it at once, so what it holds is older.
    pub fn heard(&mut self, state: &ChatState, opening: bool) -> bool {
        if opening {
            return state.holds_message(&self.text, self.after);
        }
        self.after = state.newest_time().unwrap_or(self.after);
        false
    }

    /// The entry it shows as: an id of the events' kind, so it offers no Edit.
    pub fn entry(id: u64, text: &str, images: &[Value], at: i64) -> Value {
        let content = if images.is_empty() {
            json!(text)
        } else {
            Value::Array(std::iter::once(json!({ "type": "text", "text": text })).chain(images.iter().cloned()).collect())
        };
        json!({
            "type": "message", "id": format!("live-pending-{id}"),
            "message": { "role": "user", "content": content, "timestamp": at },
        })
    }
}

/// The chat's rows (`rows`, the list's JSON) with those of the messages on their way after them, above the working line.
pub fn with_rows<'a>(rows: &str, sending: impl Iterator<Item = &'a Sending>) -> String {
    let going: Vec<&str> = sending.map(|each| each.rows.as_str()).filter(|rows| !rows.is_empty()).collect();
    if going.is_empty() {
        return rows.to_owned();
    }
    let going = going.join(",");
    let Some(inside) = rows.trim_end().strip_suffix(']').filter(|inside| inside.starts_with('[')) else {
        return format!("[{going}]");
    };
    // Inside a row's JSON its quotes are escaped, so this is the row itself; it is the last one, or a shell run follows.
    match inside.rfind(WORKING) {
        Some(at) => format!("{}{going},{}]", &inside[..at], &inside[at..]),
        None if inside.len() == 1 => format!("[{going}]"),
        None => format!("{inside},{going}]"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(rows: &str) -> Sending {
        Sending { id: 1, send_id: "send-1".into(), thread_id: "a".into(), text: "hi".into(), images: Vec::new(), after: 5.0, taken: false, queue: None, rows: rows.into() }
    }

    #[test]
    fn a_message_on_its_way_stands_after_the_chats_rows_and_above_the_working_line() {
        let going = [message(r#"["p1","{}"]"#), message(r#"["p2","{}"]"#)];
        let shown = |rows: &str| -> Value { serde_json::from_str(&with_rows(rows, going.iter())).unwrap() };
        let keys = |rows: &str| -> Vec<String> {
            shown(rows).as_array().unwrap().iter().map(|row| row[0].as_str().unwrap().to_owned()).collect()
        };
        assert_eq!(keys("[]"), ["p1", "p2"]);
        assert_eq!(keys(""), ["p1", "p2"]);
        let quoted = json!([["a", json!({ "text": "[\"live:working\",\"x\"]" }).to_string()]]).to_string();
        assert_eq!(keys(&quoted), ["a", "p1", "p2"]);
        let works = json!([["a", "{}"], ["live:working", "{}"]]).to_string();
        assert_eq!(keys(&works), ["a", "p1", "p2", "live:working"]);
        assert_eq!(with_rows(&works, [].iter()), works);
    }

    #[test]
    fn a_chat_that_was_opening_knows_the_message_it_already_holds() {
        let said = |time: i64| json!({
            "type": "message", "id": format!("e{time}"),
            "message": { "role": "user", "content": [{ "type": "text", "text": "hi" }], "timestamp": time },
        });
        let mut state = ChatState::new(|| 0);
        state.set_window(vec![said(9)], false, false);
        // Sent at 6 while the chat opened, which holds omp's copy by now.
        let mut late = message("");
        assert!(late.heard(&state, true));
        assert!(state.holds_message(&late.text, late.after), "it is drawn from the chat");
        // The same words said before, in a chat that is open: this one is still to come.
        let mut live = message("");
        assert!(!live.heard(&state, false));
        assert!(!state.holds_message(&live.text, live.after));
        state.set_window(vec![said(9), said(12)], false, false);
        assert!(state.holds_message(&live.text, live.after));
    }

    #[test]
    fn its_entry_holds_its_pictures_as_omps_copy_will() {
        let picture = json!({ "type": "image", "data": "AA==", "mimeType": "image/png" });
        assert_eq!(Sending::entry(3, "look", &[], 9)["message"]["content"], "look");
        let with = Sending::entry(3, "look", &[picture.clone()], 9);
        assert_eq!(with["message"]["content"], json!([{ "type": "text", "text": "look" }, picture]));
    }
}
