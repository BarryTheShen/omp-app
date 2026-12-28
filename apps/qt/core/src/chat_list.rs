//! The chat list as the web app's sidebar draws it (`apps/ui/src/sidebar/Sidebar.tsx`, `useChatList.ts`): the launch
//! folder's chats in sections (Pinned, Chats), each row with its mark (waiting, paused, running, continuing) and what its
//! menu offers, kept current from the server's lists and events. In each, those that wait for you come first, then those
//! that run, then the rest. A chat waits when the server says so (`A0.runningChats`), open here or not.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};

use crate::current::Chat;
use crate::pressed::Pressed;

/// A chat with its file in the folder, as `A1.sessionFileStore.listSessions` gives it.
#[derive(Debug, Clone, PartialEq)]
struct Saved {
    id: String,
    title: String,
    session_file: String,
    cwd: String,
    /// When its file was written and its size, as the list said: another one, and its copy here is behind (`current`).
    version: String,
}

impl Saved {
    /// When its file was written, as the server's order goes.
    fn written(&self) -> &str {
        self.version.split('|').next().unwrap_or_default()
    }
}

/// A chat whose process runs on the server now, from any folder (`A0.runningChats.list`).
#[derive(Debug, Clone, PartialEq)]
struct Running {
    id: String,
    folder: String,
    title: Option<String>,
    session_file: Option<String>,
    state: String,
}

#[derive(Debug, Default)]
pub struct ChatList {
    folder: String,
    /// The list's first page, in the server's order (latest write first).
    saved: Vec<Saved>,
    /// The folder's pinned chats older than that page (`withPinned`): two of twelve showed in Pinned without them. Only
    /// the page's are kept current here (`to_keep`).
    pinned_older: Vec<Saved>,
    /// Chats whose first reply runs and that have no file yet: their ids, in the order they came.
    starting: Vec<String>,
    /// The first messages of chats whose file omp has not written yet, from the server (`firstPrompts`): their rows' names
    /// until then.
    first_prompts: HashMap<String, String>,
    running: HashSet<String>,
    paused: HashSet<String>,
    /// The chats the app continues after their usage limit, each with when (epoch ms).
    continuing: HashMap<String, i64>,
    /// Each chat's usage pause, `{percent, hold}` (#2781 part 3): its own mark, or a rule's hold without one.
    usage: HashMap<String, Value>,
    pins: HashSet<String>,
    pin_revision: Option<String>,
    /// The pins on their way to the server.
    presses: Arc<Mutex<Pressed<bool>>>,
    /// The chats being deleted: they have no row.
    leaving: Arc<Mutex<Pressed<()>>>,
    on_server: Vec<Running>,
    /// Where `listSessions`' first page ended: a search reads the older chats from there.
    first_cursor: Option<String>,
    /// While a search is on: the chats past the first page it read, shown in Chats when their title matches (the list
    /// shows the first page only, and a search for an older chat's title found nothing; live test, round 6).
    older: Vec<Saved>,
    searching: bool,
    /// `listSessions` has answered for this folder: before that the list holds none of its chats, and is not shown.
    read: bool,
}

/// A chat's title as the list shows it: the name omp saved, else its first message, else "New chat".
pub fn title_of(session: &Value) -> String {
    ["displayTitle", "title", "firstPrompt"]
        .iter()
        .find_map(|key| session[*key].as_str().filter(|text| !text.trim().is_empty()))
        .unwrap_or("New chat")
        .to_owned()
}

fn ids_of(listed: &Value, key: &str) -> HashSet<String> {
    listed[key]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|chat| chat["id"].as_str().map(str::to_owned))
        .collect()
}

/// The last part of a folder's path, as the web names a chat's place.
fn folder_name(folder: &str) -> String {
    folder.trim_end_matches('/').rsplit('/').next().filter(|name| !name.is_empty()).unwrap_or(folder).to_owned()
}

impl ChatList {
    pub fn new(folder: &str) -> Self {
        ChatList { folder: folder.to_owned(), ..ChatList::default() }
    }

    pub fn folder(&self) -> &str {
        &self.folder
    }

    /// Every chat of the folder the list knows: the page's, the pinned ones older than it, and those a search read.
    fn known(&self) -> impl Iterator<Item = &Saved> {
        self.saved.iter().chain(&self.pinned_older).chain(&self.older)
    }

    fn find(&self, id: &str) -> Option<&Saved> {
        self.known().find(|chat| chat.id == id)
    }

    /// An open chat keeps its own folder even when the sidebar starts listing another one.
    pub fn chat_folder(&self, id: &str) -> Option<&str> {
        self.find(id).map(|chat| chat.cwd.as_str())
            .or_else(|| self.on_server.iter().find(|chat| chat.id == id).map(|chat| chat.folder.as_str()))
    }

    /// Every listed chat's folder, by its id.
    pub fn folders(&self) -> impl Iterator<Item = (&str, &str)> {
        let known = self.known().map(|chat| (chat.id.as_str(), chat.cwd.as_str()));
        known.chain(self.on_server.iter().map(|chat| (chat.id.as_str(), chat.folder.as_str())))
    }

    pub fn is_read(&self) -> bool {
        self.read
    }

    /// The file a listed chat is saved in, so its newest window can be read while it opens.
    pub fn chat_file(&self, id: &str) -> Option<&str> {
        self.find(id).map(|chat| chat.session_file.as_str())
            .or_else(|| self.on_server.iter().find(|chat| chat.id == id).and_then(|chat| chat.session_file.as_deref()))
    }

    /// A chat of a `listSessions` page as the list keeps it.
    fn saved_of(&self, session: &Value) -> Option<Saved> {
        Some(Saved {
            id: session["id"].as_str()?.to_owned(),
            title: title_of(session),
            session_file: session["sessionFile"].as_str()?.to_owned(),
            cwd: session["cwd"].as_str().unwrap_or(&self.folder).to_owned(),
            version: format!("{}|{}", session["updatedAt"].as_str().unwrap_or_default(), session["sizeBytes"]),
        })
    }

    /// The chats to keep current here while others are on screen (`current`), `limit` in all: those a turn runs in, in
    /// any folder, then the pinned, then the newest. A pinned chat older than the page is read as it is opened: twelve
    /// pinned ones would leave no room for the newest.
    pub fn to_keep(&self, limit: usize) -> Vec<Chat> {
        let elsewhere = self
            .on_server
            .iter()
            .filter(|chat| chat.state == "working" && !self.saved.iter().any(|saved| saved.id == chat.id))
            .filter_map(|chat| Some(Chat { id: chat.id.clone(), file: chat.session_file.clone()?, version: None }));
        let here = self.saved.iter().map(|chat| Chat {
            id: chat.id.clone(),
            file: chat.session_file.clone(),
            version: Some(chat.version.clone()),
        });
        let mut chats: Vec<Chat> = here.chain(elsewhere).collect();
        chats.sort_by_key(|chat| {
            if chat.version.is_none() || self.running.contains(&chat.id) {
                0
            } else if self.is_pinned(&chat.id) {
                1
            } else {
                2
            }
        });
        chats.truncate(limit);
        chats
    }

    /// `listSessions`' answer: the saved chats, the ones starting, and which run a turn.
    pub fn read_sessions(&mut self, listed: &Value) {
        self.read = true;
        let page = self.chats_of(listed, "sessions");
        let before = std::mem::replace(&mut self.saved, page);
        self.pinned_older = self.chats_of(listed, "pinned");
        self.first_cursor = listed["nextCursor"].as_str().map(str::to_owned);
        self.keep_pushed_over(before);
        let starting = ids_of(listed, "running");
        self.starting = listed["running"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|chat| chat["id"].as_str().map(str::to_owned))
            .collect();
        self.running = ["sessions", "pinned"]
            .iter()
            .flat_map(|part| listed[*part].as_array().into_iter().flatten())
            .filter(|session| session["turn"] == "running")
            .filter_map(|session| session["id"].as_str().map(str::to_owned))
            .chain(starting)
            .collect();
    }

    fn chats_of(&self, listed: &Value, part: &str) -> Vec<Saved> {
        listed[part].as_array().into_iter().flatten().filter_map(|session| self.saved_of(session)).collect()
    }

    /// The chats of the page before that newer ones pushed over its end, while a search is on: the pages the search read
    /// begin where that page ended and do not hold them, so the search did not find them (7 times in a night of the
    /// robot). One that is gone from the middle of the page was deleted.
    fn keep_pushed_over(&mut self, before: Vec<Saved>) {
        let Some(end) = self.saved.last().filter(|_| self.searching && self.first_cursor.is_some()) else { return };
        let over = before.into_iter().filter(|chat| chat.written() < end.written() && !self.older.iter().any(|older| older.id == chat.id));
        self.older = over.chain(self.older.iter().cloned()).collect();
    }

    /// A chat was given a name here: its row has it at once. (The page is read again; what a search read is not.)
    pub fn renamed(&mut self, id: &str, title: &str) {
        for chat in self.saved.iter_mut().chain(&mut self.pinned_older).chain(&mut self.older).filter(|chat| chat.id == id) {
            title.clone_into(&mut chat.title);
        }
    }

    /// A chat's file is gone: so is its row.
    pub fn removed(&mut self, id: &str) {
        for chats in [&mut self.saved, &mut self.pinned_older, &mut self.older] {
            chats.retain(|chat| chat.id != id);
        }
    }

    /// `kept`, this folder's list as this computer keeps it (`folder`, `sections`), with the rows there are now. None when
    /// it is another folder's, or the chats are not read yet.
    pub fn kept_now(&self, mut kept: Value) -> Option<Value> {
        if !self.is_read() || kept["folder"] != self.folder() {
            return None;
        }
        kept["sections"] = json!(self.sections().to_string());
        Some(kept)
    }

    /// Where the first page ended, for a search's read of the older chats; None when the first page holds them all.
    pub fn first_cursor(&self) -> Option<String> {
        self.first_cursor.clone()
    }

    /// A search starts (the older chats it reads join Chats) or ends (they are let go).
    pub fn set_searching(&mut self, on: bool) {
        self.searching = on;
        self.older.clear();
    }

    pub fn is_searching(&self) -> bool {
        self.searching
    }

    /// A page of older chats a search read (`listSessions` from a cursor).
    pub fn add_older(&mut self, listed: &Value) {
        if !self.searching {
            return;
        }
        for saved in self.chats_of(listed, "sessions") {
            if !self.older.iter().any(|older| older.id == saved.id) {
                self.older.push(saved);
            }
        }
    }

    /// `listPaused`' answer.
    pub fn read_paused(&mut self, listed: &Value) {
        self.paused = ids_of(listed, "chats");
    }

    /// `listContinuing`' answer.
    pub fn read_continuing(&mut self, listed: &Value) {
        self.continuing = listed["chats"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|chat| Some((chat["id"].as_str()?.to_owned(), chat["continuesAt"].as_i64()?)))
            .collect();
    }

    /// `listUsagePauses`' answer (the chats marked to pause, each with its hold while held), then `usageQueue`'s
    /// (`queued`: the held chats, among them those a usage rule holds without a mark: #2836).
    pub fn read_usage(&mut self, marked: &Value, queued: &Value) {
        self.usage.clear();
        for chat in marked["chats"].as_array().into_iter().flatten() {
            if let Some(id) = chat["id"].as_str() {
                self.usage.insert(id.to_owned(), json!({ "percent": chat["percent"], "hold": chat["hold"] }));
            }
        }
        for chat in queued["chats"].as_array().into_iter().flatten() {
            if let Some(id) = chat["id"].as_str().filter(|id| !self.usage.contains_key(*id)) {
                self.usage.insert(id.to_owned(), json!({ "percent": null, "hold": chat["hold"] }));
            }
        }
    }

    /// `usagePauseChanged`: marked, held or released; neither a mark nor a hold, and the chat has no usage pause.
    pub fn usage_changed(&mut self, id: &str, percent: &Value, hold: &Value) {
        if percent.is_null() && hold.is_null() {
            self.usage.remove(id);
        } else {
            self.usage.insert(id.to_owned(), json!({ "percent": percent, "hold": hold }));
        }
    }

    /// When the app continues this chat after its usage limit (epoch ms).
    pub fn continues_at(&self, id: &str) -> Option<i64> {
        self.continuing.get(id).copied()
    }

    /// This chat's usage pause, `{percent, hold}`.
    pub fn usage_pause(&self, id: &str) -> Option<&Value> {
        self.usage.get(id)
    }

    /// `A1.sessionPinStore.list`'s answer.
    pub fn read_pins(&mut self, listed: &Value) {
        self.pins = listed["pins"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|pin| pin["sessionId"].as_str().map(str::to_owned))
            .collect();
        self.pin_revision = listed["revision"].as_str().map(str::to_owned);
    }

    /// The revision a pin change names (`expectedRevision`), so one made elsewhere meanwhile is refused.
    pub fn pin_revision(&self) -> Option<&str> {
        self.pin_revision.as_deref()
    }

    /// Pinned, with what was pressed since (`presses`).
    pub fn is_pinned(&self, id: &str) -> bool {
        let pressed = self.presses.lock().unwrap().now().iter().rev().find(|press| press.on == id).map(|press| press.makes);
        pressed.unwrap_or_else(|| self.pins.contains(id))
    }

    pub fn presses(&self) -> Arc<Mutex<Pressed<bool>>> {
        Arc::clone(&self.presses)
    }

    pub fn leaving(&self) -> Arc<Mutex<Pressed<()>>> {
        Arc::clone(&self.leaving)
    }

    /// The chat is being deleted.
    pub fn is_leaving(&self, id: &str) -> bool {
        self.leaving.lock().unwrap().now().iter().any(|press| press.on == id)
    }

    /// `sessionPinStore.set`'s answer for `id`.
    pub fn pinned(&mut self, id: &str, result: &Value) {
        if result["pinned"] == true {
            self.pins.insert(id.to_owned());
        } else {
            self.pins.remove(id);
        }
        self.pin_revision = result["revision"].as_str().map(str::to_owned);
    }

    /// `A0.runningChats.list`'s answer.
    pub fn read_running(&mut self, listed: &Value) {
        self.on_server = listed["chats"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|chat| {
                Some(Running {
                    id: chat["threadId"].as_str()?.to_owned(),
                    folder: chat["folder"].as_str()?.to_owned(),
                    title: chat["title"].as_str().map(str::to_owned),
                    session_file: chat["sessionFile"].as_str().map(str::to_owned),
                    state: chat["state"].as_str().unwrap_or("idle").to_owned(),
                })
            })
            .collect();
    }

    /// `sessionFileStore`'s `runningChanged` for this folder. A chat whose first reply starts gets its row at once
    /// (a chat kept ready, `provisional-…`, has no id of its own yet). The caller reads the list again soon after.
    pub fn running_changed(&mut self, id: &str, busy: bool) {
        if busy {
            self.running.insert(id.to_owned());
            let listed = self.saved.iter().any(|saved| saved.id == id);
            if !listed && !id.starts_with("provisional-") && !self.starting.iter().any(|each| each == id) {
                self.starting.push(id.to_owned());
            }
        } else {
            self.running.remove(id);
        }
    }

    /// The chats starting whose first message is not known here: the server is asked for it.
    pub fn unnamed(&self) -> Vec<String> {
        let saved = |id: &str| self.saved.iter().any(|saved| saved.id == id);
        self.starting.iter().filter(|id| !saved(id) && !self.first_prompts.contains_key(*id)).cloned().collect()
    }

    /// `firstPrompts`' answer. Whether it named any.
    pub fn name_starting(&mut self, named: &Value) -> bool {
        let before = self.first_prompts.len();
        for chat in named.as_array().into_iter().flatten() {
            if let (Some(id), Some(text)) = (chat["threadId"].as_str(), chat["text"].as_str()) {
                self.first_prompts.insert(id.to_owned(), text.to_owned());
            }
        }
        self.first_prompts.len() > before
    }

    /// `pauseChanged` (`pausedAt` null when it resumed).
    pub fn pause_changed(&mut self, id: &str, paused: bool) {
        if paused {
            self.paused.insert(id.to_owned());
        } else {
            self.paused.remove(id);
        }
    }

    /// `continueChanged` (`continuesAt` null when it no longer waits for a reset).
    pub fn continue_changed(&mut self, id: &str, continues_at: Option<i64>) {
        match continues_at {
            Some(at) => self.continuing.insert(id.to_owned(), at),
            None => self.continuing.remove(id),
        };
    }

    /// The saved chat with this id: its file and folder, for Delete.
    pub fn saved_file(&self, id: &str) -> Option<(&str, &str)> {
        self.find(id).map(|saved| (saved.session_file.as_str(), saved.cwd.as_str()))
    }

    /// The saved chat's title as the list shows it, for the inbox.
    pub fn title(&self, id: &str) -> Option<&str> {
        self.find(id).map(|saved| saved.title.as_str())
    }

    fn waiting(&self, id: &str) -> bool {
        self.on_server.iter().any(|chat| chat.id == id && chat.state == "waiting")
    }

    /// The row's mark: waiting beats paused beats running beats continuing (`Sidebar.tsx` `stateOf`).
    fn mark(&self, id: &str) -> Value {
        if self.waiting(id) {
            json!("waiting")
        } else if self.paused.contains(id) {
            json!("paused")
        } else if self.running.contains(id) {
            json!("running")
        } else if self.continuing.contains_key(id) {
            json!("continuing")
        } else {
            Value::Null
        }
    }

    /// Stop running is offered for a chat whose process runs; it asks first unless that chat is idle.
    fn stop_of(&self, id: &str) -> Value {
        match self.on_server.iter().find(|chat| chat.id == id) {
            Some(chat) => json!(if chat.state == "idle" { "now" } else { "ask" }),
            None => Value::Null,
        }
    }

    fn saved_row(&self, saved: &Saved) -> Value {
        json!({
            "id": saved.id,
            "title": saved.title,
            "sessionFile": saved.session_file,
            "mark": self.mark(&saved.id),
            "pinned": self.is_pinned(&saved.id),
            "stop": self.stop_of(&saved.id),
            "menu": true,
        })
    }

    /// Where a chat stands in its section: those that wait for you, those that run, the rest.
    fn place_of(&self, id: &str) -> u8 {
        if self.waiting(id) {
            0
        } else if self.running.contains(id) {
            1
        } else {
            2
        }
    }

    /// The sections, as `{label, rows}`: a section with no rows is left out, except Chats. The chats of other folders stand
    /// in Chats after this folder's running ones, each with its folder (`chatlist.mjs` shows those that do something).
    pub fn sections(&self) -> Value {
        // A running chat writes nothing while a reply streams, so a chat that is not running could pass it in the
        // server's order: those that go on first, each part in that order.
        let leaving: HashSet<String> = self.leaving.lock().unwrap().now().iter().map(|press| press.on.clone()).collect();
        let mut shown: Vec<(u8, &Saved)> = self
            .saved
            .iter()
            // (One just unpinned is among the older chats again.)
            .chain(self.pinned_older.iter().filter(|saved| self.is_pinned(&saved.id)))
            .filter(|saved| !leaving.contains(&saved.id))
            .map(|saved| (self.place_of(&saved.id), saved))
            .collect();
        shown.sort_by_key(|(place, _)| *place);
        let (pinned, others): (Vec<_>, Vec<_>) = shown.iter().partition(|(_, saved)| self.is_pinned(&saved.id));
        let (go_on, rest): (Vec<_>, Vec<_>) = others.into_iter().partition(|(place, _)| *place < 2);
        let rows = |chats: Vec<(u8, &Saved)>| chats.into_iter().map(|(_, saved)| self.saved_row(saved)).collect::<Vec<Value>>();
        let listed: HashSet<&str> = shown.iter().map(|(_, saved)| saved.id.as_str()).collect();
        let starting = self.starting.iter().filter(|id| !listed.contains(id.as_str())).map(|id| {
            json!({
                "id": id,
                "title": self.first_prompts.get(id.as_str()).map_or("New chat", String::as_str),
                "sessionFile": Value::Null,
                "mark": self.mark(id),
                "pinned": false,
                "stop": Value::Null,
                "menu": false,
            })
        });
        // Marked: the sidebar shows them only for its own search, the palette for its words (`chatlist.mjs`).
        let older = self.older.iter().filter(|older| !listed.contains(older.id.as_str()) && !leaving.contains(&older.id)).map(|older| {
            let mut row = self.saved_row(older);
            row["older"] = json!(true);
            row
        });
        let elsewhere = self
            .on_server
            .iter()
            .filter(|chat| chat.folder != self.folder)
            .map(|chat| {
                let title = chat.title.clone().unwrap_or_else(|| "New chat".to_owned());
                json!({
                    "id": chat.id,
                    "title": title,
                    "place": folder_name(&chat.folder),
                    "folder": chat.folder,
                    "sessionFile": chat.session_file,
                    "mark": match chat.state.as_str() {
                        "working" => json!("running"),
                        "waiting" => json!("waiting"),
                        "paused" => json!("paused"),
                        _ => Value::Null,
                    },
                    "pinned": false,
                    // A chat stopped before omp wrote its file would leave no chat behind: Stop waits for the file.
                    "stop": if chat.session_file.is_some() { self.stop_of(&chat.id) } else { Value::Null },
                    "menu": false,
                })
            });
        let chats: Vec<Value> = starting.chain(rows(go_on)).chain(elsewhere).chain(rows(rest)).chain(older).collect();
        let mut sections = Vec::new();
        if !pinned.is_empty() {
            sections.push(json!({ "label": "Pinned", "rows": rows(pinned) }));
        }
        sections.push(json!({ "label": "Chats", "rows": chats }));
        Value::Array(sections)
    }
}

/// Where the list's folded sections are kept on this computer: `list-folded.json` in the app's state folder (as the web
/// keeps them in its browser, `sidebar/folding.ts`).
pub fn folded_file() -> Option<PathBuf> {
    crate::kept::state_file("list-folded.json")
}

/// The folded sections' names kept in `path`; none when it is missing or not a list of names.
pub fn read_folded(path: &Path) -> Vec<String> {
    let kept = crate::kept::read(path);
    kept.as_array().into_iter().flatten().filter_map(|label| label.as_str().map(str::to_owned)).collect()
}

/// `label` folded or unfolded, the result kept in `path` (a failure to keep it leaves it folded until the app quits).
pub fn toggle_folded(path: &Path, label: &str) -> Vec<String> {
    let mut folded = read_folded(path);
    match folded.iter().position(|each| each == label) {
        Some(at) => {
            folded.remove(at);
        }
        None => folded.push(label.to_owned()),
    }
    crate::kept::write(path, &Value::from(folded.clone()));
    folded
}

/// How many chats with their helpers unfolded are kept (the web's `useKeptNames` limit): the ones unfolded last.
const UNFOLDED: usize = 100;

/// Where the chats whose helpers are unfolded are kept on this computer, by their ids.
pub fn unfolded_file() -> Option<PathBuf> {
    crate::kept::state_file("list-helpers.json")
}

/// `chat`'s helpers unfolded or folded, the result kept in `path`.
pub fn toggle_helpers(path: &Path, chat: &str) -> Vec<String> {
    let mut unfolded = toggle_folded(path, chat);
    if unfolded.len() > UNFOLDED {
        unfolded.drain(..unfolded.len() - UNFOLDED);
        crate::kept::write(path, &Value::from(unfolded.clone()));
    }
    unfolded
}
