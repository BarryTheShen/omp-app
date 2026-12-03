//! Opening a chat and following it, as the web app's controller does (`apps/ui/src/chat/controller.ts`, `#open`): the
//! chat's view is taken (`A0.chatSession.open`, which starts or joins its omp) while the newest window of its file is
//! read (`A1.sessionFileStore.readEntryWindow`); then its events are followed from the start of the server's replay,
//! with whole messages asked for (`setEventOptions`, `full`), and each one goes into its `ChatState`. A turn that ended
//! after the window was read came in the replay without omp's entry ids: the window is read once more for it.

use crate::chat::ChatState;
use crate::client::{CallError, Connection};
use crate::protocol::Event;
use serde_json::{json, Value};
use tokio::sync::mpsc;

/// The newest window's budget: about the screens a desktop shows before the reader scrolls up.
const WINDOW_BYTES: u64 = 1024 * 1024;
/// A closed tool card shows none of its output; an opened one reads its whole entry.
const OUTPUT_BYTES: u64 = 16 * 1024;
const SESSION_FILES: &str = "A1.sessionFileStore";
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
    let mut args = json!({ "sessionFile": session_file, "byteBudget": WINDOW_BYTES, "outputBytes": OUTPUT_BYTES });
    if let Some(before) = before {
        args["before"] = json!(before);
    }
    let window = connection.call(SESSION_FILES, "readEntryWindow", args).await?;
    let entries = window["entries"].as_array().cloned().unwrap_or_default();
    Ok((entries, window["hasOlder"].as_bool().unwrap_or(false)))
}

/// Opens the chat `thread_id` into `state` and follows its events; `session_file` (from the chat list) lets the
/// window be read while the open runs.
pub async fn open(
    connection: &Connection,
    thread_id: &str,
    session_file: Option<&str>,
    state: &mut ChatState,
) -> Result<Followed, CallError> {
    let opening = connection.call(CHAT, "open", json!({ "threadId": thread_id }));
    let reading = async {
        match session_file {
            Some(file) => read_window(connection, file, None).await.map(Some),
            None => Ok(None),
        }
    };
    let (opened, window) = tokio::join!(opening, reading);
    let opened = match opened {
        Ok(opened) => opened,
        Err(error) => {
            // The file's messages still show, with why the chat could not open under them.
            if let Ok(Some((entries, has_older))) = window {
                state.set_window(entries, has_older, false);
            }
            return Err(error);
        }
    };
    let thread_id = opened["threadId"].as_str().unwrap_or(thread_id).to_owned();
    let opened_file = opened["sessionFile"].as_str().map(str::to_owned);
    // Opened by its id alone, or moved to another file: the window is read from the file the open named.
    let window = match (window?, opened_file.as_deref()) {
        (Some(window), Some(file)) if Some(file) == session_file => Some(window),
        (_, Some(file)) => Some(read_window(connection, file, None).await?),
        (window, None) => window,
    };
    if let Some((entries, has_older)) = window {
        state.set_window(entries, has_older, false);
    }
    let events = connection.subscribe(&stream_key(&thread_id), Some(0)).map_err(CallError::Ended)?;
    follow_with_cards(connection, &thread_id).await?;
    Ok(Followed { thread_id, session_file: opened_file.or_else(|| session_file.map(str::to_owned)), events })
}

/// Starts a new chat in `folder` and follows it (nothing to read yet: its file is written with omp's first reply).
pub async fn open_new(connection: &Connection, folder: &str) -> Result<Followed, CallError> {
    let opened = connection.call(CHAT, "open", json!({ "folderPath": folder, "start": "new" })).await?;
    let thread_id = opened["threadId"].as_str().unwrap_or_default().to_owned();
    let events = connection.subscribe(&stream_key(&thread_id), Some(0)).map_err(CallError::Ended)?;
    follow_with_cards(connection, &thread_id).await?;
    Ok(Followed { thread_id, session_file: opened["sessionFile"].as_str().map(str::to_owned), events })
}

/// Whole messages in the events, and omp's questions and its form each as one card (`ui.ask`, `ui.form`) rather than
/// asked one field at a time; a server that predates a card refuses it, and omp asks the old way.
async fn follow_with_cards(connection: &Connection, thread_id: &str) -> Result<(), CallError> {
    let request = |method: &str| {
        connection.call(CHAT, "request", json!({ "threadId": thread_id, "method": method, "params": { "enabled": true } }))
    };
    let (options, _, _) = tokio::join!(
        connection.call(CHAT, "setEventOptions", json!({ "threadId": thread_id, "messageUpdates": "full" })),
        request("set_ask_dialog"),
        request("set_form_dialog"),
    );
    options.map(|_| ())
}

/// Sends a message: it starts a turn, or, while omp works, steers the reply running (as the web app's Send does).
pub async fn send(connection: &Connection, thread_id: &str, text: &str, working: bool) -> Result<Value, CallError> {
    let mut params = json!({ "text": text });
    if working {
        params["streamingBehavior"] = json!("steer");
    }
    connection.call(CHAT, "request", json!({ "threadId": thread_id, "method": "prompt", "params": params })).await
}

/// Lets the chat's view go, as a closed pane does.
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
pub async fn stop(connection: &Connection, thread_id: &str) -> Result<Vec<Value>, CallError> {
    let restored = connection
        .call(CHAT, "request", json!({ "threadId": thread_id, "method": "abort_and_restore_queue", "params": {} }))
        .await?;
    let mut messages = restored["steering"].as_array().cloned().unwrap_or_default();
    messages.extend(restored["followUp"].as_array().cloned().unwrap_or_default());
    Ok(messages)
}

/// Whether an event ends a turn: then messages shown from events are read back from the file, with omp's ids.
pub fn ends_turn(payload: &Value) -> bool {
    payload["kind"] == "event" && payload["event"]["type"] == "agent_end"
}
