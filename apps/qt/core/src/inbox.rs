//! The attention inbox, as the web's (`apps/ui/src/inbox/inbox.ts`, held to its `inbox.test.ts` cases below): one row
//! per chat. A chat waiting for you shows for as long as it waits; what a run settled with (done, failed, omp gone) is
//! added while you were elsewhere, replaces the chat's earlier row, and goes when you look at the chat or clear the
//! inbox. Waiting rows come first, then the newest. The web's rows come from the chats its page has open; this app shows
//! one chat, so its rows also come from the server's running chats (`transitions`).

use crate::attention::Attention;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

/// A chat the inbox names: its title, and where it lives, to open it again.
#[derive(Debug, Clone, PartialEq)]
pub struct InboxChat {
    pub thread_id: String,
    pub session_file: String,
    pub title: String,
}

/// One row: a chat waiting for you, or what its run settled with while you were elsewhere.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub chat: InboxChat,
    /// `waiting`, `done`, `error`, `crashed` or `unstarted`.
    pub state: &'static str,
    /// omp's reason, for a turn or an omp that failed; empty otherwise.
    pub reason: String,
    /// When it happened (ms since the epoch).
    pub at: i64,
}

#[derive(Debug, Default)]
pub struct Inbox {
    waiting: BTreeMap<String, Entry>,
    settled: BTreeMap<String, Entry>,
    /// The chats whose run ended while they were open, as their own events said. The running chats say it once more, a
    /// moment later: by then another chat can be open, and it looked like a turn that had ended out of view.
    ended_open: BTreeSet<String>,
}

impl Inbox {
    /// The chat waits for you, or no longer does; true when the rows changed. A chat that starts waiting is in a turn:
    /// what it settled with before goes; its row keeps the time it started waiting while its title changes.
    pub fn set_waiting(&mut self, chat: &InboxChat, waiting: bool, at: i64) -> bool {
        let known = self.waiting.get(&chat.thread_id);
        if !waiting {
            return self.waiting.remove(&chat.thread_id).is_some();
        }
        if known.is_some_and(|row| row.chat.title == chat.title && row.chat.session_file == chat.session_file) {
            return false;
        }
        let at = known.map_or(at, |row| row.at);
        self.waiting.insert(chat.thread_id.clone(), Entry { chat: chat.clone(), state: "waiting", reason: String::new(), at });
        self.settled.remove(&chat.thread_id);
        true
    }

    /// The chat's run settled with this while you were elsewhere: it replaces the chat's earlier row.
    pub fn add(&mut self, chat: &InboxChat, attention: &Attention, at: i64) {
        let (state, reason) = match attention {
            Attention::Done => ("done", String::new()),
            Attention::Error(reason) => ("error", reason.clone()),
            Attention::Crashed(reason) => ("crashed", reason.clone()),
            Attention::Unstarted(reason) => ("unstarted", reason.clone()),
        };
        self.settled.insert(chat.thread_id.clone(), Entry { chat: chat.clone(), state, reason, at });
    }

    /// The open chat's run ended (`true`), or a run of it begins.
    pub fn open_chat_ended(&mut self, thread_id: &str, ended: bool) {
        if ended {
            self.ended_open.insert(thread_id.to_owned());
        } else {
            self.ended_open.remove(thread_id);
        }
    }

    /// Takes out of what changed in the running chats (`after`, as they are now) the turns that ended in the open chat.
    pub fn leave_out_open(&mut self, changes: &mut Transitions, after: &[Running]) {
        changes.done.retain(|chat| !self.ended_open.contains(&chat.chat.thread_id));
        self.ended_open.retain(|id| after.iter().any(|chat| chat.chat.thread_id == *id && chat.state == "working"));
    }

    /// You looked at the chat: what it settled with goes; a chat waiting for you stays until it is answered.
    pub fn seen(&mut self, thread_id: &str) -> bool {
        self.settled.remove(thread_id).is_some()
    }

    /// Every settled row goes; the chats waiting for you stay.
    pub fn clear(&mut self) -> bool {
        let had = !self.settled.is_empty();
        self.settled.clear();
        had
    }

    /// The rows: those waiting first, then the settled ones, each newest first.
    pub fn entries(&self) -> Vec<&Entry> {
        fn newest_first(rows: &BTreeMap<String, Entry>) -> Vec<&Entry> {
            let mut rows: Vec<&Entry> = rows.values().collect();
            rows.sort_by(|a, b| b.at.cmp(&a.at));
            rows
        }
        let mut rows = newest_first(&self.waiting);
        rows.extend(newest_first(&self.settled));
        rows
    }

    /// The rows as QML draws them: `[{threadId, sessionFile, title, state, reason, at}]`.
    pub fn to_json(&self) -> Value {
        Value::Array(
            self.entries()
                .into_iter()
                .map(|row| {
                    json!({
                        "threadId": row.chat.thread_id,
                        "sessionFile": row.chat.session_file,
                        "title": row.chat.title,
                        "state": row.state,
                        "reason": row.reason,
                        "at": row.at,
                    })
                })
                .collect(),
        )
    }
}

/// A chat the server runs (`A0.runningChats` list): its chat and what it does (`working`, `waiting`, `paused`, `idle`).
#[derive(Debug, Clone, PartialEq)]
pub struct Running {
    pub chat: InboxChat,
    /// The folder it runs in, whose settings say what is notified.
    pub folder: String,
    pub state: String,
}

/// The server's running chats from `A0.runningChats`' list: those with a session file, so a row can open them.
pub fn running_of(listed: &Value) -> Vec<Running> {
    listed["chats"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|chat| {
            Some(Running {
                chat: InboxChat {
                    thread_id: chat["threadId"].as_str()?.to_owned(),
                    session_file: chat["sessionFile"].as_str()?.to_owned(),
                    title: chat["title"].as_str().unwrap_or("").to_owned(),
                },
                folder: chat["folder"].as_str().unwrap_or("").to_owned(),
                state: chat["state"].as_str().unwrap_or("").to_owned(),
            })
        })
        .collect()
}

/// What changed between two reads of the running chats, for the inbox.
#[derive(Debug, Default, PartialEq)]
pub struct Transitions {
    /// Each chat that waits now, or waited and no longer does (`false`).
    pub waiting: Vec<(InboxChat, bool)>,
    /// The chats that were working and stopped (idle, or their process gone): their turn is done.
    pub done: Vec<Running>,
}

impl Transitions {
    /// Without the turns of the agents' chats (`agents`: the contracts' `AgentsResult`): what came of a job is told in its
    /// thread, and its chat takes many turns by itself. That one waits for you stays.
    pub fn leave_out(&mut self, agents: &Value) {
        let folders: Vec<&str> = agents["agents"].as_array().into_iter().flatten().filter_map(|agent| agent["folder"].as_str()).collect();
        self.done.retain(|chat| !folders.contains(&chat.folder.as_str()));
    }
}

/// The changes from `before` to `after`. The open chat's own outcome comes from its events (`attention.rs`), and the ones
/// of the chats in the windows beside it are seen as they come, so these are left out of `done`: `open` names them.
pub fn transitions(before: &[Running], after: &[Running], open: &[String]) -> Transitions {
    let state_in = |list: &[Running], id: &str| list.iter().find(|chat| chat.chat.thread_id == id).map(|chat| chat.state.clone());
    let mut changes = Transitions::default();
    for chat in after {
        if chat.state == "waiting" {
            changes.waiting.push((chat.chat.clone(), true));
        }
    }
    for chat in before {
        let now = state_in(after, &chat.chat.thread_id);
        if chat.state == "waiting" && now.as_deref() != Some("waiting") {
            changes.waiting.push((chat.chat.clone(), false));
        }
        let stopped = matches!(now.as_deref(), None | Some("idle"));
        if chat.state == "working" && stopped && !open.contains(&chat.chat.thread_id) {
            let latest = after.iter().find(|later| later.chat.thread_id == chat.chat.thread_id);
            changes.done.push(latest.unwrap_or(chat).clone());
        }
    }
    changes
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chat(id: &str, title: &str) -> InboxChat {
        InboxChat { thread_id: id.into(), session_file: format!("/home/me/.omp/sessions/{id}.jsonl"), title: title.into() }
    }

    fn rows(inbox: &Inbox) -> Vec<String> {
        inbox
            .entries()
            .into_iter()
            .map(|row| {
                let reason = if row.reason.is_empty() { String::new() } else { format!(" ({})", row.reason) };
                format!("{}: {}{reason}", row.chat.title, row.state)
            })
            .collect()
    }

    // The web's inbox.test.ts, case by case.
    #[test]
    fn one_row_per_chat_a_newer_outcome_replaces_the_older_waiting_first_then_newest() {
        let mut inbox = Inbox::default();
        inbox.add(&chat("a", "a"), &Attention::Done, 1);
        inbox.add(&chat("b", "b"), &Attention::Error("Invalid API key".into()), 2);
        inbox.set_waiting(&chat("c", "c"), true, 3);
        inbox.add(&chat("a", "a"), &Attention::Crashed("omp exited with code 1".into()), 4);
        assert_eq!(rows(&inbox), ["c: waiting", "a: crashed (omp exited with code 1)", "b: error (Invalid API key)"]);
    }

    #[test]
    fn looking_at_a_chat_removes_what_it_settled_with_but_not_that_it_waits() {
        let mut inbox = Inbox::default();
        inbox.add(&chat("a", "a"), &Attention::Done, 1);
        inbox.set_waiting(&chat("b", "b"), true, 2);
        inbox.seen("a");
        inbox.seen("b");
        assert_eq!(rows(&inbox), ["b: waiting"]);
        inbox.set_waiting(&chat("b", "b"), false, 3);
        assert!(rows(&inbox).is_empty());
    }

    #[test]
    fn clear_removes_every_settled_row_and_keeps_the_chats_waiting() {
        let mut inbox = Inbox::default();
        inbox.add(&chat("a", "a"), &Attention::Done, 1);
        inbox.add(&chat("b", "b"), &Attention::Unstarted("omp was not found".into()), 2);
        inbox.set_waiting(&chat("c", "c"), true, 3);
        assert!(inbox.clear());
        assert_eq!(rows(&inbox), ["c: waiting"]);
        assert!(!inbox.clear());
    }

    #[test]
    fn a_chat_that_starts_waiting_loses_its_outcome_and_its_row_keeps_its_time() {
        let mut inbox = Inbox::default();
        inbox.add(&chat("a", "a"), &Attention::Done, 1);
        inbox.set_waiting(&chat("a", "a"), true, 5);
        assert_eq!(rows(&inbox), ["a: waiting"]);
        inbox.set_waiting(&chat("a", "fix the build"), true, 9);
        let row = inbox.entries()[0];
        assert_eq!((row.chat.title.as_str(), row.state, row.at), ("fix the build", "waiting", 5));
    }

    #[test]
    fn a_change_says_so_and_one_that_changes_nothing_does_not() {
        let mut inbox = Inbox::default();
        assert!(inbox.set_waiting(&chat("a", "a"), true, 1));
        assert!(!inbox.set_waiting(&chat("a", "a"), true, 2));
        assert!(!inbox.set_waiting(&chat("b", "b"), false, 3));
        assert!(!inbox.seen("a"));
        assert!(!inbox.clear());
    }

    fn running(id: &str, state: &str) -> Running {
        Running { chat: chat(id, id), folder: "/f".into(), state: state.into() }
    }

    #[test]
    fn the_running_chats_say_who_waits_and_whose_turn_ended_out_of_view() {
        let before = [running("a", "working"), running("b", "waiting"), running("c", "working"), running("o", "working")];
        let after = [running("a", "idle"), running("d", "waiting"), running("o", "idle")];
        let changes = transitions(&before, &after, &["o".to_owned()]);
        assert_eq!(changes.waiting, vec![(chat("d", "d"), true), (chat("b", "b"), false)]);
        // a went idle, c's process ended; o is the open chat, whose outcome its events tell.
        let done: Vec<&str> = changes.done.iter().map(|chat| chat.chat.thread_id.as_str()).collect();
        assert_eq!(done, ["a", "c"]);
        // Nothing changed: no rows, apart from those still waiting.
        let same = transitions(&after, &after, &[]);
        assert_eq!(same.waiting, vec![(chat("d", "d"), true)]);
        assert!(same.done.is_empty());
    }

    #[test]
    fn a_turn_that_ended_in_the_open_chat_is_no_news_once_another_is_open() {
        let mut inbox = Inbox::default();
        let done = |inbox: &mut Inbox, before: &str, after: &str| {
            let after = [running("a", after)];
            let mut changes = transitions(&[running("a", before)], &after, &["b".to_owned()]);
            inbox.leave_out_open(&mut changes, &after);
            changes.done.len()
        };
        inbox.open_chat_ended("a", true);
        // The first read is one from before the end.
        assert_eq!(done(&mut inbox, "working", "working"), 0);
        assert_eq!(done(&mut inbox, "working", "idle"), 0);
        // Its next turn ends out of view.
        assert_eq!(done(&mut inbox, "idle", "working"), 0);
        assert_eq!(done(&mut inbox, "working", "idle"), 1);
        // And one that began while it was open.
        inbox.open_chat_ended("a", true);
        inbox.open_chat_ended("a", false);
        assert_eq!(done(&mut inbox, "working", "idle"), 1);
    }

    #[test]
    fn a_turn_of_an_agents_chat_is_not_told_but_that_it_waits_is() {
        let its = |state: &str| [Running { folder: "/agents/mail/home".into(), ..running("a", state) }, running("b", state)];
        let agents = json!({ "agents": [{ "id": "mail", "folder": "/agents/mail/home" }], "atWork": 3 });
        let mut ended = transitions(&its("working"), &its("idle"), &[]);
        ended.leave_out(&agents);
        assert_eq!(ended.done.iter().map(|chat| chat.chat.thread_id.as_str()).collect::<Vec<_>>(), ["b"]);
        let mut asks = transitions(&its("working"), &its("waiting"), &[]);
        asks.leave_out(&agents);
        assert_eq!(asks.waiting, vec![(chat("a", "a"), true), (chat("b", "b"), true)]);
    }

    #[test]
    fn a_running_chat_without_a_session_file_is_left_out() {
        let listed = json!({ "chats": [
            { "threadId": "a", "folder": "/f", "title": "fix", "sessionFile": "/s/a.jsonl", "state": "working" },
            { "threadId": "b", "folder": "/f", "title": null, "sessionFile": null, "state": "working" },
        ]});
        let chats = running_of(&listed);
        assert_eq!(chats.len(), 1);
        assert_eq!((chats[0].chat.title.as_str(), chats[0].folder.as_str()), ("fix", "/f"));
    }
}
