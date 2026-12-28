//! Unsent text (`omp_core::drafts`, the web's `drafts.ts`): a task per box that shows, the open chat's and each of
//! Workbench's, that keeps what the box holds on this computer at once and on the server once typing pauses, gives the box
//! its kept text when it opens (this computer's at once, the server's in its place when that is the newer), and follows
//! the server's copy, over each new link again. A box left lets its task write what waits and end.
//!
//! The chat's box hears `draftLoaded` and `draftFollowed`, a Workbench box `boxLoaded` and `boxFollowed` with its key.

use super::{qobject, OnWindow, Qt, Shared};
use crate::runtime::runtime;
use core::pin::Pin;
use cxx_qt::{CxxQtType, Threading};
use cxx_qt_lib::QString;
use omp_core::client::{CallError, Connection};
use omp_core::drafts::{
    retry_after, DraftState, Home, Kept, LocalDrafts, Write, PORT, RETRIES, SERVER_DELAY,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Arc, LazyLock, Mutex};
use tokio::sync::mpsc;
use tokio::time::Instant;

/// What the window asks of a box's draft.
enum DraftCommand {
    /// The box holds this text now.
    Change(String),
    /// The new chat has this id now.
    KeepFor(String),
    /// The box is left: write what waits, then end.
    Close,
}

/// A box's draft task.
pub(super) struct DraftHandle {
    commands: mpsc::UnboundedSender<DraftCommand>,
    task: tokio::task::JoinHandle<()>,
    /// Its server, and where this computer keeps its text.
    place: (String, String),
}

/// The drafts of boxes that went, still writing what waited, by their place. The next box of a place waits for the one
/// before it: read ahead of that, the server's copy looked empty, a message sent at once from the box shown again cleared
/// nothing there, and its text came back into the box later, ready to go twice.
static LEAVING: LazyLock<Mutex<HashMap<(String, String), tokio::task::JoinHandle<()>>>> = LazyLock::new(Mutex::default);

impl DraftHandle {
    /// The box goes: its draft writes what waits, and ends.
    fn leave(self) {
        let _ = self.commands.send(DraftCommand::Close);
        let mut leaving = LEAVING.lock().unwrap();
        leaving.retain(|_, task| !task.is_finished());
        leaving.insert(self.place, self.task);
    }
}

/// The window closes: each of its boxes writes what waits. Resolves once they have.
pub(super) fn leave_all(shared: &Shared) -> impl std::future::Future<Output = ()> + Send + 'static {
    let mut left: Vec<DraftHandle> = shared.draft.lock().unwrap().take().into_iter().collect();
    left.extend(shared.boxes.lock().unwrap().drain().map(|(_, draft)| draft));
    for draft in &left {
        let _ = draft.commands.send(DraftCommand::Close);
    }
    async move {
        for draft in left {
            let _ = draft.task.await;
        }
    }
}

/// Whose box the task's texts go to: the chat's, while it is still that chat's (`draft_generation`), or one of
/// Workbench's, by its key.
#[derive(Clone)]
enum Holder {
    Chat(u64),
    Work(String),
}

impl Holder {
    /// The box gets its kept text, unless something is in it already.
    fn loaded(&self, qt: &Qt, shared: &Arc<Shared>, text: String) {
        match self.clone() {
            Holder::Chat(mine) => tell_chat(qt, shared, mine, move |session| session.draft_loaded(QString::from(text.as_str()))),
            Holder::Work(key) => {
                let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.box_loaded(QString::from(key.as_str()), QString::from(text.as_str())));
            }
        }
    }

    /// What came back for the chat while no window showed it (`GivenBack::wait`) goes into its box, after its own text.
    fn given_back(&self, qt: &Qt, shared: &Arc<Shared>, origin: &str) {
        let Holder::Chat(mine) = *self else { return };
        let origin = origin.to_owned();
        tell_chat(qt, shared, mine, move |session| {
            if let Some(back) = super::back_for_box(&origin, &session.chat_id().to_string()) {
                session.restored(QString::from(back.as_str()));
            }
        });
    }

    /// The box takes `next` while it still holds `before`.
    fn followed(&self, qt: &Qt, shared: &Arc<Shared>, before: String, next: String) {
        let (before, next) = (QString::from(before.as_str()), QString::from(next.as_str()));
        match self.clone() {
            Holder::Chat(mine) => tell_chat(qt, shared, mine, move |session| session.draft_followed(before, next)),
            Holder::Work(key) => {
                let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.box_followed(QString::from(key.as_str()), before, next));
            }
        }
    }
}

/// Runs `act` in the window, unless the box belongs to another chat's draft since.
fn tell_chat(qt: &Qt, shared: &Arc<Shared>, mine: u64, act: impl FnOnce(Pin<&mut qobject::Session>) + Send + 'static) {
    let still = Arc::clone(shared);
    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
        if still.draft_generation.load(Ordering::SeqCst) == mine {
            act(session);
        }
    });
}

/// The server's copy followed: its events, the stream and the link it came on (to let it go).
struct Followed {
    events: mpsc::UnboundedReceiver<omp_core::protocol::Event>,
    stream: String,
    connection: Arc<Connection>,
}

impl Drop for Followed {
    fn drop(&mut self) {
        self.connection.unsubscribe(&self.stream);
    }
}

/// The link, while it is to the server the draft belongs to: after a switch to another server nothing of the first one's
/// is written there.
fn link(shared: &Shared, origin: &str) -> Option<Arc<Connection>> {
    let connection = shared.connection()?;
    (*shared.server.lock().unwrap() == origin).then_some(connection)
}

/// Follows the server's copy over the link there is; the one followed before is let go first (it may be the same stream).
fn follow(shared: &Shared, origin: &str, state: &DraftState, followed: &mut Option<Followed>) {
    *followed = None;
    let (Some(home), Some(connection)) = (state.home(), link(shared, origin)) else { return };
    let stream = home.changed_stream();
    if let Ok(events) = connection.subscribe(&stream, None) {
        *followed = Some(Followed { events, stream, connection });
    }
}

/// The server's next `changed` payload; waits for ever while nothing is followed.
async fn next_change(followed: &mut Option<Followed>) -> Option<Value> {
    match followed {
        Some(followed) => followed.events.recv().await.map(|event| event.payload),
        None => std::future::pending().await,
    }
}

/// The server's copy of `home` (its `get` answer); none when it could not be read.
async fn read(connection: Option<Arc<Connection>>, home: Option<Home>) -> Option<Value> {
    connection?.call(PORT, "get", json!({ "scope": home?.scope() })).await.ok()
}

/// Writes `write` to the server; answers the revision its copy has now.
async fn call(connection: &Connection, write: &Write) -> Result<Option<String>, CallError> {
    let answer = connection.call(PORT, write.method(), write.args()).await?;
    Ok(answer["revision"].as_str().map(str::to_owned))
}

/// How a write of the server's copy ended.
enum Wrote {
    /// The server's copy holds it now, at this revision (none: there is no copy).
    Done(Option<String>),
    /// It is not one the server keeps (too long, or refused as such).
    Refused,
    /// It did not get through; with the revision the server's copy has, if that was read meanwhile.
    Failed(Option<Option<String>>),
}

/// Writes the server's copy; a write another writer turned down is made once more at the revision the server has now.
async fn put(connection: Option<Arc<Connection>>, write: Write) -> (Write, Wrote) {
    if !write.is_needed() {
        return (write, Wrote::Done(None));
    }
    if write.too_long() {
        return (write, Wrote::Refused);
    }
    let Some(connection) = connection else { return (write, Wrote::Failed(None)) };
    match call(&connection, &write).await {
        Ok(revision) => return (write, Wrote::Done(revision)),
        // Refused for what it is (a server with a smaller limit): reading the copy and writing again would not help.
        Err(CallError::App(error)) if error.code == "invalid_args" => return (write, Wrote::Refused),
        Err(_) => {}
    }
    // Out of reach as well (a slow or dropped link): the revision stays as it was, and the write goes again.
    let Some(current) = read(Some(Arc::clone(&connection)), Some(write.home.clone())).await else {
        return (write, Wrote::Failed(None));
    };
    let revision = current["draft"]["revision"].as_str().map(str::to_owned);
    let again = Write { expected: revision.clone(), known: true, ..write };
    let wrote = if !again.is_needed() {
        Wrote::Done(None)
    } else {
        call(&connection, &again).await.map_or(Wrote::Failed(Some(revision)), Wrote::Done)
    };
    (again, wrote)
}

/// Takes in how a write ended. Answers whether it waits to go again.
fn settle(state: &mut DraftState, local: Option<&LocalDrafts>, write: Write, wrote: Wrote) -> bool {
    match wrote {
        Wrote::Done(revision) => {
            state.written(revision);
            for key in state.keys() {
                if let Some(local) = local {
                    local.written(key, &write.text);
                }
            }
            false
        }
        Wrote::Refused => {
            state.refused();
            false
        }
        Wrote::Failed(revision) => {
            if let Some(revision) = revision {
                state.retry_with(revision);
            }
            state.write_failed(write);
            true
        }
    }
}

/// Keeps the server's `text` here under each key the draft has, over `before`: what is typed is kept by the window
/// itself, at once (`draft_changed`), and nothing older goes over it.
fn follow_here(local: Option<&LocalDrafts>, state: &DraftState, before: &str, text: &str) {
    if let Some(local) = local {
        for key in state.keys() {
            local.follow(key, before, Kept { text: text.to_owned(), unsent: false });
        }
    }
}

async fn run(
    qt: Qt,
    shared: Arc<Shared>,
    holder: Holder,
    origin: String,
    mut state: DraftState,
    mut commands: mpsc::UnboundedReceiver<DraftCommand>,
    mut before: Option<tokio::task::JoinHandle<()>>,
) {
    let local = LocalDrafts::for_server(&origin);
    let local = local.as_ref();
    let mut linked = shared.linked.subscribe();
    let kept_here = local.and_then(|local| local.get(state.load_key()));
    // This computer's copy at once: over a slow link the server's answer takes seconds, in which the box looked empty,
    // and what was typed in it wrote over the kept text.
    let early = kept_here.as_ref().map(|kept| kept.text.clone()).unwrap_or_default();
    if !early.is_empty() {
        holder.loaded(&qt, &shared, early.clone());
    }
    holder.given_back(&qt, &shared, &origin);
    let mut kept_here = Some(kept_here);
    // The server's copy on its way: the first read, once the draft before this one has written, then one after each new
    // link.
    let mut reading: Option<Pin<Box<dyn std::future::Future<Output = Option<Value>> + Send>>> = None;
    if before.is_none() {
        reading = Some(Box::pin(read(link(&shared, &origin), state.load_home().cloned())));
    }
    let mut followed = None;
    follow(&shared, &origin, &state, &mut followed);
    // The write under way. What the server tells meanwhile is taken in as it comes (and left, `DraftState::theirs`), and
    // before the write's own answer (`biased`): read after it, an answer from before the write was taken for news, and
    // the words written while the link was down went from the box once it was back.
    let mut writing: Option<Pin<Box<dyn std::future::Future<Output = (Write, Wrote)> + Send>>> = None;
    // The revision told last while a write was under way: another one than the write's own is another writer's.
    let mut told: Option<Option<String>> = None;
    let mut due: Option<Instant> = None;
    // Writes that did not get through since the last that did, or since typing.
    let mut failures: u32 = 0;
    let mut typed = false;
    loop {
        tokio::select! {
            biased;
            command = commands.recv() => match command {
                Some(DraftCommand::Change(text)) => {
                    typed = true;
                    state.change(&text);
                    state.leave_new_chat();
                    failures = 0;
                    due = Some(Instant::now() + SERVER_DELAY);
                }
                Some(DraftCommand::KeepFor(thread_id)) => {
                    if state.keep_for(&thread_id) {
                        due = Some(Instant::now() + SERVER_DELAY);
                    }
                    state.leave_new_chat();
                    follow(&shared, &origin, &state, &mut followed);
                }
                Some(DraftCommand::Close) | None => {
                    if let Some(before) = before.take() {
                        let _ = before.await;
                    }
                    if let Some(writing) = writing.take() {
                        let (write, wrote) = writing.await;
                        settle(&mut state, local, write, wrote);
                    }
                    if let Some(write) = state.take_write() {
                        let (write, wrote) = put(link(&shared, &origin), write).await;
                        settle(&mut state, local, write, wrote);
                    }
                    return;
                }
            },
            _ = async { before.as_mut().expect("guarded").await }, if before.is_some() => {
                before = None;
                reading = Some(Box::pin(read(link(&shared, &origin), state.load_home().cloned())));
                if state.is_waiting() {
                    due = Some(Instant::now());
                }
            }
            theirs = async { reading.as_mut().expect("guarded").as_mut().await }, if reading.is_some() => {
                reading = None;
                if let Some(mine) = kept_here.take() {
                    let found = state.loaded(mine, theirs.as_ref());
                    if !typed {
                        if found.keep {
                            follow_here(local, &state, &early, &found.text);
                        }
                        if early.is_empty() {
                            holder.loaded(&qt, &shared, found.text);
                        } else if found.text != early {
                            holder.followed(&qt, &shared, early.clone(), found.text);
                        }
                    }
                    if state.is_waiting() && due.is_none() {
                        due = Some(Instant::now() + SERVER_DELAY);
                    }
                } else if let (Some(theirs), Some(home)) = (theirs, state.home()) {
                    // Read again over a new link: what changed there meanwhile was told to no one here.
                    let changed = json!({ "scope": home.scope(), "draft": theirs["draft"] });
                    if let Some((before, next)) = state.theirs(&changed) {
                        follow_here(local, &state, &before, &next);
                        holder.followed(&qt, &shared, before, next);
                    }
                }
            }
            changed = next_change(&mut followed) => match changed {
                Some(changed) => {
                    if writing.is_some() {
                        told = Some(changed["draft"]["revision"].as_str().map(str::to_owned));
                    }
                    if let Some((before, next)) = state.theirs(&changed) {
                        follow_here(local, &state, &before, &next);
                        holder.followed(&qt, &shared, before, next);
                    }
                }
                None => followed = None,
            },
            (write, wrote) = async { writing.as_mut().expect("guarded").as_mut().await }, if writing.is_some() => {
                writing = None;
                let revision = if let Wrote::Done(revision) = &wrote { Some(revision.clone()) } else { None };
                if !settle(&mut state, local, write, wrote) {
                    failures = 0;
                } else if due.is_none() && failures < RETRIES {
                    due = Some(Instant::now() + retry_after(failures));
                    failures += 1;
                }
                // Typed meanwhile, and its wait is over.
                if state.is_waiting() && due.is_none() && failures == 0 {
                    due = Some(Instant::now());
                }
                // A read still on its way was asked before the write ended and may tell of the time before it; and another
                // writer's copy came after ours: how it stands now is read.
                let theirs = told.take().is_some_and(|told| revision.is_some_and(|revision| told != revision));
                if reading.is_some() || theirs {
                    let home = if kept_here.is_some() { state.load_home() } else { state.home() };
                    reading = Some(Box::pin(read(link(&shared, &origin), home.cloned())));
                }
            }
            () = async { tokio::time::sleep_until(due.unwrap_or_else(Instant::now)).await }, if due.is_some() => {
                due = None;
                // One write at a time, this box's or the one's before it: what is typed during one goes once it has ended.
                if writing.is_none() && before.is_none() {
                    if let Some(write) = state.take_write() {
                        writing = Some(Box::pin(put(link(&shared, &origin), write)));
                    }
                }
            }
            // A new link: the server's copy is followed over it, and read once for what changed without it.
            Ok(()) = linked.changed() => {
                follow(&shared, &origin, &state, &mut followed);
                let home = if kept_here.is_some() { state.load_home() } else { state.home() };
                if let (Some(home), None) = (home, &before) {
                    reading = Some(Box::pin(read(link(&shared, &origin), Some(home.clone()))));
                }
                if state.is_waiting() {
                    failures = 0;
                    due = Some(Instant::now());
                }
            }
        }
    }
}

fn start(qt: Qt, shared: Arc<Shared>, holder: Holder, origin: String, state: DraftState) -> DraftHandle {
    let (commands, receiver) = mpsc::unbounded_channel();
    let place = (origin.clone(), state.load_key().to_owned());
    let before = LEAVING.lock().unwrap().remove(&place);
    let task = runtime().spawn(run(qt, shared, holder, origin, state, receiver, before));
    DraftHandle { commands, task, place }
}

/// The Workbench texts an older version kept in a file of their own, once a run: each goes on as this server's draft.
fn take_old_boxes(origin: &str) {
    static TAKEN: std::sync::Once = std::sync::Once::new();
    TAKEN.call_once(|| {
        let (Some(path), Some(local)) = (omp_core::kept::state_file(omp_core::kept::BOXES), LocalDrafts::for_server(origin)) else { return };
        for (name, text) in omp_core::kept::take_boxes(&path) {
            let key = Home::Work(name).local_key();
            if local.get(&key).is_none() {
                local.set(&key, Kept { text, unsent: true });
            }
        }
    });
}

impl qobject::Session {
    /// The box belongs to another chat now (`thread_id`, none for a new chat): the last chat's draft writes what waits,
    /// and this chat's draft gives the box its kept text (`draftLoaded`; the box emptied on `chatSwitched`). What the last
    /// draft's task still tells is dropped (`draft_generation`).
    pub(super) fn switch_draft(self: Pin<&mut Self>, thread_id: Option<&str>) {
        let shared = Arc::clone(&self.rust().shared);
        if let Some(old) = shared.draft.lock().unwrap().take() {
            old.leave();
        }
        let new_chat = thread_id.is_none().then(|| self.rust().new_chat_key());
        let state = match (thread_id, &new_chat) {
            (Some(thread_id), _) => DraftState::new(Home::Chat(thread_id.to_owned())),
            (None, key) => DraftState::for_new_chat(key.clone().unwrap_or_default()),
        };
        *shared.new_chat_draft.lock().unwrap() = new_chat;
        let mine = shared.draft_generation.fetch_add(1, Ordering::SeqCst) + 1;
        let draft = start(self.qt_thread(), Arc::clone(&shared), Holder::Chat(mine), self.server().to_string(), state);
        *shared.draft.lock().unwrap() = Some(draft);
    }

    /// The new chat has its id now: its text is kept under it too.
    pub(super) fn keep_draft_for(&self, thread_id: &str) {
        self.keep_new_chat_text(thread_id, None);
        self.keep_attachments_for_new_chat();
        if let Some(draft) = self.rust().shared.draft.lock().unwrap().as_mut() {
            let _ = draft.commands.send(DraftCommand::KeepFor(thread_id.to_owned()));
            thread_id.clone_into(&mut draft.place.1);
        }
    }

    /// A new chat has an id, and its box holds `text` (none: what it held). Its text stays under the new chat's key too,
    /// for a start before anything was sent in it, until the box is emptied: what is typed from there is this chat's alone,
    /// and the next new chat finds nothing of it.
    fn keep_new_chat_text(&self, thread_id: &str, text: Option<&str>) {
        let mut new_chat = self.rust().shared.new_chat_draft.lock().unwrap();
        let (Some(key), Some(local)) = (new_chat.clone(), LocalDrafts::for_server(&self.server().to_string())) else { return };
        let kept = text.map(|text| Kept { text: text.to_owned(), unsent: true }).or_else(|| local.get(&key));
        let Some(kept) = kept else { return };
        if kept.text.is_empty() {
            local.remove(&key);
            *new_chat = None;
            self.forget_new_chat_attachments(&key);
        } else {
            local.set(&key, kept.clone());
        }
        local.set(thread_id, kept);
    }

    /// What the message box is kept under: its chat's id, or this window's new chat.
    pub(super) fn box_key(&self) -> String {
        let chat = self.chat_id().to_string();
        if chat.is_empty() { self.rust().new_chat_key() } else { chat }
    }

    pub fn draft_changed(mut self: Pin<&mut Self>, text: &QString) {
        // Typed before any chat was shown: it belongs to the new chat the message will start.
        if self.rust().shared.draft.lock().unwrap().is_none() {
            self.as_mut().switch_draft(None);
        }
        if let Some(draft) = self.rust().shared.draft.lock().unwrap().as_ref() {
            let text = text.to_string();
            // At once: the chat left and opened again finds it, whatever its last task has come to by then. (That task kept
            // it, a step behind the typing: the next new chat opened with part of the last one's words, Dec 23.)
            if let Some(local) = LocalDrafts::for_server(&self.server().to_string()) {
                local.set(&self.box_key(), Kept { text: text.clone(), unsent: true });
            }
            let chat = self.chat_id().to_string();
            if !chat.is_empty() {
                self.keep_new_chat_text(&chat, Some(&text));
            }
            let _ = draft.commands.send(DraftCommand::Change(text));
        }
    }

    /// One of Workbench's boxes shows now: it gets its kept text (`boxLoaded`) and follows the server's copy.
    pub fn follow_box(self: Pin<&mut Self>, key: &QString) {
        let key = key.to_string();
        take_old_boxes(&self.server().to_string());
        let shared = Arc::clone(&self.rust().shared);
        let mut boxes = shared.boxes.lock().unwrap();
        if !boxes.contains_key(&key) {
            let home = DraftState::new(Home::Work(key.clone()));
            let draft = start(self.qt_thread(), Arc::clone(&shared), Holder::Work(key.clone()), self.server().to_string(), home);
            boxes.insert(key, draft);
        }
    }

    pub fn leave_box(&self, key: &QString) {
        if let Some(draft) = self.rust().shared.boxes.lock().unwrap().remove(&key.to_string()) {
            draft.leave();
        }
    }

    /// A Workbench box holds `text` now; one that does not show (its message came back) is kept all the same.
    pub fn box_changed(self: Pin<&mut Self>, key: &QString, text: &QString) {
        let key = key.to_string();
        let text = text.to_string();
        let origin = self.server().to_string();
        if let Some(local) = LocalDrafts::for_server(&origin) {
            local.set(&Home::Work(key.clone()).local_key(), Kept { text: text.clone(), unsent: true });
        }
        let shared = Arc::clone(&self.rust().shared);
        if let Some(draft) = shared.boxes.lock().unwrap().get(&key) {
            let _ = draft.commands.send(DraftCommand::Change(text));
            return;
        }
        let draft = start(self.qt_thread(), Arc::clone(&shared), Holder::Work(key.clone()), origin, DraftState::new(Home::Work(key)));
        let _ = draft.commands.send(DraftCommand::Change(text));
        draft.leave();
    }

    pub fn kept_here(&self, key: &QString) -> QString {
        let kept = LocalDrafts::for_server(&self.server().to_string()).and_then(|local| local.get(&key.to_string()));
        QString::from(kept.map(|kept| kept.text).unwrap_or_default().as_str())
    }

    pub fn keep_here(&self, key: &QString, text: &QString) {
        let Some(local) = LocalDrafts::for_server(&self.server().to_string()) else { return };
        let (key, text) = (key.to_string(), text.to_string());
        if text.is_empty() {
            local.remove(&key);
        } else {
            local.set(&key, Kept { text, unsent: false });
        }
    }

    /// What this computer keeps of a Workbench box.
    pub fn kept_box(&self, key: &QString) -> QString {
        take_old_boxes(&self.server().to_string());
        let kept = LocalDrafts::for_server(&self.server().to_string()).and_then(|local| local.get(&Home::Work(key.to_string()).local_key()));
        QString::from(kept.map(|kept| kept.text).unwrap_or_default().as_str())
    }
}
