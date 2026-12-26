//! The person's messages to chats that the server has not answered yet, kept on this computer until it has (the web's
//! `unsentMessages`), so that none is lost. A message written while its new chat was still opening went with the chat's
//! task when the person left the chat, closed its window or quit the app (found by the desktop's own tests, Dec 23).
//!
//! Each is sent by one sender at a time: it is `Held` while its chat opens, `InLine` behind the one before it in a chat that
//! has an id, `Going` once a window sends it, and `Left` when that window let its new chat go, closed, or belonged to an
//! earlier run of the app. The ones left are sent apart from any
//! window (`session.rs` `send_left`), under the same id, which the server takes once. One that could not go, or was taken
//! back, while no window showed its chat waits here too (`Back`), with its pictures, for that chat's box to show. Stop does
//! the same with those of its chat that are not `Out` yet: they would begin a reply after it.

use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{json, Value};
use tokio::sync::Notify;

use crate::kept;
use crate::notices::split_app_notice;
use crate::sending::copy_after;

/// Where they are kept (`kept::state_file`).
pub const FILE: &str = "unsent-messages.json";
/// One older than this is not sent any more: its words go back into its chat's box.
pub const KEPT_FOR_MS: u64 = 24 * 60 * 60_000;
/// Before the names of new chats the server has given no id yet; no id of a chat starts so.
const NEW: &str = "new:";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum With {
    /// It waits in a window for its new chat to open.
    Held,
    /// It goes once the one before it in its chat went (`session.rs` `in_order`), whatever its window shows by then.
    InLine,
    /// A sender has it; it waits there for its pictures, for a link, or for its chat to open again.
    Going,
    /// The server may have it: it went, and was not turned down.
    Out,
    /// Nobody has it: the next one to look sends it.
    Left,
    /// It goes to no chat any more, but into its chat's box when that shows next.
    Back,
    /// A notice that Stop took out of omp's queue: it goes into its chat's next reply (`wait_for_reply`).
    NextReply,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Unsent {
    pub send_id: String,
    /// The server it goes to.
    pub server: String,
    /// The chat's id, or the name of a new one that has none yet (`new_chat`).
    pub chat: String,
    /// It was written in a new chat: with that chat gone from the server, it starts another in `folder`.
    pub starts: bool,
    pub folder: String,
    pub text: String,
    /// omp's image blocks.
    pub images: Vec<Value>,
    /// When it was sent, ms.
    pub at: u64,
    /// omp's copy of it is later than this (`sending::copy_after`).
    pub after: f64,
}

impl Unsent {
    fn of(kept: &Value) -> Option<Unsent> {
        let text = |key: &str| kept[key].as_str().map(str::to_owned);
        let at = kept["at"].as_u64()?;
        Some(Unsent {
            send_id: text("sendId")?,
            server: text("server")?,
            chat: text("chat")?,
            starts: kept["starts"] == true,
            folder: text("folder")?,
            text: text("text")?,
            images: kept["images"].as_array().cloned().unwrap_or_default(),
            at,
            after: kept["after"].as_f64().unwrap_or_else(|| copy_after(None, false, at as i64)),
        })
    }

    fn json(&self) -> Value {
        json!({
            "sendId": self.send_id, "server": self.server, "chat": self.chat, "starts": self.starts,
            "folder": self.folder, "text": self.text, "images": self.images, "at": self.at, "after": self.after,
        })
    }

    /// The chat's id, once it has one.
    pub fn thread_id(&self) -> Option<&str> {
        (!self.chat.starts_with(NEW)).then_some(self.chat.as_str())
    }
}

/// The name of a new chat until it has an id: `mark` tells it from every other of this run and of earlier ones.
pub fn new_chat(mark: &str) -> String {
    format!("{NEW}{mark}")
}

#[derive(Default)]
struct State {
    messages: Vec<(Unsent, With)>,
}

#[derive(Default)]
pub struct Messages {
    state: Mutex<State>,
    /// One write at a time, each of what is held then.
    file: Mutex<Option<PathBuf>>,
    left: Notify,
    stopped: Notify,
}

impl Messages {
    /// With what an earlier run of the app still had on its way.
    pub fn kept_in(file: Option<PathBuf>) -> Messages {
        let kept = file.as_deref().map(kept::read).unwrap_or(Value::Null);
        let with = |kept: &Value| match () {
            () if kept["back"] == true => With::Back,
            () if kept["withNextReply"] == true => With::NextReply,
            () => With::Left,
        };
        let messages =
            kept.as_array().into_iter().flatten().filter_map(|kept| Some((Unsent::of(kept)?, with(kept)))).collect();
        Messages { state: Mutex::new(State { messages }), file: Mutex::new(file), ..Messages::default() }
    }

    /// Writes what is on its way now.
    pub fn save(&self) {
        let file = self.file.lock().unwrap();
        let Some(file) = file.as_deref() else { return };
        let json = |(one, with): &(Unsent, With)| {
            let mut kept = one.json();
            match with {
                With::Back => kept["back"] = json!(true),
                With::NextReply => kept["withNextReply"] = json!(true),
                _ => {}
            }
            kept
        };
        let held: Vec<Value> = self.state.lock().unwrap().messages.iter().map(json).collect();
        if held.is_empty() {
            kept::forget(file);
        } else {
            kept::write(file, &Value::from(held));
        }
    }

    /// A message of a window's, from the press on.
    pub fn hold(&self, message: Unsent) {
        self.state.lock().unwrap().messages.push((message, With::Held));
    }

    /// Its chat has an id, and it has its place in the line there.
    pub fn in_line(&self, send_id: &str) {
        let mut state = self.state.lock().unwrap();
        if let Some((_, with)) = state.messages.iter_mut().find(|(one, with)| one.send_id == send_id && *with == With::Held) {
            *with = With::InLine;
        }
    }

    /// Whether the window that held it may send it: not when it was let go meanwhile, and another sends it.
    pub fn goes(&self, send_id: &str) -> bool {
        let mut state = self.state.lock().unwrap();
        let waits = |with: With| matches!(with, With::Held | With::InLine);
        match state.messages.iter_mut().find(|(one, with)| one.send_id == send_id && waits(*with)) {
            Some((_, with)) => {
                *with = With::Going;
                true
            }
            None => false,
        }
    }

    /// Its sender sends it now: false when a Stop took it since.
    pub fn goes_out(&self, send_id: &str) -> bool {
        self.turns(send_id, |with| matches!(with, With::Going | With::Out), With::Out)
    }

    /// The server turned it down, so it has not taken it: it waits to go again.
    pub fn turned_down(&self, send_id: &str) {
        self.turns(send_id, |with| with == With::Out, With::Going);
    }

    fn turns(&self, send_id: &str, from: impl Fn(With) -> bool, to: With) -> bool {
        let mut state = self.state.lock().unwrap();
        let found = state.messages.iter_mut().find(|(one, with)| one.send_id == send_id && from(*with));
        found.map(|(_, with)| *with = to).is_some()
    }

    /// Whether its sender still has it.
    pub fn is_going(&self, send_id: &str) -> bool {
        let state = self.state.lock().unwrap();
        state.messages.iter().any(|(one, with)| one.send_id == send_id && matches!(with, With::Going | With::Out))
    }

    /// Returns once a Stop took it from its sender.
    pub async fn stopped(&self, send_id: &str) {
        loop {
            let mut told = std::pin::pin!(self.stopped.notified());
            told.as_mut().enable();
            if !self.is_going(send_id) {
                return;
            }
            told.await;
        }
    }

    /// Stop in `chat`: what has not gone out there does not go any more, whoever would have sent it. A notice waits for the
    /// next reply; the person's own wait for the chat's box, also after a restart. Their ids, in the order they were written.
    pub fn stop(&self, same: impl Fn(&str) -> bool, chat: &str) -> Vec<String> {
        let mut own = Vec::new();
        for (one, with) in self.state.lock().unwrap().messages.iter_mut() {
            let waits = matches!(with, With::Held | With::InLine | With::Going | With::Left);
            if !waits || one.chat != chat || !same(&one.server) {
                continue;
            }
            if split_app_notice(&one.text).is_some() {
                *with = With::NextReply;
            } else {
                *with = With::Back;
                own.push(one.send_id.clone());
            }
        }
        self.stopped.notify_waiters();
        own
    }

    /// Those of `stop` for the box now, with what omp gave back; not the ones the chat's box has taken since (`back_for`).
    pub fn take_stopped(&self, send_ids: &[String]) -> Vec<Unsent> {
        self.take_back(|one| send_ids.contains(&one.send_id))
    }

    fn take_back(&self, which: impl Fn(&Unsent) -> bool) -> Vec<Unsent> {
        let mut state = self.state.lock().unwrap();
        let (back, others): (Vec<_>, Vec<_>) =
            std::mem::take(&mut state.messages).into_iter().partition(|(one, with)| *with == With::Back && which(one));
        state.messages = others;
        back.into_iter().map(|(one, _)| one).collect()
    }

    /// What it goes with in the end: the chat's copy of it is known by that.
    pub fn goes_with(&self, send_id: &str, text: &str, images: &[Value]) {
        if let Some((one, _)) = self.state.lock().unwrap().messages.iter_mut().find(|(one, _)| one.send_id == send_id) {
            text.clone_into(&mut one.text);
            images.clone_into(&mut one.images);
        }
    }

    /// The server has it, or it is back in its box.
    pub fn done(&self, send_id: &str) {
        self.state.lock().unwrap().messages.retain(|(one, _)| one.send_id != send_id);
    }

    /// The new chat `name` has its id.
    pub fn named(&self, name: &str, thread_id: &str) {
        for (one, _) in self.state.lock().unwrap().messages.iter_mut().filter(|(one, _)| one.chat == name) {
            thread_id.clone_into(&mut one.chat);
        }
    }

    /// The window lets the chat go (its id, or its name before it had one): what it still held for it is left to the next
    /// one to look. Their ids. Not what is in line there: that goes on in its order (a second sender's went first, Dec 23).
    pub fn leave_chat(&self, chat: &str) -> Vec<String> {
        self.leave(|one, with| with == With::Held && one.chat == chat)
    }

    /// A sender that cannot go on (its window closed) leaves its message to the next one to look.
    pub fn leave_message(&self, send_id: &str) {
        self.leave(|one, _| one.send_id == send_id);
    }

    fn leave(&self, which: impl Fn(&Unsent, With) -> bool) -> Vec<String> {
        let mut left = Vec::new();
        for (one, with) in self.state.lock().unwrap().messages.iter_mut() {
            if which(one, *with) {
                *with = With::Left;
                left.push(one.send_id.clone());
            }
        }
        if !left.is_empty() {
            self.left.notify_waiters();
        }
        left
    }

    /// Takes those left for `server` (`same`: whether another address is this server's too), a chat's in the order they
    /// were written.
    pub fn take_left(&self, same: impl Fn(&str) -> bool) -> Vec<Vec<Unsent>> {
        let mut chats: Vec<Vec<Unsent>> = Vec::new();
        for (one, with) in self.state.lock().unwrap().messages.iter_mut() {
            if *with != With::Left || !same(&one.server) {
                continue;
            }
            *with = With::Going;
            match chats.iter_mut().find(|chat| chat[0].chat == one.chat) {
                Some(chat) => chat.push(one.clone()),
                None => chats.push(vec![one.clone()]),
            }
        }
        chats
    }

    /// `message` is for its chat's box, which no window shows now.
    pub fn keep_back(&self, message: Unsent) {
        self.state.lock().unwrap().messages.push((message, With::Back));
    }

    /// Takes what waits for the box of `chat` (none: of a new chat), which shows now, in the order it came back.
    pub fn back_for(&self, same: impl Fn(&str) -> bool, chat: Option<&str>) -> Vec<Unsent> {
        self.take_back(|one| same(&one.server) && one.thread_id() == chat)
    }

    /// A thread's news or a wake-up that Stop took out of omp's queue: not the person's to send again, and it was lost. omp
    /// begins a reply for anything queued while it rests, which would undo the Stop, so it waits for the next one.
    pub fn wait_for_reply(&self, notice: Unsent) {
        self.state.lock().unwrap().messages.push((notice, With::NextReply));
    }

    /// The texts of those that wait in `chat`, with their pictures.
    pub fn waiting_in(&self, same: impl Fn(&str) -> bool, chat: &str) -> Vec<(String, Vec<Value>)> {
        let waits = |(one, with): &&(Unsent, With)| *with == With::NextReply && one.chat == chat && same(&one.server);
        self.state.lock().unwrap().messages.iter().filter(waits).map(|(one, _)| (one.text.clone(), one.images.clone())).collect()
    }

    /// Takes those that wait in `chat`, whose reply began. They stay kept until `done`, for a start before that.
    pub fn take_waiting(&self, same: impl Fn(&str) -> bool, chat: &str) -> Vec<Unsent> {
        let mut taken = Vec::new();
        for (one, with) in self.state.lock().unwrap().messages.iter_mut() {
            if *with == With::NextReply && one.chat == chat && same(&one.server) {
                *with = With::Going;
                taken.push(one.clone());
            }
        }
        taken
    }

    /// Told when some are left.
    pub fn left(&self) -> tokio::sync::futures::Notified<'_> {
        self.left.notified()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(send_id: &str, chat: &str) -> Unsent {
        Unsent {
            send_id: send_id.into(),
            server: "https://a".into(),
            chat: chat.into(),
            starts: chat.starts_with(NEW),
            folder: "/w".into(),
            text: format!("words of {send_id}"),
            images: Vec::new(),
            at: 5,
            after: 4.0,
        }
    }

    #[test]
    fn a_notice_that_stop_took_waits_for_its_chats_next_reply() {
        let messages = Messages::default();
        messages.wait_for_reply(message("n1", "chat-1"));
        assert_eq!(messages.waiting_in(|_| true, "chat-1").len(), 1);
        assert!(messages.waiting_in(|_| true, "chat-2").is_empty());
        assert!(messages.take_left(|_| true).is_empty(), "nobody sends it apart: that would begin a reply");
        assert!(messages.back_for(|_| true, Some("chat-1")).is_empty(), "nor is it for the box");
        assert_eq!(messages.take_waiting(|_| true, "chat-1").len(), 1);
        assert!(messages.take_waiting(|_| true, "chat-1").is_empty(), "one window sends it");
        assert!(messages.waiting_in(|_| true, "chat-1").is_empty());
    }

    /// A chat with one message out, one its sender still has, one in line, one a closed window left, and another chat's.
    fn sending() -> Messages {
        let messages = Messages::default();
        for send_id in ["out", "going", "line", "left"] {
            messages.hold(message(send_id, "t1"));
            messages.in_line(send_id);
        }
        messages.hold(message("other", "t2"));
        assert!(messages.goes("out") && messages.goes_out("out") && messages.goes("going"));
        messages.leave_message("left");
        messages
    }

    #[test]
    fn stop_takes_what_has_not_gone_out_and_the_box_gets_it_once() {
        let messages = sending();
        let taken = messages.stop(|server| server == "https://a", "t1");
        assert_eq!(taken, ["going", "line", "left"]);
        assert!(!messages.goes("line") && !messages.goes_out("going"), "their senders end");
        assert!(messages.take_left(|_| true).is_empty(), "nor does another send them");
        assert!(messages.goes_out("out") && messages.goes("other"));
        // Another Stop before the first is answered has none of them.
        assert!(messages.stop(|_| true, "t1").is_empty());
        let words = |back: Vec<Unsent>| back.into_iter().map(|one| one.send_id).collect::<Vec<_>>();
        assert_eq!(words(messages.take_stopped(&taken)), ["going", "line", "left"]);
        assert!(messages.take_stopped(&taken).is_empty());
        // The chat's box showed anew meanwhile: it has them already.
        let messages = sending();
        let taken = messages.stop(|_| true, "t1");
        assert_eq!(messages.back_for(|_| true, Some("t1")).len(), 3);
        assert!(messages.take_stopped(&taken).is_empty());
    }

    #[test]
    fn stop_takes_one_the_server_turned_down_and_leaves_a_notice_to_the_next_reply() {
        let messages = sending();
        messages.turned_down("out");
        assert_eq!(messages.stop(|_| true, "t1"), ["out", "going", "line", "left"]);
        let notice = Unsent { text: "<app-notice source=\"wake\">\nx\n</app-notice>".into(), ..message("n", "t1") };
        assert!(split_app_notice(&notice.text).is_some());
        messages.wait_for_reply(notice);
        assert_eq!(messages.take_waiting(|_| true, "t1").len(), 1);
        assert!(messages.stop(|_| true, "t1").is_empty());
        assert_eq!(messages.waiting_in(|_| true, "t1").len(), 1);
    }

    #[tokio::test]
    async fn a_sender_hears_that_stop_took_its_message() {
        let messages = sending();
        let (stopped, ()) = tokio::join!(
            tokio::time::timeout(std::time::Duration::from_secs(5), messages.stopped("going")),
            async {
                tokio::task::yield_now().await;
                messages.stop(|_| true, "t1");
            }
        );
        assert!(stopped.is_ok());
        assert!(tokio::time::timeout(std::time::Duration::from_millis(20), messages.stopped("out")).await.is_err());
    }

    fn ids(chats: &[Vec<Unsent>]) -> Vec<Vec<&str>> {
        chats.iter().map(|chat| chat.iter().map(|one| one.send_id.as_str()).collect()).collect()
    }

    #[test]
    fn a_new_chat_left_while_it_opens_leaves_its_messages_to_be_sent_once() {
        let messages = Messages::default();
        let (first, second) = (new_chat("1"), new_chat("2"));
        messages.hold(message("a", &first));
        messages.hold(message("b", &first));
        messages.hold(message("c", &second));
        assert_eq!(messages.leave_chat(&first), ["a", "b"]);
        // The window's own task ends as it is let go, but may have begun already: one of the two sends.
        assert!(!messages.goes("a"));
        assert_eq!(ids(&messages.take_left(|server| server == "https://a")), [["a", "b"]]);
        assert!(messages.take_left(|_| true).is_empty());
        assert!(messages.goes("c"));
        assert!(messages.leave_chat(&second).is_empty(), "a sender has it");
    }

    #[test]
    fn a_chat_is_known_by_its_id_once_it_has_one() {
        let messages = Messages::default();
        let name = new_chat("1");
        messages.hold(message("a", &name));
        assert_eq!(message("a", &name).thread_id(), None);
        messages.named(&name, "t1");
        assert_eq!(messages.leave_chat("t1"), ["a"]);
        let left = messages.take_left(|_| true);
        assert_eq!((left[0][0].thread_id(), left[0][0].starts), (Some("t1"), true));
    }

    #[test]
    fn what_came_back_waits_for_its_own_chats_box_and_is_sent_by_nobody() {
        let dir = std::env::temp_dir().join(format!("unsent-back-{}", std::process::id()));
        let file = dir.join(FILE);
        let messages = Messages::kept_in(Some(file.clone()));
        messages.keep_back(message("a", "t1"));
        messages.keep_back(message("b", &new_chat("2")));
        messages.keep_back(message("c", "t1"));
        messages.save();
        // Also after a restart of the app.
        let next = Messages::kept_in(Some(file.clone()));
        assert!(next.take_left(|_| true).is_empty());
        assert!(next.back_for(|_| true, Some("t2")).is_empty());
        assert!(next.back_for(|server| server == "https://other", Some("t1")).is_empty());
        let ids = |back: Vec<Unsent>| back.into_iter().map(|one| one.send_id).collect::<Vec<_>>();
        assert_eq!(ids(next.back_for(|_| true, Some("t1"))), ["a", "c"]);
        assert_eq!(ids(next.back_for(|_| true, None)), ["b"]);
        assert!(next.back_for(|_| true, Some("t1")).is_empty(), "each once");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_next_run_of_the_app_finds_what_was_on_its_way() {
        let dir = std::env::temp_dir().join(format!("unsent-{}", std::process::id()));
        let file = dir.join(FILE);
        let messages = Messages::kept_in(Some(file.clone()));
        messages.hold(message("a", "t1"));
        messages.hold(message("b", "t2"));
        assert!(messages.goes("b"));
        messages.save();
        let next = Messages::kept_in(Some(file.clone()));
        assert!(next.take_left(|server| server == "https://other").is_empty());
        assert_eq!(ids(&next.take_left(|_| true)), [["a"], ["b"]]);
        next.done("a");
        next.done("b");
        next.save();
        kept::settle();
        assert!(!file.exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn what_is_in_line_stays_there_when_its_chat_is_followed_anew_or_let_go() {
        let messages = Messages::default();
        for send_id in ["a", "b"] {
            messages.hold(message(send_id, "t1"));
            messages.in_line(send_id);
        }
        assert!(messages.goes("a"));
        assert!(messages.leave_chat("t1").is_empty());
        assert!(messages.take_left(|_| true).is_empty());
        assert!(messages.goes("b"), "its own sender goes on with it");
        // Its window closed: each leaves the line as its turn comes, so the next sender has them in their order.
        messages.leave_message("a");
        messages.leave_message("b");
        assert_eq!(ids(&messages.take_left(|_| true)), [["a", "b"]]);
    }

    #[test]
    fn a_window_that_closed_leaves_the_message_it_was_sending() {
        let messages = Messages::default();
        messages.hold(message("a", "t1"));
        assert!(messages.goes("a"));
        messages.leave_message("a");
        assert_eq!(ids(&messages.take_left(|_| true)), [["a"]]);
    }
}
