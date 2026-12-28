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
    /// omp's copy of it is later than this (`copy_after`).
    pub after: f64,
    /// omp took it: its turn brings the message back.
    pub taken: bool,
    /// The queue it goes into (`steering`, `followUp`) when a reply runs: it stands over the box (`queued.rs`), not in
    /// the chat.
    pub queue: Option<&'static str>,
    /// Its rows as the list takes them: `["key","row"]`, a comma between two.
    pub rows: String,
}

/// What omp's copy of a message is later than, taken as the message is sent at `at` (ms, this computer's clock): the time
/// of the newest message its chat shows (`newest`, the server's clock). A chat that is not `live` (it opens, or its link is
/// down) may lack newer ones, one with the same words from another device among them, so there it is also not older than a
/// minute, which the two clocks may be apart.
///
/// Said when the chat's own task heard of the message, it was too late for one sent while the link was down: by then the
/// chat held omp's copy, and the message showed twice until the chat was opened again.
pub fn copy_after(newest: Option<f64>, live: bool, at: i64) -> f64 {
    let lately = (at - 60_000) as f64;
    match newest {
        Some(newest) if live => newest,
        Some(newest) => newest.max(lately),
        None => lately,
    }
}

impl Sending {
    /// The chat holds omp's copy of it.
    pub fn is_in(&self, state: &ChatState) -> bool {
        state.copy_of(&self.text, self.images.len(), self.after).is_some()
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

/// Takes out those of `thread_id` that the chat holds omp's copy of. The same words may be sent twice: each has its own
/// copy, and one copy took both off.
pub fn settle(all: &mut Vec<Sending>, thread_id: &str, state: &ChatState) -> Vec<Sending> {
    let mut found: Vec<(String, f64)> = Vec::new();
    all.extract_if(.., |sending| {
        if sending.thread_id != thread_id {
            return false;
        }
        sending.after = after_copies(&found, &sending.text, sending.after);
        let Some(at) = state.copy_of(&sending.text, sending.images.len(), sending.after) else { return false };
        found.push((std::mem::take(&mut sending.text), at));
        true
    })
    .collect()
}

/// `after` for a message with these words behind the copies `found` of messages sent before it.
pub fn after_copies(found: &[(String, f64)], text: &str, after: f64) -> f64 {
    found.iter().filter(|(words, _)| words == text).fold(after, |after, (_, at)| after.max(*at))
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
    fn a_message_is_known_from_the_same_words_said_before_it() {
        const MINUTE: i64 = 60_000;
        let said = |time: i64| json!({
            "type": "message", "id": format!("e{time}"),
            "message": { "role": "user", "content": [{ "type": "text", "text": "hi" }], "timestamp": time },
        });
        let holds = |times: &[i64], after: f64| {
            let mut state = ChatState::new(|| 0);
            state.set_window(times.iter().map(|time| said(*time)).collect(), false, false);
            Sending { after, ..message("") }.is_in(&state)
        };
        let (hour, now) = (60 * MINUTE, 100 * MINUTE);
        // In a chat that is live: what it shows is older, whatever this computer's clock says.
        let live = copy_after(Some((now - 1_000) as f64), true, now);
        assert!(!holds(&[now - 1_000], live), "said a second ago");
        assert!(holds(&[now - 1_000, now], live));
        assert!(holds(&[now - 1_000, now - 500], live), "a server whose clock is behind");
        // With the link down, or while the chat opens: one said on another device since is not this one.
        let away = copy_after(Some(hour as f64), false, now);
        assert!(!holds(&[hour, hour + 5 * MINUTE], away));
        assert!(holds(&[hour, hour + 5 * MINUTE, now + 1_000], away));
        assert!(!holds(&[now - 1_000], copy_after(Some((now - 1_000) as f64), false, now)));
        assert!(holds(&[now + 1_000], copy_after(None, false, now)));
    }

    #[test]
    fn the_same_words_sent_twice_are_two_messages() {
        let said = |time: i64| json!({
            "type": "message", "id": format!("e{time}"),
            "message": { "role": "user", "content": [{ "type": "text", "text": "hi" }], "timestamp": time },
        });
        let mut all = vec![message("1"), message("2"), Sending { thread_id: "b".into(), ..message("other") }];
        let left = |all: &[Sending]| all.iter().map(|one| one.rows.clone()).collect::<Vec<_>>();
        let mut state = ChatState::new(|| 0);
        state.set_window(vec![said(10)], false, false);
        assert_eq!(left(&settle(&mut all, "a", &state)), ["1"]);
        assert_eq!(left(&all), ["2", "other"]);
        settle(&mut all, "a", &state);
        assert_eq!(left(&all), ["2", "other"], "the same copy again");
        state.set_window(vec![said(10), said(11)], false, false);
        settle(&mut all, "a", &state);
        assert_eq!(left(&all), ["other"]);
    }

    #[test]
    fn one_that_only_begins_with_the_same_words_is_another_message() {
        let picture = json!({ "type": "image", "data": "AA==", "mimeType": "image/png" });
        let shows = |content: Value, text: &str, images: usize| {
            let mut state = ChatState::new(|| 0);
            let said = json!({ "type": "message", "id": "e1", "message": { "role": "user", "content": content, "timestamp": 9 } });
            state.set_window(vec![said], false, false);
            Sending { text: text.into(), images: vec![picture.clone(); images], ..message("") }.is_in(&state)
        };
        let words = |text: &str| json!([{ "type": "text", "text": text }]);
        assert!(shows(words("hi"), " hi\n", 0));
        assert!(!shows(words("hi there"), "hi", 0), "the longer one of another device");
        assert!(shows(words("hi\n\n<host-context kind=\"page\">…</host-context>"), "hi", 0), "what the app adds");
        assert!(shows(words("hi [Image #1, 9x9]"), "hi", 1));
        // A picture without words is known by its pictures.
        assert!(!shows(words("look at this"), "", 1), "any later message counted as it");
        assert!(shows(json!([picture.clone()]), "", 1));
        assert!(!shows(json!([picture.clone(), picture.clone()]), "", 1));
    }

    #[test]
    fn its_entry_holds_its_pictures_as_omps_copy_will() {
        let picture = json!({ "type": "image", "data": "AA==", "mimeType": "image/png" });
        assert_eq!(Sending::entry(3, "look", &[], 9)["message"]["content"], "look");
        let with = Sending::entry(3, "look", &[picture.clone()], 9);
        assert_eq!(with["message"]["content"], json!([{ "type": "text", "text": "look" }, picture]));
    }
}
