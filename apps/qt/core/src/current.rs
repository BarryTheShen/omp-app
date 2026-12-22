//! Keeps the chats kept on this computer (`kept::keep_chat`) current while others are on screen, as the iPhone app does
//! (`chatRefresh.ts`): the list's running, pinned and newest chats that changed since they were kept, and every few
//! seconds those whose files grew, in one read for all of them. A chat opened then shows what was read here at once.
//! Before, a chat's first open waited for its whole window (2 to 9 s over a bad link, Dec 22), and a running one showed
//! where it was when it was last on screen.

use std::collections::HashSet;
use std::path::Path;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::client::{CallError, Connection};
use crate::follow::{self, SESSION_FILES};
use crate::kept::{self, KeptEnd};

/// How many of the list's chats are kept current.
pub const LISTED: usize = 8;
/// The most chats one read brings up to date (`SessionEntryWindowsArgs`).
const AT_ONCE: usize = 24;
/// A whole window is read once the link has brought nothing for this long, or after `LATEST`: what the person asked for
/// goes first.
const QUIET: Duration = Duration::from_millis(1_500);
const LATEST: Duration = Duration::from_secs(30);

/// A chat to keep current: its id, its file, and what the list said of the file (when it was written, its size). A copy
/// read at the same is current; none when the list did not say.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chat {
    pub id: String,
    pub file: String,
    pub version: Option<String>,
}

/// Whether a chat is on screen: it reads its own file, and keeps it.
pub type OnScreen<'a> = &'a (dyn Fn(&str) -> bool + Send + Sync);

/// Brings the list's `chats` up to date: what came after their copies together in one read, then the last windows of
/// those with no copy here, one after the other.
pub async fn refresh_listed(connection: &Connection, dir: &Path, chats: &[Chat], on_screen: OnScreen<'_>) -> Result<(), CallError> {
    let stale: Vec<(Chat, Option<String>)> = chats
        .iter()
        .zip(ends(dir, chats).await)
        .filter(|(chat, end)| {
            let current = end.as_ref().is_some_and(|end| chat.version.is_none() || end.version == chat.version);
            !current && !on_screen(&chat.id)
        })
        .map(|(chat, end)| (chat.clone(), end.map(|end| end.newest)))
        .collect();
    let copied: Vec<(Chat, String)> =
        stale.iter().filter_map(|(chat, newest)| Some((chat.clone(), newest.clone()?))).take(AT_ONCE).collect();
    let mut read = HashSet::new();
    if together(connection) {
        read.extend(read_together(connection, dir, &copied, on_screen).await?);
    }
    for (chat, newest) in stale {
        if read.contains(&chat.id) || on_screen(&chat.id) {
            continue;
        }
        quiet(connection).await;
        match follow::read_after(connection, &chat.file, newest.as_deref()).await {
            Ok(window) if !on_screen(&chat.id) => keep(dir, &chat, newest, &window).await,
            Ok(_) => {}
            // Its file is gone, or cannot be read: the others go on.
            Err(CallError::App(_)) => {}
            Err(ended) => return Err(ended),
        }
    }
    Ok(())
}

/// Brings what came after the copies of `grown`, chats whose files grew: one read for all of them. A chat with no copy
/// here, and one on screen, is left out. Returns those to ask for again: the answer was full before them, or the link
/// ended. Nothing on a server that reads one at a time.
pub async fn refresh_grown(connection: &Connection, dir: &Path, grown: Vec<Chat>, on_screen: OnScreen<'_>) -> Vec<Chat> {
    if !together(connection) {
        return Vec::new();
    }
    let ends = ends(dir, &grown).await;
    let mut copied: Vec<(Chat, String)> = grown
        .into_iter()
        .zip(ends)
        .filter(|(chat, _)| !on_screen(&chat.id))
        .filter_map(|(chat, end)| Some((chat, end?.newest)))
        .collect();
    let mut later = copied.split_off(AT_ONCE.min(copied.len()));
    match read_together(connection, dir, &copied, on_screen).await {
        // An answer that brought none was not full: their files cannot be read.
        Ok(read) if read.is_empty() => {}
        Ok(read) => later.extend(copied.into_iter().filter(|(chat, _)| !read.contains(&chat.id))),
        Err(CallError::App(_)) => {}
        Err(_) => later.extend(copied),
    }
    later.into_iter().map(|(chat, _)| chat).collect()
}

/// The server reads several chats' windows in one call, each from the newest entry a copy holds.
fn together(connection: &Connection) -> bool {
    connection.has_capability("host.windows-batch") && connection.has_capability("host.window-since")
}

/// What came after `chats`' copies (each with its newest entry), in one read, into those copies. Returns the ids of the
/// chats the answer held.
async fn read_together(
    connection: &Connection,
    dir: &Path,
    chats: &[(Chat, String)],
    on_screen: OnScreen<'_>,
) -> Result<Vec<String>, CallError> {
    if chats.is_empty() {
        return Ok(Vec::new());
    }
    let windows: Vec<Value> =
        chats.iter().map(|(chat, newest)| follow::end_args(connection, &chat.file, Some(newest))).collect();
    let answer = connection.call(SESSION_FILES, "readEntryWindows", json!({ "windows": windows })).await?;
    let mut read = Vec::new();
    for ((chat, newest), window) in chats.iter().zip(answer["windows"].as_array().into_iter().flatten()) {
        if window.is_null() {
            continue;
        }
        if !on_screen(&chat.id) {
            keep(dir, chat, Some(newest.clone()), window).await;
        }
        read.push(chat.id.clone());
    }
    Ok(read)
}

/// Keeps a window read of a chat: joined to its copy when it goes on from there (`after`), else in its place.
async fn keep(dir: &Path, chat: &Chat, after: Option<String>, window: &Value) {
    let entries = window["entries"].as_array().cloned().unwrap_or_default();
    let has_older = window["hasOlder"] == true;
    let after = after.filter(|_| window["since"] == "found");
    let (dir, chat) = (dir.to_owned(), chat.clone());
    let _ = tokio::task::spawn_blocking(move || match after {
        Some(after) => kept::extend_chat(&dir, &chat.id, &after, entries, chat.version.as_deref()),
        None if entries.is_empty() => {}
        None => kept::keep_chat(&dir, &chat.id, &entries, has_older, chat.version.as_deref()),
    })
    .await;
}

/// Where each chat's copy ends; none without one.
async fn ends(dir: &Path, chats: &[Chat]) -> Vec<Option<KeptEnd>> {
    let (dir, ids) = (dir.to_owned(), chats.iter().map(|chat| chat.id.clone()).collect::<Vec<_>>());
    let count = ids.len();
    tokio::task::spawn_blocking(move || ids.iter().map(|id| kept::kept_end(&dir, id)).collect())
        .await
        .unwrap_or_else(|_| vec![None; count])
}

async fn quiet(connection: &Connection) {
    let asked = Instant::now();
    while connection.quiet() < QUIET && asked.elapsed() < LATEST {
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}
