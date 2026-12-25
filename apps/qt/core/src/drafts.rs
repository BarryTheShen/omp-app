//! Unsent text, kept as the web's boxes keep it (`apps/ui/src/chat/drafts.ts`), so typed text is never lost: a chat's
//! box, and each of Workbench's (a reply, the box under the threads, the New thread form, a card's answers). Every change
//! goes to this computer's own copy at once (`LocalDrafts`, a small file per box), and to the server's draft store
//! (`A1.draftStore`) a moment later, where another device finds it.
//!
//! This computer's copy wins only while the server's lacks it (typed here and not written there yet, `unsent`) or cannot
//! be read; otherwise the server's copy is the newer one, so a text sent or cleared on another device does not come back
//! here. The box shows this computer's copy as soon as it is read, before the server answers: over a slow link that
//! answer takes seconds. While the box shows, its draft follows the server's copy too: a text another window or device
//! saved, sent or cleared reaches it while nothing of its own waits to be written.
//!
//! A new chat has no id until omp opens it, so its text is kept under `new-chat` and, once the chat has an id, under that
//! id too (`keep_for`); once the box is empty (the text was sent) the first copy goes, so what is typed in this chat from
//! then on is not found by the next new chat.
//!
//! `DraftState` holds the rules and decides; the window's task does the reading and writing it asks for.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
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

/// Where a new chat's text is kept on this computer until the chat has an id: the first app window's under this, that of
/// one beside it under its own (`new_chat_key`).
pub const NEW_CHAT_KEY: &str = "new-chat";

/// Where the new chat of `window` keeps its text: two new chats side by side showed each other's words (Dec 23).
pub fn new_chat_key(window: &str) -> String {
    if window.is_empty() { NEW_CHAT_KEY.to_owned() } else { format!("{NEW_CHAT_KEY}:{window}") }
}

/// Whose text it is: a chat's box, or one of Workbench's (`WorkDraftKey`: `compose:<chat>`, `new:<chat>`,
/// `reply:<thread>`, `answers:<thread>:<ask>`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Home {
    Chat(String),
    Work(String),
}

impl Home {
    /// Its scope in the server's draft store.
    pub fn scope(&self) -> Value {
        match self {
            Home::Chat(id) => json!({ "kind": "thread", "threadId": id }),
            Home::Work(key) => json!({ "kind": "work", "key": key }),
        }
    }

    /// The stream the server tells its changes on (`streamKey(port, "changed", scopeKey(scope))`).
    pub fn changed_stream(&self) -> String {
        match self {
            Home::Chat(id) => format!("{PORT}/changed/thread:{id}"),
            Home::Work(key) => format!("{PORT}/changed/work:{key}"),
        }
    }

    /// Where this computer keeps it: a chat's under its id, a Workbench box's under `work:<key>`.
    pub fn local_key(&self) -> String {
        match self {
            Home::Chat(id) => id.clone(),
            Home::Work(key) => format!("work:{key}"),
        }
    }
}

/// This computer's copy of a draft: its text, and whether the server's copy may lack it (typed here, not written there).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Kept {
    pub text: String,
    pub unsent: bool,
}

/// How a copy stands in its file (the web's `encodeKept`). One kept before 2026-12-23 is the bare text and counts as
/// written.
const KEPT_VERSION: u64 = 2;

fn encode(kept: &Kept) -> String {
    json!({ "v": KEPT_VERSION, "text": kept.text, "unsent": kept.unsent }).to_string()
}

fn decode(raw: String) -> Kept {
    match serde_json::from_str::<Value>(&raw) {
        Ok(value) if value["v"] == KEPT_VERSION && value["text"].is_string() => {
            Kept { text: value["text"].as_str().unwrap_or_default().to_owned(), unsent: value["unsent"] == true }
        }
        _ => Kept { text: raw, unsent: false },
    }
}

/// This computer's copy of each draft: a file per key, in a folder per server (a new chat's key is the same on every
/// server). What this run of the app kept last stands in memory over the files, which are written behind it (`kept.rs`):
/// a box left and opened again at once never reads a file its last text has not reached, and nobody waits for the disk.
pub struct LocalDrafts {
    dir: PathBuf,
}

static LATEST: LazyLock<Mutex<HashMap<PathBuf, Option<Kept>>>> = LazyLock::new(Mutex::default);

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

    fn path(&self, key: &str) -> PathBuf {
        self.dir.join(file_name(key))
    }

    pub fn get(&self, key: &str) -> Option<Kept> {
        let path = self.path(key);
        if let Some(latest) = LATEST.lock().unwrap().get(&path) {
            return latest.clone();
        }
        std::fs::read_to_string(path).ok().map(decode)
    }

    /// Keeps `kept` under `key` (none: nothing any more) while the copy there is one `still` says so of. The file follows in
    /// the order of these changes.
    fn change(&self, key: &str, kept: Option<Kept>, still: impl FnOnce(Option<&Kept>) -> bool) {
        let path = self.path(key);
        // What a file holds is in memory from its first look on, read before the others are held up.
        let known = LATEST.lock().unwrap().contains_key(&path);
        let on_disk = if known { None } else { self.get(key) };
        let mut latest = LATEST.lock().unwrap();
        let now = latest.entry(path.clone()).or_insert(on_disk);
        if !still(now.as_ref()) {
            return;
        }
        match &kept {
            Some(kept) => crate::kept::write_text(&path, encode(kept)),
            None => crate::kept::forget(&path),
        }
        *now = kept;
    }

    /// Keeps `kept` under `key`; a failure leaves the file as it was (the server's copy still gets the text).
    pub fn set(&self, key: &str, kept: Kept) {
        self.change(key, Some(kept), |_| true);
    }

    /// As `set`, unless something else was kept there since `before` was.
    pub fn follow(&self, key: &str, before: &str, kept: Kept) {
        self.change(key, Some(kept), |now| now.map_or("", |now| now.text.as_str()) == before);
    }

    /// The server's copy has `text` now: a copy here that still holds it is marked written.
    pub fn written(&self, key: &str, text: &str) {
        let kept = Kept { text: text.to_owned(), unsent: false };
        self.change(key, Some(kept), |now| now.is_some_and(|now| now.unsent && now.text == text));
    }

    pub fn remove(&self, key: &str) {
        self.change(key, None, |_| true);
    }

    /// When words were last kept under `key`, in ms since 1970; none while there are none.
    pub fn kept_at(&self, key: &str) -> Option<u64> {
        self.get(key).filter(|kept| !kept.text.is_empty())?;
        let changed = std::fs::metadata(self.path(key)).and_then(|file| file.modified()).ok();
        let since = changed.and_then(|at| at.duration_since(std::time::UNIX_EPOCH).ok());
        Some(since.map_or(0, |since| since.as_millis() as u64))
    }

    /// What is kept under `from` is kept under `to` from now on.
    pub fn rename(&self, from: &str, to: &str) {
        if let Some(kept) = self.get(from) {
            self.set(to, kept);
            self.remove(from);
        }
    }
}

/// A write of the server's copy that is due: save `text`, or clear the copy when `text` is empty.
#[derive(Clone, Debug, PartialEq)]
pub struct Write {
    pub home: Home,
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
        let scope = self.home.scope();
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

/// What `loaded` found.
#[derive(Debug, PartialEq, Eq)]
pub struct Loaded {
    /// The text the box gets.
    pub text: String,
    /// It is the server's, newer than this computer's copy: it is kept here in that one's place.
    pub keep: bool,
}

/// One draft: where it is kept, the server's revision, and what waits to be written.
#[derive(Debug)]
pub struct DraftState {
    /// Where this computer keeps the text: a new chat's key (`new_chat_key`), and each id the chat has had.
    keys: Vec<String>,
    /// Whose copy on the server it is; none for a new chat without an id yet.
    home: Option<Home>,
    /// Whether `load` reads the server's copy (a new chat has none).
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
    /// The draft of a saved chat, or of one of Workbench's boxes.
    pub fn new(home: Home) -> Self {
        DraftState {
            keys: vec![home.local_key()],
            home: Some(home),
            load_from_server: true,
            revision: None,
            known: false,
            pending: None,
            text: None,
            writing: false,
            waiting: false,
        }
    }

    /// The draft of a new chat, kept on this computer under `key` until the chat has an id.
    pub fn for_new_chat(key: String) -> Self {
        DraftState {
            keys: vec![key],
            home: None,
            load_from_server: false,
            ..Self::new(Home::Chat(String::new()))
        }
    }

    /// Where `loaded` reads this computer's copy from.
    pub fn load_key(&self) -> &str {
        &self.keys[0]
    }

    /// Whose server copy `loaded` reads; none for a new chat.
    pub fn load_home(&self) -> Option<&Home> {
        if self.load_from_server { self.home.as_ref() } else { None }
    }

    /// Whose server copy is written and followed now.
    pub fn home(&self) -> Option<&Home> {
        self.home.as_ref()
    }

    /// Every key this computer keeps the text under.
    pub fn keys(&self) -> &[String] {
        &self.keys
    }

    /// The text the box gets, from this computer's copy and the server's (its `get` answer; none when it could not be
    /// read). Something typed before the answer stays the draft's text. A text of this computer's that the server's copy
    /// lacks waits to go there.
    pub fn loaded(&mut self, mine: Option<Kept>, theirs: Option<&Value>) -> Loaded {
        let draft = theirs.map(|answer| &answer["draft"]);
        if self.load_from_server {
            self.revision = draft.and_then(|draft| draft["revision"].as_str()).map(str::to_owned);
            self.known = theirs.is_some();
        }
        let there = draft.and_then(|draft| draft["text"].as_str()).unwrap_or_default();
        let unsent = mine.as_ref().is_some_and(|mine| mine.unsent);
        let from_here = unsent || (mine.is_some() && theirs.is_none());
        let keep = !from_here && mine.as_ref().is_some_and(|mine| mine.text != there);
        let text = if from_here { mine.map(|mine| mine.text).unwrap_or_default() } else { there.to_owned() };
        // The server's copy could not be read: a text it may lack goes there all the same, once it can be reached.
        let lacks = from_here && if theirs.is_some() { text != there } else { self.home.is_some() && unsent };
        // Something typed since is newer than both copies, and goes there itself.
        if lacks && self.pending.is_none() && self.text.is_none() {
            self.pending = Some(text.clone());
            self.waiting = true;
        }
        self.text.get_or_insert_with(|| text.clone());
        Loaded { text, keep }
    }

    /// The box holds `text` now: it is kept under every key at once, and written to the server once typing pauses.
    pub fn change(&mut self, text: &str) {
        self.text = Some(text.to_owned());
        self.pending = Some(text.to_owned());
        self.waiting = true;
    }

    /// The chat has this id now (omp opened it): from here the text is kept under it too and written there. Answers
    /// whether there is one to write; not when the chat had this id already or nothing was typed.
    pub fn keep_for(&mut self, thread_id: &str) -> bool {
        if self.keys.iter().any(|key| key == thread_id) {
            return false;
        }
        self.keys.push(thread_id.to_owned());
        self.home = Some(Home::Chat(thread_id.to_owned()));
        self.revision = None;
        self.known = true;
        self.pending.clone_from(&self.text);
        self.waiting = self.text.is_some();
        self.waiting
    }

    /// The new chat has an id and its box is empty (its text was sent): what is typed from here is no longer kept under
    /// the new chat's key, where the next new chat would find it.
    pub fn leave_new_chat(&mut self) {
        if self.keys.len() > 1 && self.keys[0].starts_with(NEW_CHAT_KEY) && self.text.as_deref() == Some("") {
            self.keys.remove(0);
        }
    }

    /// Whether a write waits for typing to pause.
    pub fn is_waiting(&self) -> bool {
        self.waiting
    }

    /// The write due now (typing paused, or the box is left); none when nothing waits or the chat has no id yet.
    pub fn take_write(&mut self) -> Option<Write> {
        self.waiting = false;
        let home = self.home.clone()?;
        let text = self.pending.take()?;
        self.writing = true;
        Some(Write { home, text, expected: self.revision.clone(), known: self.known })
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
    /// when the box should take it; none for this draft's own write, a text it holds already, another box's copy, or
    /// while something typed here waits to be written (typing here wins, as its write will).
    pub fn theirs(&mut self, changed: &Value) -> Option<(String, String)> {
        if self.home.as_ref().is_none_or(|home| changed["scope"] != home.scope()) {
            return None;
        }
        let revision = changed["draft"]["revision"].as_str().map(str::to_owned);
        if revision == self.revision && self.known {
            return None;
        }
        if self.pending.is_some() || self.writing || self.waiting {
            return None;
        }
        let before = self.text.clone().unwrap_or_default();
        let next = changed["draft"]["text"].as_str().unwrap_or_default().to_owned();
        self.revision = revision;
        self.known = true;
        self.text = Some(next.clone());
        (next != before).then_some((before, next))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const THREAD: &str = "01a00000-0000-7000-8000-000000000001";

    fn scope() -> Value {
        Home::Chat(THREAD.into()).scope()
    }
    fn chat() -> DraftState {
        DraftState::new(Home::Chat(THREAD.into()))
    }
    fn unsent(text: &str) -> Option<Kept> {
        Some(Kept { text: text.into(), unsent: true })
    }
    fn written(text: &str) -> Option<Kept> {
        Some(Kept { text: text.into(), unsent: false })
    }

    fn copy(text: &str, revision: &str) -> Value {
        json!({ "draft": { "scope": scope(), "text": text, "attachments": [], "failedSends": [],
            "revision": revision, "updatedAt": "2026-11-18T00:00:00.000Z" } })
    }

    fn changed(text: Option<&str>, revision: &str) -> Value {
        match text {
            Some(text) => json!({ "scope": scope(), "draft": copy(text, revision)["draft"] }),
            None => json!({ "scope": scope(), "draft": null }),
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
        let mut draft = chat();
        assert_eq!(draft.loaded(None, Some(&copy("alpha", "r1"))).text, "alpha");
        assert_eq!(draft.theirs(&changed(None, "")), Some(("alpha".into(), String::new())));
        assert_eq!(draft.theirs(&changed(Some("a plan"), "r2")), Some((String::new(), "a plan".into())));
    }

    #[test]
    fn a_copy_read_late_does_not_go_over_what_was_typed_and_written_meanwhile() {
        // Typed on a slow line before the first read answered: the older text of this computer's is not written again.
        let mut draft = chat();
        draft.change("typed since");
        assert_eq!(write_all(&mut draft, "r1").map(|write| write.text).as_deref(), Some("typed since"));
        draft.loaded(unsent("from the last time"), Some(&copy("typed since", "r1")));
        assert!(!draft.is_waiting(), "nothing is left to write");
        // Sent: the server's copy goes too.
        draft.change("");
        let cleared = draft.take_write().unwrap();
        assert!(cleared.is_needed());
        assert_eq!(cleared.args()["expectedRevision"], "r1");
    }

    #[test]
    fn typing_here_wins_and_its_own_write_is_not_news() {
        let mut draft = chat();
        draft.loaded(None, Some(&json!({ "draft": null })));
        draft.change("mine");
        assert_eq!(draft.theirs(&changed(Some("theirs"), "r2")), None);
        let write = write_all(&mut draft, "r3").expect("a write");
        assert_eq!((write.method(), write.expected.as_deref()), ("save", None));
        assert_eq!(write.args()["draft"]["text"], "mine");
        assert_eq!(draft.theirs(&changed(Some("mine"), "r3")), None);
    }

    #[test]
    fn this_computers_copy_wins_only_while_the_servers_lacks_it() {
        // Typed on another device and sent there: the text this computer kept from before does not come back.
        let mut draft = chat();
        let found = draft.loaded(written("half a thought"), Some(&json!({ "draft": null })));
        assert_eq!(found, Loaded { text: String::new(), keep: true });
        assert!(!draft.is_waiting());
        // Typed on another device since: that is the newer text.
        assert_eq!(chat().loaded(written("old"), Some(&copy("newer", "r2"))), Loaded { text: "newer".into(), keep: true });
        assert_eq!(chat().loaded(written("same"), Some(&copy("same", "r2"))), Loaded { text: "same".into(), keep: false });
        assert_eq!(chat().loaded(None, Some(&copy("theirs", "r1"))), Loaded { text: "theirs".into(), keep: false });
        // Typed (or sent, which empties it) here while the server was out of reach: it wins and goes there now.
        for text in ["typed on a plane", ""] {
            let mut draft = chat();
            assert_eq!(draft.loaded(unsent(text), Some(&copy("old", "r1"))), Loaded { text: text.into(), keep: false });
            let write = draft.take_write().expect("it goes to the server");
            assert_eq!((write.text.as_str(), write.expected.as_deref()), (text, Some("r1")));
        }
        // The server cannot be read: what this computer has, and nothing is written over what it may hold.
        let mut draft = chat();
        assert_eq!(draft.loaded(written("kept here"), None), Loaded { text: "kept here".into(), keep: false });
        assert!(!draft.is_waiting());
        // Read once the link is back, its newer text reaches the box.
        assert_eq!(draft.theirs(&changed(Some("newer"), "r3")), Some(("kept here".into(), "newer".into())));
        // Typed here and never written: what the server is found to hold, once it can be read, does not take its place.
        let mut draft = chat();
        assert_eq!(draft.loaded(unsent("on a plane"), None).text, "on a plane");
        assert_eq!(draft.theirs(&changed(Some("older"), "r3")), None);
        assert_eq!(draft.take_write().expect("it goes there").text, "on a plane");
        // What was typed while the server's copy was on its way stays.
        let mut draft = chat();
        draft.change("quick");
        draft.loaded(None, Some(&copy("slow", "r1")));
        assert_eq!(draft.take_write().expect("a write").text, "quick");
    }

    #[test]
    fn an_emptied_box_stays_empty() {
        // Sent here: the empty box clears the server's copy, at its revision.
        let mut draft = chat();
        draft.loaded(None, Some(&copy("hello", "r1")));
        draft.change("");
        let write = draft.take_write().expect("a clear");
        assert_eq!((write.method(), write.expected.as_deref()), ("clear", Some("r1")));
        assert_eq!(write.args(), json!({ "scope": scope(), "expectedRevision": "r1" }));
        // An empty box with no copy on the server writes nothing.
        let mut fresh = chat();
        fresh.loaded(None, Some(&json!({ "draft": null })));
        fresh.change("");
        assert!(!fresh.take_write().expect("due").is_needed());
    }

    #[test]
    fn a_clear_the_link_dropped_goes_again_and_a_copy_that_could_not_be_read_is_not_taken_as_none() {
        let mut draft = chat();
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
        let mut unread = chat();
        unread.loaded(written("typed"), None);
        unread.change("");
        assert!(unread.take_write().expect("due").is_needed());
        // Typed since a write failed: the newer text goes, not the failed one.
        let mut typed = chat();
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
        let mut draft = chat();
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
        let key = new_chat_key("window-2");
        assert_ne!(key, new_chat_key("window-3"));
        let mut draft = DraftState::for_new_chat(key.clone());
        assert_eq!((draft.load_key(), draft.load_home()), (key.as_str(), None));
        assert_eq!(draft.loaded(unsent("half a thought"), None).text, "half a thought");
        draft.change("half a thought, more");
        assert_eq!(draft.take_write(), None, "no server copy before the chat has an id");
        assert!(draft.keep_for(THREAD));
        assert_eq!(draft.keys(), [key.clone(), THREAD.to_owned()]);
        let write = draft.take_write().expect("written under its id");
        assert_eq!((&write.home, write.text.as_str()), (&Home::Chat(THREAD.into()), "half a thought, more"));
        assert!(!draft.keep_for(THREAD), "the same id again changes nothing");
        // Sent: the box is empty, and what is typed here from now on is this chat's alone.
        draft.leave_new_chat();
        assert_eq!(draft.keys(), [key.clone(), THREAD.to_owned()], "text still in the box is kept under both");
        draft.change("");
        draft.leave_new_chat();
        assert_eq!(draft.keys(), [THREAD.to_owned()]);
    }

    #[test]
    fn another_chats_copy_and_a_turned_down_write() {
        let mut draft = chat();
        draft.loaded(None, Some(&copy("a", "r1")));
        let other = json!({ "scope": Home::Chat("01a00000-0000-7000-8000-000000000002".into()).scope(), "draft": copy("b", "r9")["draft"] });
        assert_eq!(draft.theirs(&other), None);
        draft.change("ab");
        let first = draft.take_write().expect("a write");
        assert_eq!(first.expected.as_deref(), Some("r1"));
        draft.retry_with(Some("r5".into()));
        draft.written(Some("r6".into()));
        assert_eq!(draft.theirs(&changed(Some("ab"), "r6")), None);
    }

    #[test]
    fn a_workbench_box_is_kept_and_followed_under_its_own_key() {
        let reply = Home::Work("reply:mxabc12".into());
        assert_eq!(reply.scope(), json!({ "kind": "work", "key": "reply:mxabc12" }));
        assert_eq!(reply.changed_stream(), "A1.draftStore/changed/work:reply:mxabc12");
        assert_eq!(reply.local_key(), "work:reply:mxabc12");
        assert_eq!(Home::Chat(THREAD.into()).changed_stream(), format!("A1.draftStore/changed/thread:{THREAD}"));
        let mut draft = DraftState::new(reply.clone());
        draft.loaded(None, Some(&json!({ "draft": null })));
        draft.change("yes, do that");
        let write = write_all(&mut draft, "r1").expect("a write");
        assert_eq!(write.args()["scope"], reply.scope());
        // Finished and sent on the phone: this box empties too.
        assert_eq!(draft.theirs(&json!({ "scope": reply.scope(), "draft": null })), Some(("yes, do that".into(), String::new())));
        assert_eq!(draft.theirs(&changed(Some("a chat's"), "r9")), None);
    }

    #[test]
    fn this_computers_copy_is_a_file_per_box_in_a_folder_per_server() {
        let dir = std::env::temp_dir().join(format!("omp-desktop-drafts-{}", std::process::id()));
        let folder = dir.join(file_name("https://server.example:4451"));
        let local = LocalDrafts::in_dir(folder.clone());
        assert_eq!(local.get(THREAD), None);
        local.set(THREAD, Kept { text: "kept\nacross a quit".into(), unsent: true });
        local.set(NEW_CHAT_KEY, Kept { text: String::new(), unsent: false });
        local.set("work:reply:mx1", Kept { text: "half".into(), unsent: true });
        // As the next run of the app reads them: from the files alone.
        let fresh = |key: &str| {
            crate::kept::settle();
            LATEST.lock().unwrap().remove(&local.path(key));
            local.get(key)
        };
        assert_eq!(fresh(THREAD), unsent("kept\nacross a quit"));
        assert_eq!(fresh(NEW_CHAT_KEY), written(""));
        assert_eq!(fresh("work:reply:mx1"), unsent("half"));
        // Written to the server: marked so, unless it was typed on since.
        local.written(THREAD, "an older text");
        assert_eq!(fresh(THREAD), unsent("kept\nacross a quit"));
        local.written(THREAD, "kept\nacross a quit");
        assert_eq!(fresh(THREAD), written("kept\nacross a quit"));
        // A copy from before the mark is the bare text.
        std::fs::write(folder.join("old"), "{ \"not\": \"ours\" }").unwrap();
        assert_eq!(local.get("old"), written("{ \"not\": \"ours\" }"));
        // What another device wrote takes the place of the copy it was written over, not of what was typed since.
        local.set(THREAD, Kept { text: "typed on".into(), unsent: true });
        local.follow(THREAD, "kept\nacross a quit", Kept { text: "theirs".into(), unsent: false });
        assert_eq!(local.get(THREAD), unsent("typed on"));
        local.follow(THREAD, "typed on", Kept { text: "theirs".into(), unsent: false });
        assert_eq!(fresh(THREAD), written("theirs"));
        assert_eq!((local.kept_at(NEW_CHAT_KEY), local.kept_at("nothing")), (None, None));
        assert!(local.kept_at("work:reply:mx1") > Some(0));
        local.rename("work:reply:mx1", NEW_CHAT_KEY);
        assert_eq!((fresh("work:reply:mx1"), fresh(NEW_CHAT_KEY)), (None, unsent("half")));
        local.remove(THREAD);
        assert_eq!((local.get(THREAD), fresh(THREAD)), (None, None));
        assert_eq!(file_name("https://server.example:4451"), "https___server.example_4451");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
