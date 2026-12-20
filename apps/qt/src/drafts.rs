//! The open chat's draft (`omp_core::drafts`, the web box's `drafts.ts`): a task per chat that keeps what the box holds
//! on this computer at once and on the server once typing pauses, gives the box the kept text when the chat opens
//! (`draftLoaded`), and follows the server's copy (`draftFollowed`). Switching chats lets the last one's task write what
//! waits and end.

use super::{qobject, Qt, Shared};
use crate::runtime::runtime;
use core::pin::Pin;
use cxx_qt::{CxxQtType, Threading};
use cxx_qt_lib::QString;
use omp_core::client::{CallError, Connection};
use omp_core::drafts::{
    changed_stream, retry_after, thread_scope, DraftState, LocalDrafts, Write, PORT, RETRIES, SERVER_DELAY,
};
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tokio::sync::mpsc;
use tokio::time::Instant;

/// What the window asks of the open chat's draft.
enum DraftCommand {
    /// The box holds this text now.
    Change(String),
    /// The new chat has this id now.
    KeepFor(String),
    /// The chat is left: write what waits, then end.
    Close,
}

/// The open chat's draft task.
pub(super) struct DraftHandle {
    commands: mpsc::UnboundedSender<DraftCommand>,
}

/// The server's copy followed: its events, the stream and the link it came on (to let it go).
struct Followed {
    events: mpsc::UnboundedReceiver<omp_core::protocol::Event>,
    stream: String,
    connection: Arc<Connection>,
}

impl Followed {
    fn stop(self) {
        self.connection.unsubscribe(&self.stream);
    }
}

fn follow(shared: &Shared, state: &DraftState) -> Option<Followed> {
    let thread_id = state.thread_id()?;
    let connection = shared.connection()?;
    let stream = changed_stream(thread_id);
    let events = connection.subscribe(&stream, None).ok()?;
    Some(Followed { events, stream, connection })
}

/// The server's next `changed` payload; waits for ever while nothing is followed.
async fn next_change(followed: &mut Option<Followed>) -> Option<Value> {
    match followed {
        Some(followed) => followed.events.recv().await.map(|event| event.payload),
        None => std::future::pending().await,
    }
}

/// Runs `act` in the window, unless the box belongs to another chat's draft since.
fn tell(qt: &Qt, shared: &Arc<Shared>, mine: u64, act: impl FnOnce(Pin<&mut qobject::Session>) + Send + 'static) {
    let still = Arc::clone(shared);
    let _ = qt.queue(move |session: Pin<&mut qobject::Session>| {
        if still.draft_generation.load(Ordering::SeqCst) == mine {
            act(session);
        }
    });
}

/// Writes `write` to the server; answers the revision its copy has now.
async fn call(connection: &Connection, write: &Write) -> Result<Option<String>, CallError> {
    let answer = connection.call(PORT, write.method(), write.args()).await?;
    Ok(answer["revision"].as_str().map(str::to_owned))
}

/// Writes the server's copy if a write is due; a write another writer turned down is made once more at the revision the
/// server has now. Answers whether a write did not get through and waits to go again.
async fn write_now(shared: &Shared, state: &mut DraftState) -> bool {
    let Some(write) = state.take_write() else { return false };
    if !write.is_needed() {
        state.written(None);
        return false;
    }
    if write.too_long() {
        state.refused();
        return false;
    }
    let Some(connection) = shared.connection() else {
        state.write_failed(write);
        return true;
    };
    match call(&connection, &write).await {
        Ok(revision) => state.written(revision),
        // Refused for what it is (a server with a smaller limit): reading the copy and writing again would not help.
        Err(CallError::App(error)) if error.code == "invalid_args" => state.refused(),
        Err(_) => {
            // Out of reach as well (a slow or dropped link): the revision stays as it was, and the write goes again.
            let Ok(current) = connection.call(PORT, "get", json!({ "scope": thread_scope(&write.thread_id) })).await else {
                state.write_failed(write);
                return true;
            };
            let revision = current["draft"]["revision"].as_str().map(str::to_owned);
            state.retry_with(revision.clone());
            let again = Write { expected: revision, known: true, ..write };
            if !again.is_needed() {
                state.written(None);
                return false;
            }
            match call(&connection, &again).await {
                Ok(revision) => state.written(revision),
                Err(_) => {
                    state.write_failed(again);
                    return true;
                }
            }
        }
    }
    false
}

async fn run(
    qt: Qt,
    shared: Arc<Shared>,
    mine: u64,
    origin: String,
    mut state: DraftState,
    mut commands: mpsc::UnboundedReceiver<DraftCommand>,
) {
    let local = LocalDrafts::for_server(&origin);
    let kept_here = local.as_ref().and_then(|local| local.get(state.load_key()));
    let theirs = match (state.load_thread(), shared.connection()) {
        (Some(thread_id), Some(connection)) => {
            connection.call(PORT, "get", json!({ "scope": thread_scope(thread_id) })).await.ok()
        }
        _ => None,
    };
    let kept = state.loaded(kept_here, theirs.as_ref());
    tell(&qt, &shared, mine, move |session| session.draft_loaded(QString::from(kept.as_str())));
    let mut followed = follow(&shared, &state);
    let mut due: Option<Instant> = None;
    // Writes that did not get through since the last that did, or since typing.
    let mut failures: u32 = 0;
    loop {
        tokio::select! {
            command = commands.recv() => match command {
                Some(DraftCommand::Change(text)) => {
                    if let Some(local) = &local {
                        for key in state.keys() {
                            local.set(key, &text);
                        }
                    }
                    state.change(&text);
                    failures = 0;
                    due = Some(Instant::now() + SERVER_DELAY);
                }
                Some(DraftCommand::KeepFor(thread_id)) => {
                    if let Some(text) = state.keep_for(&thread_id) {
                        if let Some(local) = &local {
                            local.set(&thread_id, &text);
                        }
                        due = Some(Instant::now() + SERVER_DELAY);
                    }
                    if let Some(old) = followed.take() {
                        old.stop();
                    }
                    followed = follow(&shared, &state);
                }
                Some(DraftCommand::Close) | None => {
                    write_now(&shared, &mut state).await;
                    if let Some(old) = followed.take() {
                        old.stop();
                    }
                    return;
                }
            },
            () = async { tokio::time::sleep_until(due.unwrap_or_else(Instant::now)).await }, if due.is_some() => {
                due = None;
                if !write_now(&shared, &mut state).await {
                    failures = 0;
                } else if failures < RETRIES {
                    due = Some(Instant::now() + retry_after(failures));
                    failures += 1;
                }
            }
            changed = next_change(&mut followed) => match changed {
                Some(changed) => {
                    if let Some((before, next)) = state.theirs(&changed) {
                        if let Some(local) = &local {
                            for key in state.keys() {
                                local.set(key, &next);
                            }
                        }
                        tell(&qt, &shared, mine, move |session| {
                            session.draft_followed(QString::from(before.as_str()), QString::from(next.as_str()))
                        });
                    }
                }
                // The link went: what the server tells is not followed until the chat opens again.
                None => followed = None,
            },
        }
    }
}

impl qobject::Session {
    /// The box belongs to another chat now (`thread_id`, none for a new chat): the last chat's draft writes what waits,
    /// and this chat's draft gives the box its kept text (`draftLoaded`; the box emptied on `chatSwitched`). What the last
    /// draft's task still tells is dropped (`draft_generation`).
    pub(super) fn switch_draft(self: Pin<&mut Self>, thread_id: Option<&str>) {
        let shared = Arc::clone(&self.rust().shared);
        if let Some(old) = shared.draft.lock().unwrap().take() {
            let _ = old.commands.send(DraftCommand::Close);
        }
        let state = match thread_id {
            Some(thread_id) => DraftState::for_thread(thread_id),
            None => DraftState::for_new_chat(),
        };
        let (commands, receiver) = mpsc::unbounded_channel();
        let mine = shared.draft_generation.fetch_add(1, Ordering::SeqCst) + 1;
        let origin = self.server().to_string();
        runtime().spawn(run(self.qt_thread(), Arc::clone(&shared), mine, origin, state, receiver));
        *shared.draft.lock().unwrap() = Some(DraftHandle { commands });
    }

    /// The new chat has its id now: its text is kept under it too.
    pub(super) fn keep_draft_for(&self, thread_id: &str) {
        if let Some(draft) = self.rust().shared.draft.lock().unwrap().as_ref() {
            let _ = draft.commands.send(DraftCommand::KeepFor(thread_id.to_owned()));
        }
    }

    pub fn draft_changed(mut self: Pin<&mut Self>, text: &QString) {
        // Typed before any chat was shown: it belongs to the new chat the message will start.
        if self.rust().shared.draft.lock().unwrap().is_none() {
            self.as_mut().switch_draft(None);
        }
        if let Some(draft) = self.rust().shared.draft.lock().unwrap().as_ref() {
            let _ = draft.commands.send(DraftCommand::Change(text.to_string()));
        }
    }
}
