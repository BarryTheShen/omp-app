//! What the app keeps on this computer between launches (the chat list's folded sections, the Files panel's expanded
//! directories and its preview's height, the window's zoom): small JSON files in the user's state folder, each written
//! whole and moved into place, so a crash leaves the old file or the new one. One thread of their own writes them, in the
//! order they were given: nobody waits for the disk.

use serde_json::{json, Map, Value};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, LazyLock, Mutex};
use std::time::Duration;

/// `name` in the app's state folder (`$XDG_STATE_HOME/omp-desktop`, else `~/.local/state/omp-desktop`).
pub fn state_file(name: &str) -> Option<PathBuf> {
    let base = std::env::var_os("XDG_STATE_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local").join("state")))?;
    Some(base.join("omp-desktop").join(name))
}

/// Makes the app's two folders this account's alone, also ones that are there already: they hold chats, files and what
/// was typed. At the app's start, before anything is kept.
pub fn close_folders() {
    let cache = crate::files::cache_dir().and_then(|files| files.parent().map(Path::to_owned));
    let state = state_file("").map(|folder| folder.components().collect());
    [state, cache].into_iter().flatten().for_each(|folder: PathBuf| close(&folder));
}

#[cfg(unix)]
fn close(folder: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::create_dir_all(folder)
        .and_then(|()| std::fs::set_permissions(folder, std::fs::Permissions::from_mode(0o700)));
}

/// On Windows a person's own folders are closed to other accounts already.
#[cfg(not(unix))]
fn close(_folder: &Path) {}

/// What the files hold next, until it is on the disk. The window's thread writes many of them (a place gone to, a model
/// line, a draft's place) and stood still for up to 0.7 s while other programs kept the disk busy (Dec 23).
#[derive(Default)]
struct Next {
    /// Each file's text, or `None` for one that goes, and which of its writes that is.
    files: HashMap<PathBuf, (u64, Option<String>)>,
    order: VecDeque<PathBuf>,
    count: u64,
}
struct Writer {
    next: Mutex<Next>,
    more: Condvar,
    done: Condvar,
}
static WRITER: LazyLock<&'static Writer> = LazyLock::new(|| {
    let writer: &'static Writer =
        Box::leak(Box::new(Writer { next: Mutex::default(), more: Condvar::new(), done: Condvar::new() }));
    std::thread::Builder::new().name("kept files".into()).spawn(|| writer.run()).expect("a thread for the kept files");
    writer
});

impl Writer {
    fn run(&self) {
        loop {
            let (path, turn, text) = {
                let mut next = self.more.wait_while(self.next.lock().unwrap(), |next| next.order.is_empty()).unwrap();
                let Some(path) = next.order.pop_front() else { continue };
                let Some((turn, text)) = next.files.get(&path).cloned() else { continue };
                (path, turn, text)
            };
            put_on_disk(&path, text.as_deref());
            let mut next = self.next.lock().unwrap();
            // Written again meanwhile: that one is still to come.
            if next.files.get(&path).is_some_and(|(now, _)| *now == turn) {
                next.files.remove(&path);
            }
            if next.files.is_empty() {
                self.done.notify_all();
            }
        }
    }

    fn give(&self, path: &Path, text: Option<String>) {
        let mut next = self.next.lock().unwrap();
        next.count += 1;
        let turn = next.count;
        next.files.insert(path.to_owned(), (turn, text));
        if !next.order.iter().any(|one| one == path) {
            next.order.push_back(path.to_owned());
        }
        self.more.notify_one();
    }
}

/// A failure leaves the old file (what is shown stays until the app quits).
fn put_on_disk(path: &Path, text: Option<&str>) {
    let Some(text) = text else {
        let _ = std::fs::remove_file(path);
        return;
    };
    let partial = path.with_extension("partial");
    let _ = path
        .parent()
        .map_or(Ok(()), std::fs::create_dir_all)
        .and_then(|()| std::fs::write(&partial, text))
        .and_then(|()| std::fs::rename(&partial, path));
}

/// The text kept in `path`: what it is about to hold, else what is on the disk.
pub fn text(path: &Path) -> Option<String> {
    // The disk is read with the lock let go: the window's thread takes it to give a file to be written.
    let coming = WRITER.next.lock().unwrap().files.get(path).map(|(_, text)| text.clone());
    coming.unwrap_or_else(|| std::fs::read_to_string(path).ok())
}

/// The JSON kept in `path`; null when it is missing or not JSON.
pub fn read(path: &Path) -> Value {
    text(path).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or(Value::Null)
}

/// Keeps `value` in `path`.
pub fn write(path: &Path, value: &Value) {
    write_text(path, value.to_string());
}

/// Keeps `text` in `path`.
pub fn write_text(path: &Path, text: String) {
    WRITER.give(path, Some(text));
}

/// Nothing is kept in `path` any more.
pub fn forget(path: &Path) {
    WRITER.give(path, None);
}

/// Whether anything is kept in `path`.
pub fn holds(path: &Path) -> bool {
    let coming = WRITER.next.lock().unwrap().files.get(path).map(|(_, text)| text.is_some());
    coming.unwrap_or_else(|| path.exists())
}

/// Waits until all of it is on the disk, for two seconds at most: before the app ends.
pub fn settle() {
    let next = WRITER.next.lock().unwrap();
    let _ = WRITER.done.wait_timeout_while(next, Duration::from_secs(2), |next| !next.files.is_empty());
}

/// Answers half given to omp's questions (`asks.mjs`).
pub const ANSWERS: &str = "half-answers.json";

/// The box's model line as each chat last showed it whole: `{thread: {model, thinking, role}}`.
pub const MODEL_LINES: &str = "model-lines.json";
/// A new chat's model line (it has no thread id yet): the one a new chat showed last.
pub const NEW_CHAT: &str = "*new";
/// The most chats whose model line is kept: the oldest chats go first (thread ids sort by when the chat began).
const MODEL_LINES_KEPT: usize = 300;

/// A chat's model line as the box shows it: the model (its JSON), the thinking level and the role.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelLine {
    pub model: String,
    pub thinking: String,
    pub role: String,
}

/// The model line `thread` last showed whole, for its box's first frame (the owner saw the box change as the chat's
/// state came in, Dec 21); none for a chat not shown on this computer.
pub fn model_line(path: &Path, thread: &str) -> Option<ModelLine> {
    let kept = read(path);
    let line = kept.get(thread)?;
    Some(ModelLine {
        model: line["model"].as_str()?.to_owned(),
        thinking: line["thinking"].as_str()?.to_owned(),
        role: line["role"].as_str().unwrap_or_default().to_owned(),
    })
}

/// Keeps `line` as `thread`'s; the file is not written when it holds that line already.
pub fn keep_model_line(path: &Path, thread: &str, line: &ModelLine) {
    let kept = read(path);
    let mut all = kept.as_object().cloned().unwrap_or_default();
    let entry = json!({ "model": line.model, "thinking": line.thinking, "role": line.role });
    if all.get(thread) == Some(&entry) {
        return;
    }
    all.remove(thread);
    let over = (all.len() + 1).saturating_sub(MODEL_LINES_KEPT);
    let names: Vec<String> = all.keys().take(over).cloned().collect();
    for name in names {
        all.remove(&name);
    }
    all.insert(thread.to_owned(), entry);
    write(path, &Value::Object(all));
}

/// The Files panel's kept state: `{expanded: {folder: [directory]}, previewHeight: n, asSource: [[folder, path]]}`.
pub const FILES: &str = "files-panel.json";

/// What was written in Workbench's boxes and not sent, as the versions up to 0.2.131 kept it: one file, by the box's name.
pub const BOXES: &str = "workbench-boxes.json";

/// Takes those texts out of their file, which goes: each box's as the draft store keeps it (`drafts.rs`), a text as it is,
/// a card's answers and the New thread form as JSON.
pub fn take_boxes(path: &Path) -> Vec<(String, String)> {
    let kept = read(path);
    forget(path);
    let boxes = kept.as_object().into_iter().flatten();
    boxes.map(|(name, held)| (name.clone(), held.as_str().map_or_else(|| held.to_string(), str::to_owned))).collect()
}

/// The sidebar's chosen folder, kept on this device.
pub const FOLDER: &str = "folder.json";

/// The last chosen folder, if what is kept is still an absolute path.
pub fn folder(path: &Path) -> Option<String> {
    crate::folder::path(read(path).as_str()?).map(str::to_owned)
}

/// Keeps the sidebar's choice; none forgets it.
pub fn keep_folder(path: &Path, folder: Option<&str>) {
    write(path, &json!(folder));
}

/// The directories expanded last time in `folder`.
pub fn expanded(path: &Path, folder: &str) -> Vec<String> {
    let kept = read(path);
    kept["expanded"][folder].as_array().into_iter().flatten().filter_map(|each| each.as_str().map(str::to_owned)).collect()
}

/// Keeps `folder`'s expanded directories (none forgets the folder).
pub fn keep_expanded(path: &Path, folder: &str, directories: &[String]) {
    let mut kept = read(path);
    if !kept.is_object() {
        kept = json!({});
    }
    if !kept["expanded"].is_object() {
        kept["expanded"] = Value::Object(Map::new());
    }
    let all = kept["expanded"].as_object_mut().expect("an object");
    if directories.is_empty() {
        all.remove(folder);
    } else {
        all.insert(folder.to_owned(), json!(directories));
    }
    write(path, &kept);
}

/// The preview's height kept last time; none before the first drag.
pub fn preview_height(path: &Path) -> Option<i64> {
    read(path)["previewHeight"].as_i64()
}

/// Keeps the preview's height.
pub fn keep_preview_height(path: &Path, height: i64) {
    let mut kept = read(path);
    if !kept.is_object() {
        kept = json!({});
    }
    kept["previewHeight"] = json!(height);
    write(path, &kept);
}

/// The tables remembered as shown by their source.
const AS_SOURCE: usize = 50;

/// Whether the table at `path` of `folder` was last shown as its source.
pub fn as_source(kept_at: &Path, folder: &str, path: &str) -> bool {
    read(kept_at)["asSource"].as_array().is_some_and(|all| all.contains(&json!([folder, path])))
}

/// Keeps how the table was shown last, for the 50 shown as source last.
pub fn keep_as_source(kept_at: &Path, folder: &str, path: &str, source: bool) {
    let mut kept = read(kept_at);
    if !kept.is_object() {
        kept = json!({});
    }
    let table = json!([folder, path]);
    let mut all = kept["asSource"].as_array().cloned().unwrap_or_default();
    all.retain(|each| *each != table);
    if source {
        all.push(table);
    }
    all.drain(..all.len().saturating_sub(AS_SOURCE));
    kept["asSource"] = json!(all);
    write(kept_at, &kept);
}

/// The window's kept state: `{zoom: n, widths: {list: px, panel: px}}`.
pub const WINDOW: &str = "window.json";

/// The look kept on this computer (`look.json`): whose look the app shows, `global` (every device's, kept by the server)
/// or `device` (this computer's own), and this computer's own look, kept while the app shows every device's too, so
/// This device brings it back (the web's `look/sync.ts`). And the look shown last, whosever it was.
pub const LOOK: &str = "look.json";
/// One change of the file at a time: whose look it is and the look shown come from different threads.
static LOOKS: Mutex<()> = Mutex::new(());

/// Whose look the app shows: `device` when this computer keeps its own, else `global`.
pub fn look_scope(path: &Path) -> &'static str {
    if read(path)["scope"] == "device" { "device" } else { "global" }
}

/// This computer's own look; none before This device was first chosen.
pub fn device_look(path: &Path) -> Option<Value> {
    let look = read(path)["device"].clone();
    look.is_object().then_some(look)
}

/// Keeps whose look the app shows, and this computer's own look when one is given (else the one kept stays).
pub fn keep_look(path: &Path, scope: &str, device: Option<&Value>) {
    change_looks(path, |kept| {
        kept["scope"] = json!(scope);
        if let Some(look) = device {
            kept["device"] = look.clone();
        }
    });
}

/// The look the app showed last: a start draws its first frame with it, before the server has said anything. A file from
/// before it was kept has this computer's own, while that is the one shown.
pub fn shown_look(path: &Path) -> Option<Value> {
    let shown = read(path).get_mut("shown").map(Value::take).filter(Value::is_object);
    shown.or_else(|| device_look(path).filter(|_| look_scope(path) == "device"))
}

/// Keeps the look shown now, whosever it is.
pub fn keep_shown_look(path: &Path, look: &Value) {
    change_looks(path, |kept| kept["shown"] = look.clone());
}

fn change_looks(path: &Path, change: impl FnOnce(&mut Value)) {
    let _one = LOOKS.lock().unwrap();
    let before = read(path);
    let mut kept = if before.is_object() { before.clone() } else { json!({}) };
    change(&mut kept);
    if kept != before {
        write(path, &kept);
    }
}

/// What each server checks the person's own words with, as this computer first saw it or they took it since:
/// `{server: mark}`.
pub const WORDS_MARKS: &str = "words-marks.json";

/// Whether `mark` is another than the one known of `server`: it was replaced there. The first one seen is kept.
pub fn is_other_mark(path: &Path, server: &str, mark: &str) -> bool {
    match read(path)[server].as_str() {
        Some(known) => known != mark,
        None => {
            keep_mark(path, server, mark);
            false
        }
    }
}

/// Knows `mark` as the one `server` has from now on.
pub fn keep_mark(path: &Path, server: &str, mark: &str) {
    let mut kept = read(path);
    if !kept.is_object() {
        kept = json!({});
    }
    kept[server] = mark.into();
    write(path, &kept);
}

/// Tours completed on this computer (`tours.json`).
pub const TOURS: &str = "tours.json";

/// Whether this tour has been completed on this computer.
pub fn tour_done(path: &Path, id: &str) -> bool {
    read(path)["done"].as_array().is_some_and(|ids| ids.iter().any(|value| value.as_str() == Some(id)))
}

/// Marks the tour completed on this computer, without losing earlier completions.
pub fn keep_tour_done(path: &Path, id: &str) {
    let mut kept = read(path);
    if !kept.is_object() {
        kept = json!({});
    }
    if let Some(object) = kept.as_object_mut() {
        let mut ids = object.get("done").and_then(Value::as_array).cloned().unwrap_or_default();
        if !ids.iter().any(|value| value.as_str() == Some(id)) {
            ids.push(Value::String(id.to_owned()));
        }
        object.insert("done".to_owned(), Value::Array(ids));
    }
    write(path, &kept);
}
/// Whether the tour has been offered on this computer.
pub fn tour_offered(path: &Path, id: &str) -> bool {
    read(path)["offered"].as_array().is_some_and(|ids| ids.iter().any(|value| value.as_str() == Some(id)))
}

/// Records that the tour has been offered on this computer.
pub fn keep_tour_offered(path: &Path, id: &str) {
    let mut kept = read(path);
    if !kept.is_object() {
        kept = json!({});
    }
    if let Some(object) = kept.as_object_mut() {
        let mut ids = object.get("offered").and_then(Value::as_array).cloned().unwrap_or_default();
        if !ids.iter().any(|value| value.as_str() == Some(id)) {
            ids.push(Value::String(id.to_owned()));
        }
        object.insert("offered".to_owned(), Value::Array(ids));
    }
    write(path, &kept);
}

#[cfg(test)]
#[test]
fn completed_tours_are_kept_and_not_duplicated() {
    let dir = std::env::temp_dir().join(format!("omp-kept-tours-{}", std::process::id()));
    let path = dir.join(TOURS);
    let _ = std::fs::remove_dir_all(&dir);
    assert!(!tour_done(&path, "setup"));
    assert!(!tour_offered(&path, "setup"));
    keep_tour_offered(&path, "setup");
    keep_tour_offered(&path, "setup");
    assert!(tour_offered(&path, "setup"));
    keep_tour_done(&path, "setup");
    keep_tour_done(&path, "setup");
    keep_tour_done(&path, "whats-new");
    assert!(tour_done(&path, "setup"));
    assert!(tour_done(&path, "whats-new"));
    assert!(!tour_done(&path, "other"));
    assert_eq!(read(&path)["done"].as_array().unwrap().len(), 2);
    assert_eq!(read(&path)["offered"].as_array().unwrap().len(), 1);
    settle();
    std::fs::remove_dir_all(&dir).unwrap();
}
/// The last setup plan, kept so the changes can be undone on this computer.
pub const SETUP: &str = "setup.json";

/// The setup plan previously applied on this computer, if valid JSON.
pub fn setup_record(path: &Path) -> Option<Value> {
    let value = read(path);
    (value.is_object() && value["changes"].is_array()).then_some(value)
}

/// Keeps a setup plan for Undo setup.
pub fn keep_setup_record(path: &Path, value: &Value) {
    write(path, value);
}

/// Forgets the setup plan once it has been undone.
pub fn clear_setup_record(path: &Path) {
    forget(path);
}

#[cfg(test)]
#[test]
fn setup_record_is_kept_until_cleared() {
    let dir = std::env::temp_dir().join(format!("omp-kept-setup-{}", std::process::id()));
    let path = dir.join(SETUP);
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(setup_record(&path), None);
    let record = json!({ "at": "2026-12-01T00:00:00Z", "changes": [{ "key": "tools.approvalMode" }] });
    keep_setup_record(&path, &record);
    assert_eq!(setup_record(&path), Some(record));
    clear_setup_record(&path);
    assert_eq!(setup_record(&path), None);
    settle();
    let _ = std::fs::remove_dir_all(&dir);
}

/// The warnings of a sign-in's end put off on this computer.
pub const SIGN_INS: &str = "sign-ins.json";

/// Them, by provider: the end each was about and how long before it (`signin.mjs` `signInWarning`).
pub fn sign_ins_put_off(path: &Path) -> Value {
    let value = read(path);
    if value.is_object() { value } else { json!({}) }
}

pub fn keep_sign_ins_put_off(path: &Path, value: &Value) {
    write(path, value);
}

/// The window's zoom kept last time; none before the first change (which level is allowed is the window's: `zoom.mjs`).
pub fn zoom(path: &Path) -> Option<f64> {
    read(path)["zoom"].as_f64()
}

/// Keeps the window's zoom.
pub fn keep_zoom(path: &Path, level: f64) {
    let mut kept = read(path);
    if !kept.is_object() {
        kept = json!({});
    }
    kept["zoom"] = json!(level);
    write(path, &kept);
}

/// A column's width kept last time (`list`, the chat list; `panel`, the side panel; `file`, the file viewer); none before
/// the first drag, or once a double click gave it back its own.
pub fn width(path: &Path, column: &str) -> Option<f64> {
    read(path)["widths"][column].as_f64()
}

/// Keeps a column's width; none forgets it, so the layout's own comes back.
pub fn keep_width(path: &Path, column: &str, px: Option<f64>) {
    let mut kept = read(path);
    if !kept.is_object() {
        kept = json!({});
    }
    if !kept["widths"].is_object() {
        kept["widths"] = json!({});
    }
    match px {
        Some(px) => kept["widths"][column] = json!(px),
        None => {
            if let Some(widths) = kept["widths"].as_object_mut() {
                widths.remove(column);
            }
        }
    }
    write(path, &kept);
}

/// The chats kept on this computer (`chats/<id>.json`, newest first in `chats/order.json`): each one's last window as the
/// server sent it, shown at once when the chat opens, before the server answers (the phone's `chatCache.ts`, the web's
/// browser copy). Over a slow link that answer takes seconds; the copy shows in milliseconds. A chat on screen keeps its
/// own; `current` keeps the others'.
pub const CHATS: &str = "chats";
/// At most this many chats are kept; the one kept longest ago goes first.
pub const KEPT_CHATS: usize = 24;
/// The most of a chat's newest entries kept.
const CHAT_BYTES: usize = 1024 * 1024;
/// One copy, and the order of them all, is written at a time: the open chats and `current` write theirs beside each other.
static KEEPING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// A chat's file in `dir`; none for an id that is no plain file name (letters, digits, hyphens).
fn chat_file(dir: &Path, thread_id: &str) -> Option<PathBuf> {
    (!thread_id.is_empty() && thread_id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-'))
        .then(|| dir.join(format!("{thread_id}.json")))
}

/// The window kept for `thread_id` in `dir`: its entries and whether older ones are left; none when nothing is kept.
pub fn kept_chat(dir: &Path, thread_id: &str) -> Option<(Vec<Value>, bool)> {
    let kept = read(&chat_file(dir, thread_id)?);
    let entries = kept["entries"].as_array()?.clone();
    (!entries.is_empty()).then(|| (entries, kept["hasOlder"] == true))
}

/// Where a chat's copy ends: its newest entry, and what the chat list said of its file when it was read; none when the
/// chat kept it itself while it was open.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeptEnd {
    pub newest: String,
    pub version: Option<String>,
}

/// Where the copy of `thread_id` in `dir` ends; none when nothing is kept.
pub fn kept_end(dir: &Path, thread_id: &str) -> Option<KeptEnd> {
    end_of(&read(&chat_file(dir, thread_id)?))
}

fn end_of(kept: &Value) -> Option<KeptEnd> {
    let newest = kept["entries"].as_array()?.last()?["id"].as_str()?.to_owned();
    Some(KeptEnd { newest, version: kept["version"].as_str().map(str::to_owned) })
}

/// The newest of `entries` that fit `bytes` (at least one), and whether any were left out: a chat's copy grows with each
/// window read after the last (`since`) and would otherwise hold all the chat ever showed.
pub fn kept_tail(entries: &[&Value], bytes: usize) -> (Vec<Value>, bool) {
    let mut used = 0;
    let mut from = entries.len();
    while from > 0 {
        let size = entries[from - 1].to_string().len();
        if from < entries.len() && used + size > bytes {
            break;
        }
        used += size;
        from -= 1;
    }
    (entries[from..].iter().map(|entry| (*entry).clone()).collect(), from > 0)
}

/// Keeps the newest of `thread_id`'s `entries` in `dir`, as the chat kept last, and lets the chats kept longest ago go past
/// `KEPT_CHATS`. `version`: what the chat list said of its file when they were read, if that is known (`KeptEnd`).
pub fn keep_chat(dir: &Path, thread_id: &str, entries: &[Value], has_older: bool, version: Option<&str>) {
    let _one = KEEPING.lock().unwrap();
    keep_alone(dir, thread_id, entries, has_older, version);
}

/// Adds what `thread_id`'s file has after `after` to its copy, when the copy still ends there: a chat opened meanwhile
/// has kept its own.
pub fn extend_chat(dir: &Path, thread_id: &str, after: &str, entries: Vec<Value>, version: Option<&str>) {
    let _one = KEEPING.lock().unwrap();
    let Some(file) = chat_file(dir, thread_id) else { return };
    let mut kept = read(&file);
    let Some(end) = end_of(&kept).filter(|end| end.newest == after) else { return };
    if entries.is_empty() && end.version.as_deref() == version {
        return;
    }
    let has_older = kept["hasOlder"] == true;
    let Value::Array(mut held) = kept["entries"].take() else { return };
    held.extend(entries);
    keep_alone(dir, thread_id, &held, has_older, version);
}

fn keep_alone(dir: &Path, thread_id: &str, entries: &[Value], has_older: bool, version: Option<&str>) {
    let Some(file) = chat_file(dir, thread_id) else { return };
    let (entries, left_out) = kept_tail(&entries.iter().collect::<Vec<_>>(), CHAT_BYTES);
    if entries.is_empty() {
        return;
    }
    write(&file, &json!({ "entries": entries, "hasOlder": has_older || left_out, "version": version }));
    let order_file = dir.join("order.json");
    let mut order: Vec<String> = read(&order_file)
        .as_array()
        .map(|ids| ids.iter().filter_map(|id| id.as_str()).filter(|id| *id != thread_id).map(str::to_owned).collect())
        .unwrap_or_default();
    order.insert(0, thread_id.to_owned());
    for old in order.split_off(KEPT_CHATS.min(order.len())) {
        if let Some(path) = chat_file(dir, &old) {
            forget(&path);
        }
    }
    write(&order_file, &json!(order));
}

/// Where a file's unsaved edits are kept (the web keeps them in IndexedDB, `FileViewer.tsx`): one small file each under
/// `unsaved/`, named for the file's place (FNV-1a, the same across builds).
pub fn unsaved_file(folder: &str, path: &str) -> Option<PathBuf> {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in folder.bytes().chain([0]).chain(path.bytes()) {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    state_file(&format!("unsaved/{hash:016x}.json"))
}

/// The unsaved edits kept in `file` for `folder`'s `path`: their text and the hash of the file they were made on.
pub fn unsaved(file: &Path, folder: &str, path: &str) -> Option<(String, Option<String>)> {
    let kept = read(file);
    if kept["folder"] != folder || kept["path"] != path {
        return None;
    }
    Some((kept["text"].as_str()?.to_owned(), kept["hash"].as_str().map(str::to_owned)))
}

/// Keeps unsaved edits (every 2 seconds while there are some).
pub fn keep_unsaved(file: &Path, folder: &str, path: &str, text: &str, hash: Option<&str>) {
    write(file, &json!({ "folder": folder, "path": path, "text": text, "hash": hash }));
}

/// Forgets unsaved edits: saved, dropped, or the same as the file again.
pub fn forget_unsaved(file: &Path) {
    forget(file);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_reads_as_it_was_written_last_before_and_after_it_is_on_the_disk() {
        let dir = std::env::temp_dir().join(format!("omp-kept-writer-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (one, two) = (dir.join("one.json"), dir.join("two.json"));
        for n in 0..200 {
            write(&one, &json!(n));
            assert_eq!(read(&one), json!(n));
        }
        write(&two, &json!("here"));
        assert!(holds(&two));
        forget(&two);
        assert!(!holds(&two));
        assert_eq!(read(&two), Value::Null);
        settle();
        assert_eq!(std::fs::read_to_string(&one).unwrap(), "199");
        assert!(!two.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_chats_window_is_kept_for_its_next_open_and_the_oldest_go_past_the_limit() {
        let dir = std::env::temp_dir().join(format!("omp-kept-chats-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(kept_chat(&dir, "t-1"), None);
        let entries = vec![json!({ "id": "e1", "type": "message" })];
        keep_chat(&dir, "t-1", &entries, true, None);
        assert_eq!(kept_chat(&dir, "t-1"), Some((entries.clone(), true)));
        // Not a file name: nothing kept, nothing read.
        keep_chat(&dir, "../escape", &entries, false, None);
        assert_eq!(kept_chat(&dir, "../escape"), None);
        assert!(!dir.join("../escape.json").exists());
        for n in 2..=KEPT_CHATS + 2 {
            keep_chat(&dir, &format!("t-{n}"), &entries, false, None);
        }
        // t-1 and t-2 were kept longest ago; t-3 is still kept, and t-1 kept again comes back as the newest.
        assert_eq!(kept_chat(&dir, "t-1"), None);
        assert_eq!(kept_chat(&dir, "t-2"), None);
        assert!(kept_chat(&dir, "t-3").is_some());
        settle();
        let files = std::fs::read_dir(&dir).unwrap().filter(|entry| {
            entry.as_ref().is_ok_and(|entry| entry.file_name() != "order.json")
        });
        assert_eq!(files.count(), KEPT_CHATS);
        keep_chat(&dir, "t-1", &entries, false, None);
        assert!(kept_chat(&dir, "t-1").is_some());
        assert_eq!(kept_chat(&dir, "t-3"), None);
        settle();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_sidebar_folder_is_kept_until_forgotten_and_must_be_absolute() {
        let dir = std::env::temp_dir().join(format!("omp-kept-folder-{}", std::process::id()));
        let path = dir.join(FOLDER);
        assert_eq!(folder(&path), None);
        keep_folder(&path, Some("relative"));
        assert_eq!(folder(&path), None);
        keep_folder(&path, Some("/srv/project/"));
        assert_eq!(folder(&path).as_deref(), Some("/srv/project"));
        keep_folder(&path, Some("C:\\"));
        assert_eq!(folder(&path).as_deref(), Some("C:\\"));
        keep_folder(&path, None);
        assert_eq!(folder(&path), None);
        settle();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unsent_workbench_texts_of_an_older_version_are_taken_out_of_their_file_once() {
        let dir = std::env::temp_dir().join(format!("omp-desktop-boxes-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(BOXES);
        assert_eq!(take_boxes(&path), []);
        write(&path, &json!({ "reply:t1": "half a sentence", "new:c1": { "title": "A bug" } }));
        let mut taken = take_boxes(&path);
        taken.sort();
        assert_eq!(taken, [("new:c1".to_owned(), r#"{"title":"A bug"}"#.to_owned()), ("reply:t1".to_owned(), "half a sentence".to_owned())]);
        assert_eq!(take_boxes(&path), []);
        settle();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn expanded_directories_are_kept_per_folder_and_the_height_beside_them() {
        let dir = std::env::temp_dir().join(format!("omp-kept-{}", std::process::id()));
        let path = dir.join(FILES);
        assert!(expanded(&path, "/a").is_empty());
        assert_eq!(preview_height(&path), None);
        keep_expanded(&path, "/a", &["src".into(), "src/lib".into()]);
        keep_expanded(&path, "/b", &["docs".into()]);
        keep_preview_height(&path, 410);
        assert_eq!(expanded(&path, "/a"), vec!["src", "src/lib"]);
        assert_eq!(expanded(&path, "/b"), vec!["docs"]);
        assert_eq!(preview_height(&path), Some(410));
        for table in 0..52 {
            keep_as_source(&path, "/a", &format!("{table}.csv"), true);
        }
        keep_as_source(&path, "/a", "51.csv", false);
        assert_eq!(["1.csv", "2.csv", "50.csv", "51.csv"].map(|table| as_source(&path, "/a", table)), [false, true, true, false]);
        keep_expanded(&path, "/a", &[]);
        assert!(expanded(&path, "/a").is_empty());
        assert_eq!(expanded(&path, "/b"), vec!["docs"]);
        settle();
        std::fs::write(&path, "not json").unwrap();
        assert!(expanded(&path, "/b").is_empty());
        keep_expanded(&path, "/b", &["x".into()]);
        assert_eq!(expanded(&path, "/b"), vec!["x"]);
        settle();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_servers_first_mark_is_kept_silently_and_another_is_told_until_it_is_taken() {
        let dir = std::env::temp_dir().join(format!("omp-kept-marks-{}", std::process::id()));
        let path = dir.join(WORDS_MARKS);
        assert!(!is_other_mark(&path, "https://one", "m1"));
        assert!(!is_other_mark(&path, "https://one", "m1"));
        // Each server has its own.
        assert!(!is_other_mark(&path, "https://two", "m2"));
        // Told at every start until it is taken, and never known by being seen.
        assert!(is_other_mark(&path, "https://one", "m3"));
        assert!(is_other_mark(&path, "https://one", "m3"));
        keep_mark(&path, "https://one", "m3");
        assert!(!is_other_mark(&path, "https://one", "m3"));
        assert!(is_other_mark(&path, "https://one", "m1"));
        assert!(!is_other_mark(&path, "https://two", "m2"));
        settle();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_zoom_is_kept_beside_nothing_else_and_survives_a_broken_file() {
        let dir = std::env::temp_dir().join(format!("omp-kept-zoom-{}", std::process::id()));
        let path = dir.join(WINDOW);
        assert_eq!(zoom(&path), None);
        keep_zoom(&path, 1.25);
        assert_eq!(zoom(&path), Some(1.25));
        keep_zoom(&path, 1.0);
        assert_eq!(zoom(&path), Some(1.0));
        settle();
        std::fs::write(&path, "not json").unwrap();
        assert_eq!(zoom(&path), None);
        keep_zoom(&path, 0.9);
        assert_eq!(zoom(&path), Some(0.9));
        settle();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn each_column_keeps_its_width_beside_the_zoom_and_a_double_click_forgets_it() {
        let dir = std::env::temp_dir().join(format!("omp-kept-widths-{}", std::process::id()));
        let path = dir.join(WINDOW);
        keep_zoom(&path, 1.1);
        assert_eq!(width(&path, "list"), None);
        keep_width(&path, "list", Some(300.0));
        keep_width(&path, "panel", Some(420.0));
        assert_eq!((width(&path, "list"), width(&path, "panel"), width(&path, "file")), (Some(300.0), Some(420.0), None));
        keep_width(&path, "list", None);
        assert_eq!((width(&path, "list"), width(&path, "panel")), (None, Some(420.0)));
        assert_eq!(zoom(&path), Some(1.1));
        settle();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn this_devices_look_is_kept_while_every_devices_shows() {
        let dir = std::env::temp_dir().join(format!("omp-kept-look-{}", std::process::id()));
        let path = dir.join(LOOK);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(look_scope(&path), "global");
        assert_eq!(device_look(&path), None);
        let own = json!({ "themeMode": "light", "style": "paper" });
        keep_look(&path, "device", Some(&own));
        assert_eq!(look_scope(&path), "device");
        // Every device again: this computer's look is kept for the next This device.
        keep_look(&path, "global", None);
        assert_eq!(look_scope(&path), "global");
        assert_eq!(device_look(&path), Some(own));
        settle();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_look_shown_last_is_kept_whosever_it_is() {
        let dir = std::env::temp_dir().join(format!("omp-kept-shown-look-{}", std::process::id()));
        let path = dir.join(LOOK);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(shown_look(&path), None);
        let (own, all) = (json!({ "style": "paper" }), json!({ "style": "roomy", "themeMode": "light" }));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&path, "[]").unwrap();
        assert_eq!(shown_look(&path), None);
        // As the versions before wrote it: this computer's own look, and every device's shown later.
        std::fs::write(&path, json!({ "scope": "device", "device": own }).to_string()).unwrap();
        assert_eq!(shown_look(&path), Some(own.clone()));
        std::fs::write(&path, json!({ "scope": "global", "device": own }).to_string()).unwrap();
        assert_eq!(shown_look(&path), None);
        keep_shown_look(&path, &all);
        assert_eq!(shown_look(&path), Some(all.clone()));
        assert_eq!((look_scope(&path), device_look(&path)), ("global", Some(own.clone())));
        // Whose look it is changes, and what was shown stays until the other one shows.
        keep_look(&path, "device", None);
        assert_eq!(shown_look(&path), Some(all));
        settle();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_chats_model_line_is_kept_whole_and_the_oldest_chats_go_past_the_cap() {
        let dir = std::env::temp_dir().join(format!("omp-kept-model-lines-{}", std::process::id()));
        let path = dir.join(MODEL_LINES);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(model_line(&path, "t1"), None);
        let line = |name: &str| ModelLine { model: format!("{{\"name\":\"{name}\"}}"), thinking: "high".into(), role: "slow".into() };
        keep_model_line(&path, "t1", &line("Opus"));
        assert_eq!(model_line(&path, "t1"), Some(line("Opus")));
        keep_model_line(&path, "t1", &line("Sonnet"));
        assert_eq!(model_line(&path, "t1"), Some(line("Sonnet")));
        for at in 0..MODEL_LINES_KEPT {
            keep_model_line(&path, &format!("u{at:04}"), &line("Opus"));
        }
        let kept = read(&path);
        assert_eq!(kept.as_object().map(|all| all.len()), Some(MODEL_LINES_KEPT));
        // Thread ids sort by when their chat began: the oldest ("t1") went, the newer ones are kept.
        assert_eq!(model_line(&path, "t1"), None);
        assert_eq!(model_line(&path, "u0000"), Some(line("Opus")));
        assert_eq!(model_line(&path, &format!("u{:04}", MODEL_LINES_KEPT - 1)), Some(line("Opus")));
        settle();
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
