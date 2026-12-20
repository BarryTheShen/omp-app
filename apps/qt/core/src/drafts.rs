//! A chat's unsent text, kept as the web box keeps it (`apps/ui/src/chat/drafts.ts`), so typed text is never lost:
//! every change goes to this computer's own copy at once (`LocalDrafts`, a small file per chat), and to the server's
//! draft store (`A1.draftStore`) a moment later, where another device finds it. This computer's copy wins when both
//! exist; an empty box is kept as an empty text, so text sent or deleted here does not come back from the server's copy.
//! While the chat is open its draft follows the server's copy too: a text another window or device saved, sent or
//! cleared reaches the box while nothing of its own waits to be written.
//!
//! A new chat has no id until omp opens it, so its text is kept under `new-chat` and, once the chat has an id, under that
//! id too (`keep_for`).
//!
//! `DraftState` holds the rules and decides; the window's task does the reading and writing it asks for.

use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;

pub const PORT: &str = "A1.draftStore";

/// How long typing pauses before the server's copy is written (`SERVER_DELAY_MS`).
pub const SERVER_DELAY: Duration = Duration::from_millis(800);

/// A write that did not get through goes again after this, doubling up to `RETRY_MAX`, `RETRIES` times (`RETRY_MS`).
pub const RETRY: Duration = Duration::from_secs(2);
pub const RETRY_MAX: Duration = Duration::from_secs(30);
pub const RETRIES: u32 = 20;

/// The wait before the `failures`-th try again of a write.
pub fn retry_after(failures: u32) -> Duration {
    RETRY.saturating_mul(1 << failures.min(5)).min(RETRY_MAX)
}

/// The longest text the server keeps (its `MAX_DRAFT_TEXT`, in characters): a longer one stays on this computer only. A
/// box's text of 3.16 million characters went to the server and back at each failed write, 3 MB each way over a link
/// from China, until the link gave up (Dec 20).
pub const MAX_SERVER_TEXT: usize = 500_000;

/// Where a new chat's text is kept on this computer until the chat has an id.
pub const NEW_CHAT_KEY: &str = "new-chat";

/// A chat's scope in the draft store.
pub fn thread_scope(thread_id: &str) -> Value {
    json!({ "kind": "thread", "threadId": thread_id })
}

/// The stream the server tells a chat's draft changes on (`streamKey(port, "changed", scopeKey(scope))`).
pub fn changed_stream(thread_id: &str) -> String {
    format!("{PORT}/changed/thread:{thread_id}")
}

/// This computer's copy of each draft: a file per key, in a folder per server (a new chat's key is the same on every
/// server).
pub struct LocalDrafts {
    dir: PathBuf,
}

/// A key or a server's address as a file name: letters, digits, `.`, `-` and `_` as they are, anything else `_`.
fn file_name(text: &str) -> String {
    text.chars().map(|char| if char.is_ascii_alphanumeric() || matches!(char, '.' | '-' | '_') { char } else { '_' }).collect()
}

impl LocalDrafts {
    /// The copies kept for the server at `origin`: `$XDG_STATE_HOME/omp-desktop/drafts/<server>`, else under
    /// `~/.local/state`.
    pub fn for_server(origin: &str) -> Option<Self> {
        let base = std::env::var_os("XDG_STATE_HOME")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local").join("state")))?;
        Some(Self::in_dir(base.join("omp-desktop").join("drafts").join(file_name(origin))))
    }

    pub fn in_dir(dir: PathBuf) -> Self {
        LocalDrafts { dir }
    }

    pub fn get(&self, key: &str) -> Option<String> {
        std::fs::read_to_string(self.dir.join(file_name(key))).ok()
    }

    /// Keeps `text` under `key`; a failure leaves the copy as it was (the server's copy still gets the text).
    pub fn set(&self, key: &str, text: &str) {
        let path = self.dir.join(file_name(key));
        let partial = path.with_extension("partial");
        let _ = std::fs::create_dir_all(&self.dir)
            .and_then(|()| std::fs::write(&partial, text))
            .and_then(|()| std::fs::rename(&partial, &path));
    }
}

/// A write of the server's copy that is due: save `text`, or clear the copy when `text` is empty.
#[derive(Clone, Debug, PartialEq)]
pub struct Write {
    pub thread_id: String,
    pub text: String,
    pub expected: Option<String>,
    /// Whether `expected` is what the server's copy has (read or written); not when it could not be read.
    pub known: bool,
}

impl Write {
    /// An empty text with no copy on the server: nothing to write. A copy that could not be read is cleared all the
    /// same: a turned-down clear reads its revision and goes again.
    pub fn is_needed(&self) -> bool {
        !self.text.is_empty() || self.expected.is_some() || !self.known
    }

    /// Longer than the server keeps: not sent at all.
    pub fn too_long(&self) -> bool {
        self.text.chars().count() > MAX_SERVER_TEXT
    }

    pub fn method(&self) -> &'static str {
        if self.text.is_empty() { "clear" } else { "save" }
    }

    pub fn args(&self) -> Value {
        let scope = thread_scope(&self.thread_id);
        if self.text.is_empty() {
            json!({ "scope": scope, "expectedRevision": self.expected })
        } else {
            json!({
                "scope": scope,
                "draft": { "text": self.text, "attachments": [], "failedSends": [] },
                "expectedRevision": self.expected,
            })
        }
    }
}

/// One chat's draft: where it is kept, the server's revision, and what waits to be written.
#[derive(Debug)]
pub struct DraftState {
    /// Where this computer keeps the text: `new-chat` for a new chat, and each id the chat has had.
    keys: Vec<String>,
    /// The chat the server's copy belongs to; none for a new chat without an id yet.
    thread_id: Option<String>,
    /// Whether `load` reads the server's copy (a saved chat's own).
    load_from_server: bool,
    revision: Option<String>,
    /// Whether `revision` is the server's (read or written); not while its copy could not be read.
    known: bool,
    /// Typed text not written to the server yet.
    pending: Option<String>,
    /// The text the draft holds: the last typed, or what `loaded` found; none until one of them.
    text: Option<String>,
    /// A write of the server's copy is under way.
    writing: bool,
    /// A write waits for typing to pause.
    waiting: bool,
}

impl DraftState {
    /// The draft of a saved chat.
    pub fn for_thread(thread_id: &str) -> Self {
        DraftState {
            keys: vec![thread_id.to_owned()],
            thread_id: Some(thread_id.to_owned()),
            load_from_server: true,
            revision: None,
            known: false,
            pending: None,
            text: None,
            writing: false,
            waiting: false,
        }
    }

    /// The draft of a new chat, kept on this computer until the chat has an id.
    pub fn for_new_chat() -> Self {
        DraftState { keys: vec![NEW_CHAT_KEY.to_owned()], thread_id: None, load_from_server: false, ..Self::for_thread("") }
    }

    /// Where `loaded` reads this computer's copy from.
    pub fn load_key(&self) -> &str {
        &self.keys[0]
    }

    /// The chat whose server copy `loaded` reads; none for a new chat.
    pub fn load_thread(&self) -> Option<&str> {
        if self.load_from_server { self.thread_id.as_deref() } else { None }
    }

    /// The chat whose server copy is written and followed now.
    pub fn thread_id(&self) -> Option<&str> {
        self.thread_id.as_deref()
    }

    /// Every key this computer keeps the text under.
    pub fn keys(&self) -> &[String] {
        &self.keys
    }

    /// The text the box gets: this computer's copy, else the server's (its `get` answer), else none. Something typed
    /// before the answer stays the draft's text.
    pub fn loaded(&mut self, mine: Option<String>, theirs: Option<&Value>) -> String {
        let draft = theirs.map(|answer| &answer["draft"]);
        if self.load_from_server {
            self.revision = draft.and_then(|draft| draft["revision"].as_str()).map(str::to_owned);
            self.known = theirs.is_some();
        }
        let kept = mine.or_else(|| draft.and_then(|draft| draft["text"].as_str()).map(str::to_owned)).unwrap_or_default();
        self.text.get_or_insert_with(|| kept.clone());
        kept
    }

    /// The box holds `text` now: it is kept under every key at once, and written to the server once typing pauses.
    pub fn change(&mut self, text: &str) {
        self.text = Some(text.to_owned());
        self.pending = Some(text.to_owned());
        self.waiting = true;
    }

    /// The chat has this id now (omp opened it): from here the text is kept under it too and written there. Answers
    /// the text to keep under it now; none when the chat had this id already or nothing was typed.
    pub fn keep_for(&mut self, thread_id: &str) -> Option<String> {
        if self.keys.iter().any(|key| key == thread_id) {
            return None;
        }
        self.keys.push(thread_id.to_owned());
        self.thread_id = Some(thread_id.to_owned());
        self.revision = None;
        self.known = true;
        let text = self.text.clone()?;
        self.pending = Some(text.clone());
        self.waiting = true;
        Some(text)
    }

    /// Whether a write waits for typing to pause.
    pub fn is_waiting(&self) -> bool {
        self.waiting
    }

    /// The write due now (typing paused, or the chat is left); none when nothing waits or the chat has no id yet.
    pub fn take_write(&mut self) -> Option<Write> {
        self.waiting = false;
        let thread_id = self.thread_id.clone()?;
        let text = self.pending.take()?;
        self.writing = true;
        Some(Write { thread_id, text, expected: self.revision.clone(), known: self.known })
    }

    /// The server took the write; its answer names the revision now.
    pub fn written(&mut self, revision: Option<String>) {
        self.revision = revision;
        self.known = true;
        self.writing = false;
    }

    /// The write is not one the server keeps (too long, or refused as such): it is not tried again; the text stays on
    /// this computer, and the next thing typed is written as usual.
    pub fn refused(&mut self) {
        self.writing = false;
    }

    /// The write was turned down (another writer moved the copy on): the revision the server has now, for one more try.
    pub fn retry_with(&mut self, revision: Option<String>) {
        self.revision = revision;
        self.known = true;
    }

    /// The write ended without the server taking it (the link dropped, or the server's copy could not be read): the
    /// revision stays as it was and the text waits to go again, unless something typed since waits already. Taken as
    /// done, a clear left a sent message in the server's copy, and it came back in the box (2026-12-18).
    pub fn write_failed(&mut self, write: Write) {
        self.writing = false;
        if self.pending.is_none() {
            self.pending = Some(write.text);
            self.waiting = true;
        }
    }

    /// The server's copy as another writer left it (a `changed` event's payload): the text held before and the new one
    /// when the box should take it; none for this draft's own write, a text it holds already, another chat's copy, or
    /// while something typed here waits to be written (typing here wins, as its write will).
    pub fn theirs(&mut self, changed: &Value) -> Option<(String, String)> {
        let thread_id = self.thread_id.as_deref()?;
        if changed["scope"]["kind"] != "thread" || changed["scope"]["threadId"] != thread_id {
            return None;
        }
        let revision = changed["draft"]["revision"].as_str().map(str::to_owned);
        if revision == self.revision {
            return None;
        }
        if self.pending.is_some() || self.writing || self.waiting {
            return None;
        }
        let before = self.text.clone().unwrap_or_default();
        let next = changed["draft"]["text"].as_str().unwrap_or_default().to_owned();
        self.revision = revision;
        self.text = Some(next.clone());
        (next != before).then_some((before, next))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const THREAD: &str = "01a00000-0000-7000-8000-000000000001";

    fn copy(text: &str, revision: &str) -> Value {
        json!({ "draft": { "scope": thread_scope(THREAD), "text": text, "attachments": [], "failedSends": [],
            "revision": revision, "updatedAt": "2026-11-18T00:00:00.000Z" } })
    }

    fn changed(text: Option<&str>, revision: &str) -> Value {
        match text {
            Some(text) => json!({ "scope": thread_scope(THREAD), "draft": copy(text, revision)["draft"] }),
            None => json!({ "scope": thread_scope(THREAD), "draft": null }),
        }
    }

    /// Writes as the server would take them: each save a new revision, a clear none.
    fn write_all(draft: &mut DraftState, next_revision: &str) -> Option<Write> {
        let write = draft.take_write()?;
        draft.written(if write.text.is_empty() { None } else { Some(next_revision.to_owned()) });
        Some(write)
    }

    #[test]
    fn a_text_another_window_saved_or_cleared_reaches_this_window_with_the_text_it_held_before() {
        let mut draft = DraftState::for_thread(THREAD);
        assert_eq!(draft.loaded(None, Some(&copy("alpha", "r1"))), "alpha");
        assert_eq!(draft.theirs(&changed(None, "")), Some(("alpha".into(), String::new())));
        assert_eq!(draft.theirs(&changed(Some("a plan"), "r2")), Some((String::new(), "a plan".into())));
    }

    #[test]
    fn typing_here_wins_and_its_own_write_is_not_news() {
        let mut draft = DraftState::for_thread(THREAD);
        draft.loaded(None, Some(&json!({ "draft": null })));
        draft.change("mine");
        assert_eq!(draft.theirs(&changed(Some("theirs"), "r2")), None);
        let write = write_all(&mut draft, "r3").expect("a write");
        assert_eq!((write.method(), write.expected.as_deref()), ("save", None));
        assert_eq!(write.args()["draft"]["text"], "mine");
        assert_eq!(draft.theirs(&changed(Some("mine"), "r3")), None);
    }

    #[test]
    fn this_computers_copy_wins_and_an_emptied_box_stays_empty() {
        let mut draft = DraftState::for_thread(THREAD);
        assert_eq!(draft.loaded(Some(String::new()), Some(&copy("old", "r1"))), "");
        assert_eq!(draft.loaded(None, Some(&copy("old", "r1"))), "old");
        // Sent here: the empty box clears the server's copy, at its revision.
        let mut draft = DraftState::for_thread(THREAD);
        draft.loaded(None, Some(&copy("hello", "r1")));
        draft.change("");
        let write = draft.take_write().expect("a clear");
        assert_eq!((write.method(), write.expected.as_deref()), ("clear", Some("r1")));
        assert_eq!(write.args(), json!({ "scope": thread_scope(THREAD), "expectedRevision": "r1" }));
        // An empty box with no copy on the server writes nothing.
        let mut fresh = DraftState::for_thread(THREAD);
        fresh.loaded(None, Some(&json!({ "draft": null })));
        fresh.change("");
        assert!(!fresh.take_write().expect("due").is_needed());
    }

    #[test]
    fn a_clear_the_link_dropped_goes_again_and_a_copy_that_could_not_be_read_is_not_taken_as_none() {
        let mut draft = DraftState::for_thread(THREAD);
        draft.loaded(None, Some(&copy("sent on a bad link", "r1")));
        draft.change("");
        let clear = draft.take_write().expect("a clear");
        // Neither the clear nor a read of the server's copy got through.
        draft.write_failed(clear);
        assert!(draft.is_waiting(), "the clear waits to go again");
        let again = draft.take_write().expect("the same clear");
        assert_eq!((again.method(), again.expected.as_deref()), ("clear", Some("r1")));
        // The server's copy, told again once the link is back, is not news: the box stays empty.
        assert_eq!(draft.theirs(&changed(Some("sent on a bad link"), "r1")), None);
        // Opened while the server's copy could not be read: emptied, the box still clears it.
        let mut unread = DraftState::for_thread(THREAD);
        unread.loaded(Some("typed".into()), None);
        unread.change("");
        assert!(unread.take_write().expect("due").is_needed());
        // Typed since a write failed: the newer text goes, not the failed one.
        let mut typed = DraftState::for_thread(THREAD);
        typed.loaded(None, Some(&copy("a", "r1")));
        typed.change("ab");
        let first = typed.take_write().expect("a write");
        typed.change("abc");
        typed.write_failed(first);
        assert_eq!(typed.take_write().expect("the newer").text, "abc");
        assert_eq!(retry_after(0), RETRY);
        assert_eq!(retry_after(30), RETRY_MAX);
    }

    #[test]
    fn a_text_longer_than_the_server_keeps_is_not_sent_and_not_tried_again() {
        let mut draft = DraftState::for_thread(THREAD);
        draft.loaded(None, Some(&copy("short", "r1")));
        draft.change(&"x".repeat(MAX_SERVER_TEXT + 1));
        let long = draft.take_write().expect("a write");
        assert!(long.too_long());
        draft.refused();
        assert!(!draft.is_waiting(), "a refused write does not wait to go again");
        assert!(draft.take_write().is_none());
        // Cut back under the limit, the next thing typed is written as usual, at the copy's revision.
        draft.change("short again");
        let next = draft.take_write().expect("the next write");
        assert!(!next.too_long());
        assert_eq!((next.method(), next.expected.as_deref()), ("save", Some("r1")));
    }

    #[test]
    fn a_new_chat_keeps_its_text_here_then_under_its_id_once_it_has_one() {
        let mut draft = DraftState::for_new_chat();
        assert_eq!((draft.load_key(), draft.load_thread()), (NEW_CHAT_KEY, None));
        draft.loaded(Some("half a thought".into()), None);
        draft.change("half a thought, more");
        assert_eq!(draft.take_write(), None, "no server copy before the chat has an id");
        assert_eq!(draft.keep_for(THREAD).as_deref(), Some("half a thought, more"));
        assert_eq!(draft.keys(), [NEW_CHAT_KEY.to_owned(), THREAD.to_owned()]);
        let write = draft.take_write().expect("written under its id");
        assert_eq!((write.thread_id.as_str(), write.text.as_str()), (THREAD, "half a thought, more"));
        assert_eq!(draft.keep_for(THREAD), None, "the same id again changes nothing");
    }

    #[test]
    fn another_chats_copy_and_a_turned_down_write() {
        let mut draft = DraftState::for_thread(THREAD);
        draft.loaded(None, Some(&copy("a", "r1")));
        let other = json!({ "scope": thread_scope("01a00000-0000-7000-8000-000000000002"), "draft": copy("b", "r9")["draft"] });
        assert_eq!(draft.theirs(&other), None);
        draft.change("ab");
        let first = draft.take_write().expect("a write");
        assert_eq!(first.expected.as_deref(), Some("r1"));
        draft.retry_with(Some("r5".into()));
        draft.written(Some("r6".into()));
        assert_eq!(draft.theirs(&changed(Some("ab"), "r6")), None);
    }

    #[test]
    fn this_computers_copy_is_a_file_per_chat_in_a_folder_per_server() {
        let dir = std::env::temp_dir().join(format!("omp-desktop-drafts-{}", std::process::id()));
        let local = LocalDrafts::in_dir(dir.join(file_name("https://server.example:4451")));
        assert_eq!(local.get(THREAD), None);
        local.set(THREAD, "kept\nacross a quit");
        local.set(NEW_CHAT_KEY, "");
        assert_eq!(local.get(THREAD).as_deref(), Some("kept\nacross a quit"));
        assert_eq!(local.get(NEW_CHAT_KEY).as_deref(), Some(""));
        assert_eq!(file_name("https://server.example:4451"), "https___server.example_4451");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
