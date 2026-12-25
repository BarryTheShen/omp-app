//! Opening a chat and following it, as the web app's controller does (`apps/ui/src/chat/controller.ts`, `#open`): the
//! chat's view is taken (`A0.chatSession.open`, which starts or joins its omp) while the newest window of its file is
//! read (`A1.sessionFileStore.readEntryWindow`); then its events are followed from the start of the server's replay,
//! with whole messages asked for (`setEventOptions`, `full`), and each one goes into its `ChatState`. A turn that ended
//! after the window was read came in the replay without omp's entry ids: the window is read once more for it.

use crate::chat::{ChatState, CutResult};
use crate::client::{CallError, Connection};
use crate::protocol::Event;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::{mpsc, Notify};

/// The newest window's budget: about the screens a desktop shows before the reader scrolls up.
const WINDOW_BYTES: u64 = 1024 * 1024;
/// On a slow link (`Connection::slow`), as the web app reads it there: 1 MB took 19 to 40 s from China even compressed;
/// older windows come as the reader scrolls up.
const SLOW_WINDOW_BYTES: u64 = 128 * 1024;
/// The first window of a chat opened on a slow link: one or two screens, shown at once; the next 128 KB is read right
/// after the chat is live (`session.rs`). On the owner's laptop link from China (about 6 KB/s, Dec 20) a 128 KB first
/// window was 24-86 KB compressed and the chat showed nothing for 9-16 s; 32 KB of his chats is 5-14 KB compressed.
const FIRST_SLOW_WINDOW_BYTES: u64 = 32 * 1024;
/// A closed tool card shows none of its output; an opened one reads its whole entry (`read_entry`). 2 KB as the web and the iPhone app
/// ask: outputs were most of a long chat's older windows (Dec 21).
const OUTPUT_BYTES: u64 = 2 * 1024;
/// Light windows (`light`) hold several times the rows of the others, so theirs are as small as the pages' own: the one an
/// open reads first, and the others.
const FIRST_LIGHT_WINDOW_BYTES: u64 = 128 * 1024;
const LIGHT_WINDOW_BYTES: u64 = 256 * 1024;
pub(crate) const SESSION_FILES: &str = "A1.sessionFileStore";
const CHAT: &str = "A0.chatSession";

/// The chat's event stream.
pub fn stream_key(thread_id: &str) -> String {
    format!("{CHAT}/event/{thread_id}")
}

pub struct Followed {
    pub thread_id: String,
    pub session_file: Option<String>,
    pub events: mpsc::UnboundedReceiver<Event>,
}

/// A window of the file: its entries and whether older ones remain.
pub async fn read_window(
    connection: &Connection,
    session_file: &str,
    before: Option<&str>,
) -> Result<(Vec<Value>, bool), CallError> {
    window(connection, session_file, before, None, window_bytes(connection)).await
}

/// The window an open reads first: on a slow link smaller than the others, so the chat shows sooner.
async fn read_first(connection: &Connection, session_file: &str) -> Result<(Vec<Value>, bool), CallError> {
    window(connection, session_file, None, None, first_bytes(connection)).await
}

/// A read from the file's end: only the entries after the newest one shown (`since` found), or the whole window.
enum EndRead {
    After(Vec<Value>),
    Whole(Vec<Value>, bool),
}

/// The newest window, or only what is after `since` when the server takes it (`host.window-since`): a chat reopened or
/// read again after a turn then costs what is new, not its whole window (5-20 s over the owner's links from China).
async fn read_end(connection: &Connection, session_file: &str, since: Option<&str>, budget: u64) -> Result<EndRead, CallError> {
    let since = since.filter(|_| connection.has_capability("host.window-since"));
    let window = connection.call(SESSION_FILES, "readEntryWindow", since_args(connection, session_file, since, budget)).await?;
    let entries = window["entries"].as_array().cloned().unwrap_or_default();
    if since.is_some() && window["since"] == "found" {
        return Ok(EndRead::After(entries));
    }
    Ok(EndRead::Whole(entries, window["hasOlder"].as_bool().unwrap_or(false)))
}

/// The arguments of a read from the file's end, after `since` when one is given.
fn since_args(connection: &Connection, session_file: &str, since: Option<&str>, budget: u64) -> Value {
    let mut args = window_args(connection, session_file, budget);
    if let Some(since) = since {
        args["since"] = json!(since);
    }
    args
}

/// A chat's window as an open reads it first, or what came after `since`: for its copy on this computer (`current`).
pub(crate) fn end_args(connection: &Connection, session_file: &str, since: Option<&str>) -> Value {
    since_args(connection, session_file, since, first_bytes(connection))
}

/// One read of `end_args`: the server's answer as it came.
pub(crate) async fn read_after(connection: &Connection, session_file: &str, since: Option<&str>) -> Result<Value, CallError> {
    let since = since.filter(|_| connection.has_capability("host.window-since"));
    connection.call(SESSION_FILES, "readEntryWindow", end_args(connection, session_file, since)).await
}

/// Reads the newest entries into `state`: only what is after the newest file entry it shows when it can, else the
/// whole window (`budget`).
async fn read_end_into(
    connection: &Connection,
    session_file: &str,
    state: &mut ChatState,
    budget: u64,
    keep_live: bool,
) -> Result<(), CallError> {
    let since = state.newest_file_id();
    match read_end(connection, session_file, since.as_deref(), budget).await? {
        EndRead::After(entries) => {
            if since.as_deref().is_some_and(|since| state.extend_window(since, entries)) {
                return Ok(());
            }
            // What it was read after is no longer shown: the whole window.
            let (entries, has_older) = window(connection, session_file, None, None, budget).await?;
            state.set_window(entries, has_older, keep_live);
        }
        // More came since than the window holds: what is shown stays, and the caller fills the gap (`ChatState::gap`).
        EndRead::Whole(entries, has_older) if since.is_some() => state.set_window_beyond(entries, has_older, keep_live),
        EndRead::Whole(entries, has_older) => state.set_window(entries, has_older, keep_live),
    }
    Ok(())
}

/// The newest entries of a chat's file, read beside the chat while its events go on (`read_newest_since`).
pub struct NewestRead {
    leaf: Leaf,
    since: Option<String>,
    read: EndRead,
}

/// Reads the newest entries from where omp continues (a turn ended, an Edit moved it): from the file's end only what is
/// after `since`, the newest entry shown. The reader sees the turn already, by its events: what the file has of it may
/// take its time, and comes whole.
pub async fn read_newest_since(
    connection: &Connection,
    session_file: &str,
    leaf: Leaf,
    since: Option<String>,
) -> Result<NewestRead, CallError> {
    let read = if leaf == Leaf::End {
        let budget = if light(connection) { LIGHT_WINDOW_BYTES } else { WINDOW_BYTES };
        read_end(connection, session_file, since.as_deref(), budget).await?
    } else {
        let (entries, has_older) = read_newest(connection, session_file, &leaf).await?;
        EndRead::Whole(entries, has_older)
    };
    Ok(NewestRead { leaf, since, read })
}

/// Puts what was read into the chat. False: the chat has moved on meanwhile (an Edit, a window from elsewhere), and what
/// was read no longer goes on from what is shown: it has to be read again.
pub fn put_newest(state: &mut ChatState, read: NewestRead, leaf: &Leaf) -> bool {
    if read.leaf != *leaf {
        return false;
    }
    let keep_live = *leaf == Leaf::End;
    match read.read {
        EndRead::After(entries) => read.since.is_some_and(|since| state.extend_window(&since, entries)),
        // More came since than the window holds: what is shown stays, and the caller fills the gap (`ChatState::gap`).
        EndRead::Whole(entries, has_older) if keep_live && read.since.is_some() => {
            state.set_window_beyond(entries, has_older, true);
            true
        }
        EndRead::Whole(entries, has_older) => {
            state.set_window(entries, has_older, keep_live);
            true
        }
    }
}

fn window_bytes(connection: &Connection) -> u64 {
    match (connection.slow(), light(connection)) {
        (true, _) => SLOW_WINDOW_BYTES,
        (false, true) => LIGHT_WINDOW_BYTES,
        (false, false) => WINDOW_BYTES,
    }
}

/// The window an open reads first.
fn first_bytes(connection: &Connection) -> u64 {
    match (connection.slow(), light(connection)) {
        (true, _) => FIRST_SLOW_WINDOW_BYTES,
        (false, true) => FIRST_LIGHT_WINDOW_BYTES,
        (false, false) => WINDOW_BYTES,
    }
}

async fn window(
    connection: &Connection,
    session_file: &str,
    before: Option<&str>,
    leaf: Option<&str>,
    budget: u64,
) -> Result<(Vec<Value>, bool), CallError> {
    let mut args = window_args(connection, session_file, budget);
    if let Some(before) = before {
        args["before"] = json!(before);
    }
    if let Some(leaf) = leaf {
        args["leafId"] = json!(leaf);
    }
    let window = connection.call(SESSION_FILES, "readEntryWindow", args).await?;
    let entries = window["entries"].as_array().cloned().unwrap_or_default();
    Ok((entries, window["hasOlder"].as_bool().unwrap_or(false)))
}

/// The server brings a chat's entries as their closed rows show them (`host.window-light`), as the pages ask: replies and
/// the person's messages whole, of a step only its line, no thinking. What was left out is read as it is opened.
fn light(connection: &Connection) -> bool {
    connection.has_capability("host.window-light")
}

/// A window read's arguments: only what closed rows show where the server can (`light`), else outputs cut and, where it
/// can, the details only an opened card draws (`host.window-details-cut`). The rest comes when a card opens
/// (`read_entry`).
fn window_args(connection: &Connection, session_file: &str, budget: u64) -> Value {
    let mut args = json!({ "sessionFile": session_file, "byteBudget": budget, "outputBytes": OUTPUT_BYTES });
    if light(connection) {
        args["light"] = json!(true);
    } else if connection.has_capability("host.window-details-cut") {
        args["detailsCut"] = json!(true);
    }
    args
}

/// A cut entry whole, for an opened card (`ChatState::cut_parts`): by its id in the file, or by its call for a result the
/// chat's events brought while its turn still runs.
pub async fn read_entry(connection: &Connection, session_file: &str, cut: &CutResult) -> Result<Value, CallError> {
    let mut args = json!({ "sessionFile": session_file });
    match cut {
        CutResult::Entry(id) => args["entryId"] = json!(id),
        CutResult::Call(id) => args["toolCallId"] = json!(id),
    }
    let answer = connection.call(SESSION_FILES, "readEntryOutput", args).await?;
    Ok(answer["entry"].clone())
}

/// Where omp continues in a chat, as the web app's controller follows it (`#leaf`): the file's end, an entry an Edit
/// moved back to (in this window or another), or nothing at all (an Edit of the chat's first message).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Leaf {
    End,
    At(String),
    Nothing,
}

impl Leaf {
    /// From omp's `leafId` and whether it is the file's end (`get_state`, `leaf_changed`).
    pub fn of(leaf_id: &Value, at_end: bool) -> Leaf {
        match (at_end, leaf_id.as_str()) {
            (true, _) => Leaf::End,
            (false, Some(id)) => Leaf::At(id.to_owned()),
            (false, None) => Leaf::Nothing,
        }
    }
}

/// The leaf an event moves to: an Edit made anywhere (`leaf_changed`), or a new turn, written on at the file's end.
pub fn leaf_change(payload: &Value) -> Option<Leaf> {
    if payload["kind"] != "event" {
        return None;
    }
    let event = &payload["event"];
    match event["type"].as_str() {
        Some("leaf_changed") => Some(Leaf::of(&event["leafId"], event["atEnd"] == true)),
        Some("agent_start") => Some(Leaf::End),
        _ => None,
    }
}

/// The newest window from where omp continues.
pub async fn read_newest(connection: &Connection, session_file: &str, leaf: &Leaf) -> Result<(Vec<Value>, bool), CallError> {
    match leaf {
        Leaf::End => window(connection, session_file, None, None, window_bytes(connection)).await,
        Leaf::At(id) => window(connection, session_file, None, Some(id), window_bytes(connection)).await,
        Leaf::Nothing => Ok((Vec::new(), false)),
    }
}

/// Where omp continues, from its state (`get_state`); the file's end when omp does not say.
pub fn leaf_of_state(state: &Value) -> Leaf {
    match state.get("leafAtEnd").and_then(Value::as_bool) {
        Some(at_end) => Leaf::of(&state["leafId"], at_end),
        None => Leaf::End,
    }
}

/// Edits one of your messages as omp's tree does (`navigate_tree`): omp goes on from before it, and the message comes
/// back for the message box as `{text, images}`. None when omp turned it down.
pub async fn rewind(connection: &Connection, thread_id: &str, entry_id: &str) -> Result<Option<(Value, Leaf)>, CallError> {
    let result = connection
        .call(CHAT, "request", json!({ "threadId": thread_id, "method": "navigate_tree", "params": { "entryId": entry_id } }))
        .await?;
    if result["cancelled"] == true {
        return Ok(None);
    }
    let message = json!({
        "text": result["editorText"].as_str().unwrap_or_default(),
        "images": result["editorImages"].as_array().cloned().unwrap_or_default(),
    });
    Ok(Some((message, Leaf::of(&result["leafId"], false))))
}

/// That a chat's view wants the next older messages while the chat still opens. They are read from the chat's file, so they
/// need not wait for its omp, which takes seconds to start: a long chat stood with its last few messages at the top and
/// "Loading earlier messages…" for as long.
#[derive(Default)]
pub struct OlderAsked {
    asked: AtomicBool,
    told: Notify,
}

impl OlderAsked {
    pub fn ask(&self) {
        self.asked.store(true, Ordering::SeqCst);
        self.told.notify_one();
    }

    /// Whether they are still to be read; from here on the caller reads them.
    pub fn take(&self) -> bool {
        self.asked.swap(false, Ordering::SeqCst)
    }

    /// Reads them as they are asked for, one window at a time, each `shown` once it is in `state`; without end.
    pub async fn serve(&self, connection: &Connection, session_file: &str, state: &mut ChatState, shown: impl Fn(&ChatState)) {
        loop {
            self.told.notified().await;
            let before = state.oldest_id().filter(|_| state.has_older() && state.gap().is_none()).map(str::to_owned);
            let Some(before) = before else { continue };
            // One that failed is read by the caller, once the chat is open.
            let Ok((entries, has_older)) = read_window(connection, session_file, Some(&before)).await else { continue };
            state.prepend_window(entries, has_older);
            self.take();
            shown(state);
        }
    }
}

/// Opens the chat `thread_id` into `state` and follows its events; `session_file` (from the chat list) lets the
/// window be read while the open runs. `shown` is called with the window as soon as it is in `state`, while the open may
/// still be under way: its rows show then (a slow link brought a window's rows 2-30 s before the open's answer, which
/// waits on the chat's omp). It is called again with each older window the view asks for meanwhile (`older`).
pub async fn open(
    connection: &Connection,
    thread_id: &str,
    session_file: Option<&str>,
    state: &mut ChatState,
    shown: impl Fn(&ChatState),
    older: &OlderAsked,
) -> Result<Followed, CallError> {
    let opening = connection.call(CHAT, "open", json!({ "threadId": thread_id }));
    let settled = Notify::new();
    // Whether the window was read (and is in `state`): only what is after the kept copy shown already, when it can.
    let reading = async {
        let Some(file) = session_file else { return Ok(false) };
        read_end_into(connection, file, state, first_bytes(connection), false).await?;
        shown(state);
        // Until the open has its answer; what is asked for then, or still being read, the caller reads.
        tokio::select! {
            () = older.serve(connection, file, state, &shown) => {}
            () = settled.notified() => {}
        }
        Ok::<bool, CallError>(true)
    };
    // On a server that holds a chat's requests while its open is under way (`host.open-early`), the subscription and the
    // dialogs' switches go with the open (polled after it, so they leave after it): live a round trip sooner. Their
    // events wait in the channel until the window is in `state`, as when the subscription followed it.
    let early = connection.has_capability("host.open-early");
    let going = async {
        if !early {
            return None;
        }
        let events = connection.subscribe(&stream_key(thread_id), Some(0));
        Some((events, follow_with_cards(connection, thread_id).await))
    };
    let opening = async {
        let went = tokio::join!(opening, going);
        settled.notify_one();
        went
    };
    let ((opened, went), window) = tokio::join!(opening, reading);
    let opened = match opened {
        Ok(opened) => opened,
        Err(error) => {
            if early {
                connection.unsubscribe(&stream_key(thread_id));
            }
            // The file's messages still show (already in `state`), with why the chat could not open under them.
            return Err(error);
        }
    };
    let asked = thread_id;
    let thread_id = opened["threadId"].as_str().unwrap_or(asked).to_owned();
    let opened_file = opened["sessionFile"].as_str().map(str::to_owned);
    // Opened by its id alone, or moved to another file: the window is read from the file the open named.
    let read = window?;
    if let Some(file) = opened_file.as_deref().filter(|file| !read || Some(*file) != session_file) {
        let (entries, has_older) = read_first(connection, file).await?;
        state.set_window(entries, has_older, false);
    }
    // What went with the open serves when the open kept the chat's id; a chat it found moved is followed under its new id.
    let events = match went {
        Some((events, cards)) if thread_id == asked => {
            cards?;
            events.map_err(CallError::Ended)?
        }
        went => {
            if went.is_some() {
                connection.unsubscribe(&stream_key(asked));
            }
            let events = connection.subscribe(&stream_key(&thread_id), Some(0)).map_err(CallError::Ended)?;
            follow_with_cards(connection, &thread_id).await?;
            events
        }
    };
    Ok(Followed { thread_id, session_file: opened_file.or_else(|| session_file.map(str::to_owned)), events })
}

/// Starts a new chat in `folder` and follows it (nothing to read yet: its file is written with omp's first reply). The
/// caller asks for its cards (`follow_with_cards`), beside what it asks next.
pub async fn open_new(connection: &Connection, folder: &str) -> Result<Followed, CallError> {
    let opened = connection.call(CHAT, "open", json!({ "folderPath": folder, "start": "new" })).await?;
    let thread_id = opened["threadId"].as_str().unwrap_or_default().to_owned();
    let events = connection.subscribe(&stream_key(&thread_id), Some(0)).map_err(CallError::Ended)?;
    Ok(Followed { thread_id, session_file: opened["sessionFile"].as_str().map(str::to_owned), events })
}

/// A streaming reply's increments in the events (`delta`, not the whole message again with every token, which a slow
/// link cannot carry), and omp's questions and its form each as one card (`ui.ask`, `ui.form`) rather than asked one
/// field at a time; a server that predates a card refuses it, and omp asks the old way.
pub async fn follow_with_cards(connection: &Connection, thread_id: &str) -> Result<(), CallError> {
    let request = |method: &str| {
        connection.call(CHAT, "request", json!({ "threadId": thread_id, "method": method, "params": { "enabled": true } }))
    };
    let (options, _, _) = tokio::join!(
        connection.call(CHAT, "setEventOptions", json!({ "threadId": thread_id, "messageUpdates": "delta" })),
        request("set_ask_dialog"),
        request("set_form_dialog"),
    );
    options.map(|_| ())
}

/// How a message goes: a new turn, or while omp works, steering the reply or queued behind it as a follow-up.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Delivery {
    Prompt,
    Steer,
    FollowUp,
}

impl Delivery {
    /// The queue of omp's it goes into; None for one that begins a reply.
    pub fn queue(self) -> Option<&'static str> {
        match self {
            Delivery::Prompt => None,
            Delivery::Steer => Some("steering"),
            Delivery::FollowUp => Some("followUp"),
        }
    }
}

/// How often a message is sent at most after its answer was lost with the link, and for how long after the press
/// (`host.send-once`, the web app's `sendOnce`).
/// Three minutes were not enough: a link from China stalled for four and a half, the box said "Not sent" of a post the
/// server had, and the person posted it again (Dec 22). The server knows the last few hundred ids.
pub const SEND_TRIES: u32 = 100;
pub const SEND_WITHIN: std::time::Duration = std::time::Duration::from_secs(30 * 60);
/// A send not taken by the server within this long is told as lost in the server's alarm (the web's `SEND_LOST_MS`).
pub const SEND_LOST: std::time::Duration = std::time::Duration::from_secs(120);

/// A new message id: the same for each time one message is sent.
pub fn new_send_id() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|since| since.as_nanos())
        .unwrap_or_default();
    format!("send-{nanos:x}-{:x}", std::process::id())
}

/// Sends a message with its pictures (omp's image blocks) as `delivery` says (the web app's Send and Ctrl+Enter). With
/// `send_id` (a server that takes sends once), a repeat of it after a lost answer reaches omp once. One sent to a chat
/// taken for idle whose omp works (a turn begun while the link was down) joins that turn, as the web's does.
pub async fn send(
    connection: &Connection,
    thread_id: &str,
    text: &str,
    images: &[Value],
    delivery: Delivery,
    send_id: Option<&str>,
) -> Result<Value, CallError> {
    let mut params = json!({ "text": text });
    if !images.is_empty() {
        params["images"] = json!(images);
    }
    match delivery {
        Delivery::Prompt => {}
        Delivery::Steer => params["streamingBehavior"] = json!("steer"),
        Delivery::FollowUp => params["streamingBehavior"] = json!("followUp"),
    }
    let mut args = json!({ "threadId": thread_id, "method": "prompt", "params": params });
    if let Some(send_id) = send_id {
        args["sendId"] = json!(send_id);
    }
    match connection.call(CHAT, "request", args.clone()).await {
        Err(CallError::App(error)) if error.code == "agent_busy" && args["params"]["streamingBehavior"].is_null() => {
            args["params"]["streamingBehavior"] = json!("steer");
            // The server remembers its refusal of the first by its id.
            if let Some(send_id) = send_id {
                args["sendId"] = json!(format!("{send_id}-joins"));
            }
            connection.call(CHAT, "request", args).await
        }
        answer => answer,
    }
}

/// Takes a queued message (`queue`: "steering" or "followUp") back out of omp's queue: the message (`{text, images?}`,
/// as `stop` gives them back), or None when omp had already delivered it.
pub async fn take_queued(
    connection: &Connection,
    thread_id: &str,
    message: &str,
    queue: &str,
) -> Result<Option<Value>, CallError> {
    let taken = connection
        .call(
            CHAT,
            "request",
            json!({ "threadId": thread_id, "method": "remove_queued_message", "params": { "message": message, "queue": queue } }),
        )
        .await?;
    if taken["removed"] != true {
        return Ok(None);
    }
    let mut back = json!({ "text": taken["text"].as_str().unwrap_or_default() });
    if taken["images"].is_array() {
        back["images"] = taken["images"].clone();
    }
    Ok(Some(back))
}

/// omp's queue from a `queue_update` event, as the box shows it: `{steering, followUp}`, and `images` when any has some
/// (each queue's messages' pictures, in their order), the steering messages already sent into the reply left out (as the
/// web's `takeBackable`). None for any other event.
pub fn queue_of(payload: &Value) -> Option<Value> {
    let event = &payload["event"];
    (payload["kind"] == "event" && event["type"] == "queue_update").then(|| takeable(event))
}

/// omp's queue as its `get_state` told it (`queue_of`), for a chat opened, or whose link came back, with messages waiting
/// or none any more: the box went on showing four that had long been answered (Dec 22).
pub fn queue_of_state(state: &Value) -> Option<Value> {
    state.get("queuedMessages").filter(|queue| queue.is_object()).map(takeable)
}

fn takeable(queue: &Value) -> Value {
    let texts = |key: &str| -> Vec<Value> { queue[key].as_array().cloned().unwrap_or_default() };
    let live = queue["liveSteered"].as_u64().unwrap_or(0) as usize;
    let steering: Vec<Value> = texts("steering").into_iter().skip(live).collect();
    let mut shown = json!({ "steering": steering, "followUp": texts("followUp") });
    if queue["images"].is_object() {
        let images = |key: &str| queue["images"][key].as_array().cloned().unwrap_or_default();
        let steering: Vec<Value> = images("steering").into_iter().skip(live).collect();
        shown["images"] = json!({ "steering": steering, "followUp": images("followUp") });
    }
    shown
}

/// Lets the chat's view go, as a window that goes elsewhere does.
pub async fn close(connection: &Connection, thread_id: &str) {
    connection.unsubscribe(&stream_key(thread_id));
    let _ = connection.call(CHAT, "close", json!({ "threadId": thread_id })).await;
}

/// The dialogs the server still holds open (`[{seq, request}]`), read once the events are followed.
pub async fn open_requests(connection: &Connection, thread_id: &str) -> Result<Vec<Value>, CallError> {
    let listed = connection.call(CHAT, "openRequests", json!({ "threadId": thread_id })).await?;
    Ok(listed.as_array().cloned().unwrap_or_default())
}

/// Answers a dialog omp waits on.
pub async fn answer(connection: &Connection, thread_id: &str, id: &str, answer: Value) -> Result<(), CallError> {
    connection.call(CHAT, "answer", json!({ "threadId": thread_id, "id": id, "answer": answer })).await?;
    Ok(())
}

/// Stops the reply as omp's Escape does: every message still queued comes back, in order (`[{text, images?}]`).
/// With `send_id`, one asked again after its answer was lost gives the first one's answer (`host.send-once`).
pub async fn stop(connection: &Connection, thread_id: &str, send_id: Option<&str>) -> Result<Value, CallError> {
    let mut asked = json!({ "threadId": thread_id, "method": "abort_and_restore_queue", "params": {} });
    if let Some(id) = send_id {
        asked["sendId"] = json!(id);
    }
    let restored = connection.call(CHAT, "request", asked).await?;
    let mut messages = restored["steering"].as_array().cloned().unwrap_or_default();
    messages.extend(restored["followUp"].as_array().cloned().unwrap_or_default());
    Ok(Value::Array(messages))
}

/// A message of the person's came by the chat's events: typed, or a skill's prompt omp sends in their name.
pub fn is_the_persons(payload: &Value) -> bool {
    let event = &payload["event"];
    payload["kind"] == "event"
        && event["type"] == "message_end"
        && (event["message"]["role"] == "user" || (event["message"]["role"] == "custom" && event["message"]["attribution"] == "user"))
}

/// Whether an event ends a turn: then messages shown from events are read back from the file, with omp's ids.
pub fn ends_turn(payload: &Value) -> bool {
    payload["kind"] == "event" && payload["event"]["type"] == "agent_end"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn omp_continues_from_the_end_an_edited_place_or_nothing() {
        assert_eq!(Leaf::of(&json!("e9"), true), Leaf::End);
        assert_eq!(Leaf::of(&json!("e4"), false), Leaf::At("e4".into()));
        assert_eq!(Leaf::of(&Value::Null, false), Leaf::Nothing);
        let changed = |leaf: Value, at_end: bool| {
            json!({ "kind": "event", "event": { "type": "leaf_changed", "leafId": leaf, "atEnd": at_end } })
        };
        assert_eq!(leaf_change(&changed(json!("e4"), false)), Some(Leaf::At("e4".into())));
        assert_eq!(leaf_change(&changed(json!("e9"), true)), Some(Leaf::End));
        assert_eq!(leaf_change(&json!({ "kind": "event", "event": { "type": "agent_start" } })), Some(Leaf::End));
        assert_eq!(leaf_change(&json!({ "kind": "event", "event": { "type": "agent_end" } })), None);
        assert_eq!(leaf_change(&json!({ "kind": "process", "status": "running" })), None);
    }

    #[test]
    fn the_state_names_where_omp_continues() {
        assert_eq!(leaf_of_state(&json!({ "leafId": "e4", "leafAtEnd": false })), Leaf::At("e4".into()));
        assert_eq!(leaf_of_state(&json!({ "leafId": "e9", "leafAtEnd": true })), Leaf::End);
        // A host of before it says nothing of its leaf.
        assert_eq!(leaf_of_state(&json!({ "model": null })), Leaf::End);
    }

    #[test]
    fn the_queue_leaves_out_steering_already_in_the_reply() {
        let update = json!({ "kind": "event", "event": {
            "type": "queue_update", "steering": ["a", "b"], "followUp": ["c"], "liveSteered": 1
        } });
        assert_eq!(queue_of(&update), Some(json!({ "steering": ["b"], "followUp": ["c"] })));
        assert_eq!(queue_of(&json!({ "kind": "event", "event": { "type": "agent_end" } })), None);
        // Their pictures stay each with its message.
        let pictured = json!({ "kind": "event", "event": {
            "type": "queue_update", "steering": ["a", "b"], "followUp": ["c"], "liveSteered": 1,
            "images": { "steering": [["of a"], ["of b"]], "followUp": [[]] }
        } });
        assert_eq!(queue_of(&pictured).unwrap()["images"], json!({ "steering": [["of b"]], "followUp": [[]] }));
        // The same as a chat's state tells it, for one opened with messages waiting, or with none any more.
        let state = |queue: Value| json!({ "isStreaming": true, "queuedMessages": queue });
        assert_eq!(
            queue_of_state(&state(json!({ "steering": ["a", "b"], "followUp": ["c"], "liveSteered": 1 }))),
            Some(json!({ "steering": ["b"], "followUp": ["c"] })),
        );
        assert_eq!(
            queue_of_state(&state(json!({ "steering": [], "followUp": [], "liveSteered": 0 }))),
            Some(json!({ "steering": [], "followUp": [] })),
        );
        assert_eq!(queue_of_state(&Value::Null), None);
    }
}
