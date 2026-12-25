//! A chat as the transcript shows it, kept as the web app's `ChatStore` keeps it (`apps/ui/src/chat/store.ts`), for
//! the part that makes its rows: the file's window of entries (older windows added in front), and the server's events
//! (a reply being written, its messages as they end, the tools running, whether omp works, a `!`/`$` run, the notices
//! that stay as rows); and its status, for the line above the message box and the toast (`status`: the step omp is
//! on and since when, the pause, whether the turn goes on by itself, omp's last status line). `tests/chat.rs` holds it
//! to what the web app's own store shows for the same events (`tests/fixtures/events.ts`). The chat's model, queue,
//! subagents and plan are not here: other parts follow them.

use crate::rows::{self, partial_text, ActiveTool, Snapshot};
use crate::services::{self, Service};
use crate::signed_out::signed_out_of;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// The start of the id of a message shown from its events, before the file's window holds it.
const LIVE_ID: &str = "live-";

/// How a result that came cut is read whole: its entry in the chat's file, or, while its turn still runs, its call (the
/// chat's events name no entry).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CutResult {
    Entry(String),
    Call(String),
}

/// What omp prints for `/retry`, which Retry sends. The work it starts shows by itself, or the failure's next try does: a
/// row for every press filled a chat whose sign-in had ended (Dec 24).
const RETRYING: &str = "Retrying the last failed turn.";

/// A status line longer than this, or on several lines, is a row in the chat instead of a toast (`TOAST_MAX_CHARACTERS`).
const TOAST_MAX_CHARACTERS: usize = 160;

/// omp's last status line, shown above the message box for a moment (`ChatToast`).
#[derive(Debug, Clone, PartialEq)]
pub struct Toast {
    /// A newer toast has a larger id: the window's timer ends only its own.
    pub id: i64,
    pub text: String,
    /// `success`, `info`, `warning` or `error`.
    pub tone: String,
}

/// What the line above the message box shows, and the toast.
#[derive(Debug, Clone, PartialEq)]
pub struct Status {
    /// The step omp is on and when the turn (or the compaction) started (epoch ms); None while nothing runs.
    pub activity: Option<(String, i64)>,
    /// When the chat was paused (omp's `/pause`, epoch ms); None while it runs.
    pub paused_at: Option<Value>,
    /// The turn ended but goes on by itself (omp's `isTerminal: false`).
    pub continuing: bool,
    pub toast: Option<Toast>,
}

impl Status {
    /// As the web app's snapshot has it: `{activity: {label, since} | null, pausedAt, continuing, toast: {text, tone} |
    /// null}`.
    pub fn to_json(&self) -> Value {
        json!({
            "activity": self.activity.as_ref().map(|(label, since)| json!({ "label": label, "since": since })),
            "pausedAt": self.paused_at.clone().unwrap_or(Value::Null),
            "continuing": self.continuing,
            "toast": self.toast.as_ref().map(|toast| json!({ "text": toast.text, "tone": toast.tone })),
        })
    }
}

/// A `!` or `$` run omp runs now.
#[derive(Debug, Clone)]
struct LiveShell {
    method: &'static str,
    input: String,
    started_at: Value,
    exclude_from_context: bool,
}

pub struct ChatState {
    entries: Vec<Value>,
    keys: HashSet<String>,
    has_older: bool,
    /// The first entry of the newest window when more came since the kept copy than that window holds: the file's
    /// entries between the ones above it and it are not here yet (`set_window_beyond`, `fill_gap`).
    gap: Option<String>,
    beyond_window: bool,
    stream: Option<Value>,
    stream_done: bool,
    /// In the order omp started them; a tool updated keeps its place (as a JavaScript `Map`).
    active_tools: Vec<ActiveTool>,
    /// A background job's latest report, by the call that started it (its card shows it).
    jobs: HashMap<String, Value>,
    working: bool,
    /// The chat works because a message that starts a turn went out, before omp says so (`expect_turn`).
    expecting: bool,
    /// The rows of long messages that were asked for whole (`view::cut_long`), by key.
    whole: HashSet<String>,
    shell: Option<LiveShell>,
    /// Commands and code sent with `!!` or `$$` from here, until omp starts them.
    excluded: HashSet<String>,
    notices: Vec<rows::Notice>,
    /// When the turn (or a compaction while idle) started.
    working_since: i64,
    /// Turn starts and ends seen so far.
    turns: u64,
    compacting: bool,
    /// omp retries a failed request: its attempt and how many it makes.
    retry: Option<(Value, Value)>,
    continuing: bool,
    paused_at: Option<Value>,
    toast: Option<Toast>,
    /// The page a sign-in asks to open (omp's `ui_open_url`: `{url, instructions?}`), until the sign-in ends.
    sign_in: Option<Value>,
    toast_seq: i64,
    /// The number on the chat's stream of the event being applied (`hear`).
    seq: Option<u64>,
    now: Box<dyn Fn() -> i64 + Send>,
}

fn str_of<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// The reply so far with one streaming increment added (the `delta` form of `message_update`), as the web app's
/// `applyDelta` (`apps/ui/src/chat/store.ts`).
fn apply_delta(message: &mut Value, delta: &Value) {
    let kind = str_of(delta, "type").unwrap_or_default();
    match kind {
        "done" | "error" => {
            if let Some(whole) = delta.get(if kind == "done" { "message" } else { "error" }) {
                *message = whole.clone();
            }
            return;
        }
        "start" | "toolcall_delta" => return,
        _ => {}
    }
    let Some(index) = delta.get("contentIndex").and_then(Value::as_u64).map(|index| index as usize) else {
        return;
    };
    let block = message.get("content").and_then(|content| content.get(index)).cloned();
    let of_type = |name: &str| block.as_ref().filter(|block| str_of(block, "type") == Some(name));
    let field = |name: &str, key: &str| of_type(name).and_then(|block| str_of(block, key)).unwrap_or_default().to_owned();
    let increment = str_of(delta, "delta").unwrap_or_default();
    let whole = || delta.get("content").cloned().unwrap_or_else(|| Value::String(String::new()));
    let next = match kind {
        "text_start" => json!({ "type": "text", "text": "" }),
        "text_delta" => json!({ "type": "text", "text": field("text", "text") + increment }),
        "text_end" => {
            let mut next = of_type("text").cloned().unwrap_or_else(|| json!({ "type": "text" }));
            next["text"] = whole();
            next
        }
        "thinking_start" => json!({ "type": "thinking", "thinking": "" }),
        "thinking_delta" => json!({ "type": "thinking", "thinking": field("thinking", "thinking") + increment }),
        "thinking_end" => {
            let mut next = of_type("thinking").cloned().unwrap_or_else(|| json!({ "type": "thinking" }));
            next["thinking"] = whole();
            next
        }
        "image_end" => whole(),
        // The call's id and name come with its end; until then it shows as a call being written.
        "toolcall_start" => json!({ "type": "toolCall", "id": format!("pending-{index}"), "name": "", "arguments": {} }),
        "toolcall_end" => delta.get("toolCall").cloned().unwrap_or(Value::Null),
        _ => return,
    };
    if !message.get("content").is_some_and(Value::is_array) {
        message["content"] = json!([]);
    }
    if let Some(content) = message["content"].as_array_mut() {
        if content.len() <= index {
            content.resize(index + 1, Value::Null);
        }
        content[index] = next;
    }
}

fn is_message(entry: &Value) -> bool {
    str_of(entry, "type") == Some("message")
}

/// A number as JavaScript writes it in a template; absent: None.
fn js_number(value: &Value) -> Option<String> {
    let number = value.as_number()?;
    Some(number.as_i64().map(|whole| whole.to_string()).unwrap_or_else(|| number.to_string()))
}

/// A message's words: its text, or its text blocks one after the other.
fn message_text(message: &Value) -> std::borrow::Cow<'_, str> {
    match &message["content"] {
        Value::String(text) => text.as_str().into(),
        Value::Array(blocks) => blocks.iter().filter_map(|block| str_of(block, "text")).collect::<String>().into(),
        _ => "".into(),
    }
}

/// How many pictures a message has.
fn pictures(message: &Value) -> usize {
    message["content"].as_array().into_iter().flatten().filter(|block| str_of(block, "type") == Some("image")).count()
}

/// Whether something was left out of an entry: a window, and an event, bring it as its closed row shows it.
fn is_cut(entry: &Value) -> bool {
    let message = &entry["message"];
    entry["contentCut"] == true
        || ["outputCut", "detailsCut", "contentCut"].iter().any(|mark| message[*mark] == true)
        || message["content"].as_array().into_iter().flatten()
            .any(|block| block["argsCut"] == true || block["thinkingCut"] == true)
}

/// A message's role and time, which stay the same when the file's copy replaces one shown from its events. A tool's result
/// goes by its call: of two that ended in the same millisecond one was taken for the other, and its step showed no output
/// until the whole turn was over.
fn message_key(entry: &Value) -> Option<String> {
    if !is_message(entry) {
        return None;
    }
    let message = &entry["message"];
    if let Some(call) = str_of(message, "toolCallId") {
        return Some(format!("call:{call}"));
    }
    let time = js_number(message.get("timestamp")?)?;
    Some(format!("{}:{time}", str_of(message, "role").unwrap_or("undefined")))
}

fn time_of(entry: &Value) -> Option<f64> {
    if !is_message(entry) {
        return None;
    }
    entry["message"].get("timestamp")?.as_f64()
}

/// A background job's report on the call that started it, not a tool running now (`isJobFrame`).
fn is_job_frame(partial_result: &Value) -> bool {
    partial_result.get("details").and_then(|details| details.get("async")).is_some_and(Value::is_object)
}

fn approval_payload(value: &Value) -> Option<Value> {
    let path = value["planFilePath"].as_str()?;
    let title = value["title"]
        .as_str()
        .filter(|title| !title.trim().is_empty())
        .map(|title| title.trim().to_owned())
        .unwrap_or_else(|| {
            let local = path.strip_prefix("local://").unwrap_or(path);
            local.strip_suffix("-plan.md").or_else(|| local.strip_suffix(".md")).unwrap_or(local).to_owned()
        });
    Some(json!({ "planFilePath": path, "title": title }))
}

/// The plan a finished call put up for review (`planFilePath`, `title`), with that call's id (`call`): by omp's `propose`
/// tool, by its command in a shell, or by a file written to it.
pub fn proposal_of(call: &str, tool: &str, details: &Value, failed: bool, args: &Value) -> Option<Value> {
    let mut plan = proposed(tool, details, failed, args)?;
    plan["call"] = json!(call);
    Some(plan)
}

fn proposed(tool: &str, details: &Value, failed: bool, args: &Value) -> Option<Value> {
    if tool == "propose" {
        return (!failed).then(|| approval_payload(details)).flatten();
    }
    if tool == "bash" {
        return details["toolCommands"].as_array()?.iter().rev().find_map(|run| {
            (run["tool"] == "propose" && run["mode"] == "execute" && run["exitCode"] == 0)
                .then(|| approval_payload(&run["inner"]))
                .flatten()
        });
    }
    if tool == "write" && !failed && details["xdev"]["tool"] == "propose" {
        return approval_payload(&json!({
            "planFilePath": details["xdev"]["inner"]["planFilePath"],
            "title": args["content"],
        }));
    }
    None
}

fn call_arguments(entries: &[Value], before: usize, id: &str) -> Value {
    entries[..before]
        .iter()
        .rev()
        .find_map(|entry| {
            if !is_message(entry) || str_of(&entry["message"], "role") != Some("assistant") {
                return None;
            }
            entry["message"]["content"].as_array()?.iter().find_map(|block| {
                (str_of(block, "type") == Some("toolCall") && str_of(block, "id") == Some(id))
                    .then(|| block["arguments"].clone())
            })
        })
        .unwrap_or(Value::Null)
}

impl ChatState {
    pub fn new(now: impl Fn() -> i64 + Send + 'static) -> Self {
        ChatState {
            entries: Vec::new(),
            keys: HashSet::new(),
            has_older: false,
            gap: None,
            beyond_window: false,
            stream: None,
            stream_done: false,
            active_tools: Vec::new(),
            jobs: HashMap::new(),
            working: false,
            shell: None,
            excluded: HashSet::new(),
            notices: Vec::new(),
            working_since: 0,
            turns: 0,
            expecting: false,
            whole: HashSet::new(),
            compacting: false,
            retry: None,
            continuing: false,
            paused_at: None,
            toast: None,
            sign_in: None,
            toast_seq: 0,
            seq: None,
            now: Box::new(now),
        }
    }

    /// What the rows are made from now.
    pub fn snapshot(&self) -> Snapshot {
        Snapshot {
            entries: self.entries.clone(),
            stream: self.stream.clone(),
            stream_done: self.stream_done,
            active_tools: self.active_tools.clone(),
            working: self.working,
            shell: self.shell.as_ref().map(|run| (run.method, run.input.clone(), run.exclude_from_context)),
            notices: self.notices.clone(),
            has_older: self.has_older,
            gap: self.gap.clone(),
        }
    }

    /// The last plan still waiting for review in the session-file window, as the web chat store restores it.
    pub fn waiting_proposal(&self) -> Option<Value> {
        for (index, entry) in self.entries.iter().enumerate().rev() {
            if !is_message(entry) {
                continue;
            }
            let message = &entry["message"];
            match str_of(message, "role") {
                Some("user") => return None,
                Some("toolResult") => {
                    let id = str_of(message, "toolCallId").unwrap_or_default();
                    let args = call_arguments(&self.entries, index, id);
                    if let Some(proposal) = proposal_of(
                        id,
                        str_of(message, "toolName").unwrap_or_default(),
                        &message["details"],
                        message["isError"] == true,
                        &args,
                    ) {
                        return Some(proposal);
                    }
                }
                _ => {}
            }
        }
        None
    }

    /// What to read for a call's card to show whole: its result, when the window or the chat's events brought it cut
    /// (`outputCut`, `detailsCut`), and the reply that made it, when its arguments came as its line shows them
    /// (`argsCut`). Nothing once both are whole.
    pub fn cut_parts(&self, call_id: &str) -> Vec<CutResult> {
        let result = self.entries.iter().find(|entry| {
            let message = &entry["message"];
            message["role"] == "toolResult"
                && message["toolCallId"] == call_id
                && (message.get("outputCut").is_some() || message.get("detailsCut").is_some())
        });
        let reply = self.entries.iter().rev().find(|entry| {
            entry["message"]["role"] == "assistant"
                && entry["message"]["content"].as_array().into_iter().flatten().any(|block| {
                    block["type"] == "toolCall" && block["id"] == call_id && block["argsCut"] == true
                })
        });
        let result = result.and_then(|entry| str_of(entry, "id")).map(|id| {
            if id.starts_with(LIVE_ID) { CutResult::Call(call_id.to_owned()) } else { CutResult::Entry(id.to_owned()) }
        });
        let reply = reply.and_then(|entry| str_of(entry, "id")).map(|id| CutResult::Entry(id.to_owned()));
        result.into_iter().chain(reply).collect()
    }

    /// Puts an entry read whole in place of the cut one: the one with its id, or the same call's result the events
    /// brought, which keeps its place and id until the file's window replaces it; false when none is shown.
    pub fn replace_entry(&mut self, mut whole: Value) -> bool {
        let Some(id) = str_of(&whole, "id").map(str::to_owned) else { return false };
        let call = whole["message"]["toolCallId"].clone();
        let shown = self.entries.iter_mut().find(|entry| {
            str_of(entry, "id") == Some(&id)
                || (call.is_string()
                    && entry["message"]["toolCallId"] == call
                    && str_of(entry, "id").is_some_and(|id| id.starts_with(LIVE_ID)))
        });
        match shown {
            Some(entry) => {
                whole["id"] = entry["id"].clone();
                *entry = whole;
                true
            }
            None => false,
        }
    }

    /// The oldest entry shown, to read the next older window from.
    pub fn oldest_id(&self) -> Option<&str> {
        self.entries.first().and_then(|entry| str_of(entry, "id"))
    }

    /// The entries shown, the file's window and what events added since: right after a window is set, that window.
    pub fn window_entries(&self) -> &[Value] {
        &self.entries
    }

    pub fn has_older(&self) -> bool {
        self.has_older
    }

    /// The entries shown that came from the session file (not by events), oldest first.
    pub fn file_entries(&self) -> Vec<&Value> {
        self.entries.iter().filter(|entry| !str_of(entry, "id").is_some_and(|id| id.starts_with(LIVE_ID))).collect()
    }

    /// The newest entry shown from the file: a window read `since` it brings only what the file has after it.
    pub fn newest_file_id(&self) -> Option<String> {
        self.file_entries().last().and_then(|entry| str_of(entry, "id")).map(str::to_owned)
    }

    /// The file's entries after `after` (a window read `since` it), in place of what is shown after it, as `set_window`
    /// with the whole window. False when `after` is no longer shown: read the whole window then.
    pub fn extend_window(&mut self, after: &str, entries: Vec<Value>) -> bool {
        let shown = self.file_entries();
        let Some(at) = shown.iter().position(|entry| str_of(entry, "id") == Some(after)) else { return false };
        let window: Vec<Value> = shown[..=at].iter().map(|entry| (*entry).clone()).chain(entries).collect();
        let has_older = self.has_older;
        self.set_window(window, has_older, true);
        true
    }

    /// Messages came by events since the window was set that it did not hold: the window is read again at a turn's end.
    pub fn beyond_window(&self) -> bool {
        self.beyond_window
    }

    /// A job's latest report, by its call.
    pub fn jobs(&self) -> &HashMap<String, Value> {
        &self.jobs
    }

    /// Replaces the transcript with the newest window of the file; older entries already in front of its first entry
    /// stay. `keep_live`: messages that came by events, newer than every message the window holds and not in it, stay
    /// after it (omp writes the file after its events).
    pub fn set_window(&mut self, mut entries: Vec<Value>, has_older: bool, keep_live: bool) {
        self.keep_whole(&mut entries);
        let live = if keep_live { self.live_after(&entries) } else { Vec::new() };
        let first = entries.first().and_then(|entry| str_of(entry, "id")).map(str::to_owned);
        let at = first.and_then(|first| self.entries.iter().position(|entry| str_of(entry, "id") == Some(&first)));
        let kept: Vec<Value> = match at {
            Some(at) if at > 0 => self.entries[..at].to_vec(),
            _ => Vec::new(),
        };
        let kept_any = !kept.is_empty();
        let blank = self.entries.is_empty();
        self.beyond_window = !live.is_empty();
        self.entries = kept.into_iter().chain(entries).chain(live).collect();
        // What was printed while a chat's messages were still on their way came after them.
        if blank {
            let newest = self.newest();
            for notice in self.notices.iter_mut().filter(|notice| notice.after.as_deref() == Some(rows::FIRST)) {
                notice.after = Some(newest.clone());
            }
        }
        self.keys = self.entries.iter().filter_map(message_key).collect();
        if !kept_any {
            self.has_older = has_older;
        }
        // The gap stays only while something is shown above it.
        if self.gap_at().is_none_or(|at| at == 0) {
            self.gap = None;
        }
        // A reply the file now holds is shown from the file.
        if self.stream.is_some() && self.stream_done {
            self.stream = None;
        }
    }

    /// The newest window of the file when it does not reach back to what is shown: more came since than one window
    /// holds. What is shown of the file stays above it, with a gap between that `fill_gap` closes; the window alone took
    /// its place before, and the reader sat in front of two rows and "Loading earlier messages…" (the owner, Dec 22).
    pub fn set_window_beyond(&mut self, entries: Vec<Value>, has_older: bool, keep_live: bool) {
        let first = entries.first().and_then(|entry| str_of(entry, "id")).map(str::to_owned);
        let shown = first.as_deref().is_some_and(|first| self.entries.iter().any(|entry| str_of(entry, "id") == Some(first)));
        // With a gap open already, only what is below it stays: the newer part.
        let from = self.gap_at().unwrap_or(0);
        let above: Vec<Value> = self.entries[from..]
            .iter()
            .filter(|entry| !str_of(entry, "id").is_some_and(|id| id.starts_with(LIVE_ID)))
            .cloned()
            .collect();
        if first.is_none() || shown || !has_older || above.is_empty() {
            self.set_window(entries, has_older, keep_live);
            return;
        }
        let live = if keep_live { self.live_after(&entries) } else { Vec::new() };
        self.beyond_window = !live.is_empty();
        self.entries = above.into_iter().chain(entries).chain(live).collect();
        self.keys = self.entries.iter().filter_map(message_key).collect();
        self.has_older = self.has_older || from > 0;
        self.gap = first;
        if self.stream.is_some() && self.stream_done {
            self.stream = None;
        }
    }

    /// The entry the next window is read before to close the gap; none when the entries shown follow one another.
    pub fn gap(&self) -> Option<&str> {
        self.gap.as_deref()
    }

    fn gap_at(&self) -> Option<usize> {
        let gap = self.gap.as_deref()?;
        self.entries.iter().position(|entry| str_of(entry, "id") == Some(gap))
    }

    /// A window read before the gap's end goes into it. Once it reaches what is shown above, the two join there; what was
    /// shown after that place and is not in the window belongs to another branch and goes. A window that ends at the
    /// file's start (`!has_older`) without reaching it takes the place of all that was above.
    pub fn fill_gap(&mut self, older: Vec<Value>, has_older: bool) {
        let Some(at) = self.gap_at() else {
            self.gap = None;
            return;
        };
        let below = self.entries.split_off(at);
        let above = std::mem::take(&mut self.entries);
        let known: HashSet<&str> = below.iter().filter_map(|entry| str_of(entry, "id")).collect();
        let older: Vec<Value> =
            older.into_iter().filter(|entry| !str_of(entry, "id").is_some_and(|id| known.contains(id))).collect();
        let place: HashMap<&str, usize> =
            above.iter().enumerate().filter_map(|(at, entry)| Some((str_of(entry, "id")?, at))).collect();
        let joint = older.iter().enumerate().find_map(|(at, entry)| Some((at, *place.get(str_of(entry, "id")?)?)));
        let (above, older) = match joint {
            Some((from, at)) => {
                self.gap = None;
                (above[..at].to_vec(), older[from..].to_vec())
            }
            None if has_older && !older.is_empty() => {
                self.gap = older.first().and_then(|entry| str_of(entry, "id")).map(str::to_owned);
                (above, older)
            }
            None => {
                self.gap = None;
                self.has_older = has_older;
                (Vec::new(), older)
            }
        };
        self.entries = above.into_iter().chain(older).chain(below).collect();
        self.keys = self.entries.iter().filter_map(message_key).collect();
    }

    /// What is above the gap goes: the windows between could not be read, and scrolling up reads them as usual.
    pub fn drop_above_gap(&mut self) {
        if let Some(at) = self.gap_at() {
            self.entries.drain(..at);
            self.keys = self.entries.iter().filter_map(message_key).collect();
            self.has_older = true;
        }
        self.gap = None;
    }

    fn live_after(&self, window: &[Value]) -> Vec<Value> {
        let held: HashSet<String> = window.iter().filter_map(message_key).collect();
        let newest = window.iter().filter_map(time_of).fold(f64::NEG_INFINITY, f64::max);
        self.entries
            .iter()
            .filter(|entry| {
                let live = str_of(entry, "id").is_some_and(|id| id.starts_with(LIVE_ID));
                let key = message_key(entry);
                live && key.is_some_and(|key| !held.contains(&key))
                    && time_of(entry).unwrap_or(f64::NEG_INFINITY) >= newest
            })
            .cloned()
            .collect()
    }

    /// What is shown whole of `entries` stays whole. An opened step, or thinking, went back to its closed row's words at
    /// each turn's end and was read again; and one read between two draws was never seen whole, so nothing asked for it
    /// again and it said "Reading…" for good (Dec 23).
    fn keep_whole(&self, entries: &mut [Value]) {
        if !entries.iter().any(is_cut) {
            return;
        }
        // The file's copy of a message shown from its events has another id.
        let (mut by_id, mut by_name) = (HashMap::new(), HashMap::new());
        for entry in self.entries.iter().filter(|entry| !is_cut(entry)) {
            let Some(id) = str_of(entry, "id") else { continue };
            if !id.starts_with(LIVE_ID) {
                by_id.insert(id, entry);
            } else if let Some(name) = message_key(entry) {
                by_name.insert(name, entry);
            }
        }
        for entry in entries.iter_mut().filter(|entry| is_cut(entry)) {
            let shown = str_of(entry, "id").and_then(|id| by_id.get(id)).or_else(|| by_name.get(&message_key(entry)?));
            if let Some(whole) = shown.map(|shown| (*shown).clone()) {
                let id = entry["id"].take();
                *entry = whole;
                entry["id"] = id;
            }
        }
    }

    /// Adds an older window of the file in front of the transcript.
    pub fn prepend_window(&mut self, older: Vec<Value>, has_older: bool) {
        let shown: HashSet<String> =
            self.entries.iter().filter_map(|entry| str_of(entry, "id").map(str::to_owned)).collect();
        let fresh: Vec<Value> =
            older.into_iter().filter(|entry| !str_of(entry, "id").is_some_and(|id| shown.contains(id))).collect();
        self.keys.extend(fresh.iter().filter_map(message_key));
        self.entries.splice(0..0, fresh);
        self.has_older = has_older;
    }

    /// A long message is shown whole from now on.
    pub fn show_whole(&mut self, key: String) {
        self.whole.insert(key);
    }

    pub fn shows_whole(&self, key: &str) -> bool {
        self.whole.contains(key)
    }

    /// A message that starts a turn went out: the chat works from here on, before omp says so (the web's `sendStarted`).
    pub fn expect_turn(&mut self) {
        if !self.working {
            self.working = true;
            self.expecting = true;
            self.working_since = (self.now)();
        }
    }

    /// The message did not get there, or started no turn.
    pub fn no_turn(&mut self) {
        if self.expecting {
            self.stop_working();
        }
    }

    /// The time of omp's copy of a message of the person's that came after `after` (ms, a message's time), the first of
    /// them when the same words were sent again; none while it is not shown. It has the message's words,
    /// with nothing behind them but what the app and omp add (a picture's marker, a tagged block), or its `images`
    /// pictures when it has no words. One that only begins with the same words is another message: "hi", written while
    /// the link was down, was taken for the "hi there" another device had sent meanwhile, and never went (2026-12-24).
    pub fn copy_of(&self, text: &str, images: usize, after: f64) -> Option<f64> {
        let text = text.trim();
        let copies = self.entries.iter().rev().take(200).filter(|entry| {
            let message = &entry["message"];
            is_message(entry)
                && (str_of(message, "role") == Some("user") || str_of(message, "attribution") == Some("user"))
                && message["timestamp"].as_f64().is_some_and(|time| time > after)
                && message_text(message).trim_start().strip_prefix(text).is_some_and(|rest| {
                    let rest = rest.trim_start();
                    rest.is_empty() || rest.starts_with('<') || rest.starts_with("[Image #")
                })
                && (!text.is_empty() || pictures(message) == images)
        });
        copies.last().and_then(time_of)
    }

    /// The newest message's time (ms, the server's clock).
    pub fn newest_time(&self) -> Option<f64> {
        self.entries.iter().rev().find_map(time_of)
    }

    /// An error of the chat's own as a row under everything, until it is put away: it says how the chat is now.
    pub fn say_error(&mut self, text: String) {
        self.notify_after(None, text, "error");
    }

    fn stop_working(&mut self) {
        self.working = false;
        self.expecting = false;
        self.active_tools.clear();
        self.retry = None;
        self.continuing = false;
    }

    fn notify(&mut self, text: String, level: &str) {
        self.notify_after(Some(self.newest()), text, level);
    }

    fn notify_after(&mut self, after: Option<String>, text: String, level: &str) {
        // The same words again are one row, which one press closes. What a command printed belongs to its place in the chat;
        // a status, a warning or an error said with every turn stands once, where it was said last.
        let same = |notice: &rows::Notice| notice.text == text && notice.level == level;
        let said = if level == "output" {
            self.notices.len().checked_sub(1).filter(|at| same(&self.notices[*at]) && self.notices[*at].after == after)
        } else {
            self.notices.iter().position(same)
        };
        if let Some(at) = said.filter(|at| self.notices[*at].after == after) {
            self.notices[at].seqs.extend(self.seq);
            return;
        }
        let id = self.notices.last().map_or(0, |last| last.id) + 1;
        let mut seqs = said.map_or_else(Vec::new, |at| self.notices.remove(at).seqs);
        seqs.extend(self.seq);
        self.notices.push(rows::Notice { id, text, level: level.to_owned(), after, services: Vec::new(), seqs });
    }

    /// The services this chat started that are shared by themselves: one row for all of them. It comes under what is newest
    /// when one more starts, stays there as one stops, and goes with the last one.
    pub fn set_services(&mut self, services: &[Service]) {
        let shown = self.notices.iter().position(|notice| !notice.services.is_empty());
        let known = |service: &Service| shown.is_some_and(|at| self.notices[at].services.contains(service));
        if let Some(at) = shown.filter(|_| !services.is_empty() && services.iter().all(known)) {
            self.notices[at].text = services::words(services);
            self.notices[at].services = services.to_vec();
            return;
        }
        let id = self.notices.last().map_or(0, |last| last.id) + 1;
        if let Some(at) = shown {
            self.notices.remove(at);
        }
        if !services.is_empty() {
            let (text, after) = (services::words(services), Some(self.newest()));
            self.notices.push(rows::Notice { id, text, level: "info".into(), after, services: services.to_vec(), seqs: Vec::new() });
        }
    }

    /// The notice is the row of the chat's services.
    pub fn is_services(&self, id: i64) -> bool {
        self.notices.iter().any(|notice| notice.id == id && !notice.services.is_empty())
    }

    /// The newest entry's key, the reply being written ahead of it.
    fn newest(&self) -> String {
        let writing = self.stream.as_ref().and_then(rows::key_of_message);
        writing.unwrap_or_else(|| self.entries.last().map_or(rows::FIRST.to_owned(), rows::entry_key))
    }

    /// One of omp's status lines: the toast, unless it is too long for one or on several lines; then a status line
    /// stays a dim row in the chat, as omp's terminal shows it, and a warning or an error a notice to read.
    fn show_toast(&mut self, text: String, tone: &str) {
        if text.encode_utf16().count() > TOAST_MAX_CHARACTERS || text.contains('\n') {
            let level = if matches!(tone, "info" | "success") { "status" } else { tone };
            self.notify(text, level);
            return;
        }
        self.toast_seq += 1;
        self.toast = Some(Toast { id: self.toast_seq, text, tone: tone.to_owned() });
    }

    /// A missing sign-in stays as a row, which offers it (`SignedOutRow.qml`); whether the text says one is missing.
    fn kept_signed_out(&mut self, text: &str) -> bool {
        let missing = signed_out_of(text).is_some();
        if missing {
            self.notify(text.to_owned(), "warning");
        }
        missing
    }

    fn set_compacting(&mut self, compacting: bool) {
        if compacting && !self.compacting && !self.working {
            self.working_since = (self.now)();
        }
        self.compacting = compacting;
    }

    /// The working line's step, most specific first (`#activityLabel`).
    fn activity_label(&self) -> String {
        if self.compacting {
            return "Compacting the chat".into();
        }
        if let Some((attempt, max)) = &self.retry {
            let number = |value: &Value| js_number(value).unwrap_or_else(|| "undefined".into());
            return format!("Retrying, attempt {} of {}", number(attempt), number(max));
        }
        if let Some(tool) = self.active_tools.last() {
            return tool.intent.clone().unwrap_or_else(|| format!("Running {}", tool.name));
        }
        let last = self.stream.as_ref().and_then(|stream| stream.get("content"));
        match last.and_then(Value::as_array).and_then(|content| content.last()).and_then(|part| str_of(part, "type")) {
            Some("thinking") => "Thinking".into(),
            Some("text") => "Writing".into(),
            _ => "Working".into(),
        }
    }

    /// What the line above the message box shows now, and the toast.
    pub fn status(&self) -> Status {
        Status {
            activity: (self.working || self.compacting).then(|| (self.activity_label(), self.working_since)),
            paused_at: self.paused_at.clone(),
            continuing: self.continuing,
            toast: self.toast.clone(),
        }
    }

    /// How many turns have started or ended so far, for `set_state_flags`.
    pub fn turns(&self) -> u64 {
        self.turns
    }

    /// The chat's pause, compaction and work as omp's `get_state` (`read`) told them, for a chat opened, or whose link came
    /// back, in the middle of one (the web's `setState`). Whether omp works counts only when no turn started or ended
    /// since the read was asked (`asked`: `turns` then). Without it a chat whose replay no longer held its turn's start
    /// offered no Stop, and a message sent into it was refused: "omp is still working on something" (Dec 22).
    pub fn set_state_flags(&mut self, read: &Value, asked: u64) {
        self.paused_at = read.get("pausedAt").filter(|at| !at.is_null()).cloned();
        if let Some(compacting) = read["isCompacting"].as_bool() {
            self.set_compacting(compacting);
        }
        if asked != self.turns {
            return;
        }
        match read["isStreaming"].as_bool() {
            Some(true) => self.found_working(),
            // A message still on its way begins a turn yet: the chat goes on saying so.
            Some(false) if !self.expecting => self.stop_working(),
            _ => {}
        }
    }

    /// omp turned out to be in a turn whose start was not seen here: what is sent now steers it.
    pub fn found_working(&mut self) {
        if !self.working {
            self.working = true;
            self.working_since = (self.now)();
        }
        self.expecting = false;
    }

    /// The notice's row goes (its ×). Its events' numbers come back: the server is told, or the next opening brings it
    /// again.
    pub fn dismiss_notice(&mut self, id: i64) -> Vec<u64> {
        let at = self.notices.iter().position(|notice| notice.id == id);
        at.map(|at| self.notices.remove(at).seqs).unwrap_or_default()
    }

    /// Signed in again to the provider rows call by `name`: the notices that said it was missing go, and the toast says
    /// so. Their events' numbers come back, as `dismiss_notice`'s.
    pub fn signed_in(&mut self, name: &str) -> Vec<u64> {
        let said = |notice: &rows::Notice| signed_out_of(&notice.text).is_some_and(|out| out.name == name);
        let gone: Vec<rows::Notice> = self.notices.extract_if(.., |notice| said(notice)).collect();
        self.show_toast(format!("Signed in to {name}."), "success");
        gone.into_iter().flat_map(|notice| notice.seqs).collect()
    }

    /// A `!!` command or `$$` code sent from here: once omp runs it, its row says it is kept out of the model's context
    /// (the web's `expectShell`; omp's own events do not say).
    pub fn expect_shell(&mut self, input: &str) {
        self.excluded.insert(input.to_owned());
    }

    /// The page the running sign-in asks to open, `{url, instructions?}`, or null.
    pub fn sign_in(&self) -> Value {
        self.sign_in.clone().unwrap_or(Value::Null)
    }

    /// The sign-in ended (signed in, refused or failed): its page is not shown any more.
    pub fn clear_sign_in(&mut self) {
        self.sign_in = None;
    }

    /// One of the app's own status lines (the side questions' words, as omp says them): the toast.
    pub fn say(&mut self, text: &str) {
        self.show_toast(text.to_owned(), "info");
    }

    /// The toast's time is up; a newer one stays.
    pub fn dismiss_toast(&mut self, id: i64) {
        if self.toast.as_ref().is_some_and(|toast| toast.id == id) {
            self.toast = None;
        }
    }

    fn set_tool(&mut self, tool: ActiveTool) {
        match self.active_tools.iter_mut().find(|known| known.id == tool.id) {
            Some(known) => *known = tool,
            None => self.active_tools.push(tool),
        }
    }

    /// Applies an event of the chat's stream, `seq` its number there (0 for one the link made itself).
    pub fn hear(&mut self, payload: &Value, seq: u64) {
        self.seq = (seq > 0).then_some(seq);
        self.apply(payload);
        self.seq = None;
    }

    /// Applies one payload of the chat's event stream (`ChatSessionEvent`): an event of omp's, the process's status, or a
    /// `!`/`$` run's. Host requests (dialogs) are answered elsewhere.
    pub fn apply(&mut self, payload: &Value) {
        match str_of(payload, "kind") {
            Some("event") => self.apply_event(&payload["event"]),
            Some("process") => {
                if matches!(str_of(payload, "status"), Some("exited" | "stopped" | "error")) {
                    self.stop_working();
                }
            }
            Some("shell") => self.apply_shell(payload),
            _ => {}
        }
    }

    fn apply_shell(&mut self, payload: &Value) {
        let method = if str_of(payload, "method") == Some("python") { "python" } else { "bash" };
        let input = str_of(payload, "input").unwrap_or_default().to_owned();
        let started_at = payload.get("startedAt").cloned().unwrap_or(Value::Null);
        if str_of(payload, "status") == Some("running") {
            let exclude_from_context = self.excluded.remove(&input);
            self.shell = Some(LiveShell { method, input, started_at, exclude_from_context });
            return;
        }
        let excluded = match &self.shell {
            Some(run) if run.started_at == started_at => run.exclude_from_context,
            _ => self.excluded.remove(&input),
        };
        self.shell = None;
        if let Some(result) = payload.get("result").filter(|result| result.is_object()) {
            self.append_shell_run(method, &input, &started_at, result, excluded);
        }
    }

    /// Adds an ended run as omp records it, unless the transcript read it from the file already.
    fn append_shell_run(&mut self, method: &'static str, input: &str, started_at: &Value, result: &Value, excluded: bool) {
        let role = if method == "bash" { "bashExecution" } else { "pythonExecution" };
        let field = if method == "bash" { "command" } else { "code" };
        let output = str_of(result, "output").unwrap_or_default();
        let start = started_at.as_f64().unwrap_or(f64::INFINITY);
        let saved = self.entries.iter().any(|entry| {
            let message = &entry["message"];
            is_message(entry)
                && str_of(message, "role") == Some(role)
                && str_of(message, field) == Some(input)
                && str_of(message, "output") == Some(output)
                && message.get("timestamp").and_then(Value::as_f64).is_some_and(|time| time >= start)
        });
        if saved {
            return;
        }
        let now = (self.now)();
        let mut message = json!({
            "role": role,
            field: input,
            "output": output,
            "cancelled": result.get("cancelled").cloned().unwrap_or(Value::Bool(false)),
            "truncated": result.get("truncated").cloned().unwrap_or(Value::Bool(false)),
            "excludeFromContext": excluded,
            "timestamp": now,
        });
        if let Some(code) = result.get("exitCode").filter(|code| code.is_number()) {
            message["exitCode"] = code.clone();
        }
        let parent = self.entries.last().and_then(|entry| entry.get("id")).cloned().unwrap_or(Value::Null);
        let id = format!("live-shell-{}", js_number(started_at).unwrap_or_else(|| "undefined".into()));
        self.entries.push(json!({ "type": "message", "id": id, "parentId": parent, "message": message }));
    }

    fn apply_event(&mut self, event: &Value) {
        let role = event.get("message").and_then(|message| str_of(message, "role"));
        match str_of(event, "type").unwrap_or_default() {
            "message_start" => {
                if role == Some("assistant") {
                    self.stream = Some(event["message"].clone());
                    self.stream_done = false;
                }
            }
            "message_update" => {
                if role != Some("assistant") {
                    return;
                }
                // The app asks for increments (`messageUpdates: "delta"`), which the reply so far takes; a whole message
                // (a server that sends one, or another viewer having asked for them) replaces it.
                if event["message"].get("content").is_some() {
                    self.stream = Some(event["message"].clone());
                } else if event.get("messageId").is_some() {
                    if let (Some(stream), Some(delta)) = (self.stream.as_mut(), event.get("assistantMessageEvent")) {
                        apply_delta(stream, delta);
                    }
                }
                self.stream_done = false;
            }
            "message_end" => {
                let id = str_of(event, "messageId").unwrap_or("undefined").to_owned();
                self.append(event["message"].clone(), &id);
                if role == Some("assistant") {
                    self.stream = None;
                    self.stream_done = false;
                }
            }
            "tool_execution_start" => self.set_tool(ActiveTool {
                id: str_of(event, "toolCallId").unwrap_or_default().to_owned(),
                name: str_of(event, "toolName").unwrap_or_default().to_owned(),
                args: event.get("args").cloned().unwrap_or(Value::Null),
                intent: str_of(event, "intent").map(str::to_owned),
                partial: String::new(),
            }),
            "tool_execution_update" => {
                let id = str_of(event, "toolCallId").unwrap_or_default().to_owned();
                let partial = event.get("partialResult").cloned().unwrap_or(Value::Null);
                if let Some(known) = self.active_tools.iter_mut().find(|tool| tool.id == id) {
                    known.partial = partial_text(&partial);
                    return;
                }
                if is_job_frame(&partial) {
                    self.jobs.insert(id, partial);
                    return;
                }
                self.set_tool(ActiveTool {
                    id,
                    name: str_of(event, "toolName").unwrap_or_default().to_owned(),
                    args: event.get("args").cloned().unwrap_or(Value::Null),
                    intent: None,
                    partial: partial_text(&partial),
                });
            }
            "tool_execution_end" => {
                let id = str_of(event, "toolCallId").unwrap_or_default();
                self.active_tools.retain(|tool| tool.id != id);
            }
            "agent_start" => {
                self.turns += 1;
                self.working = true;
                self.continuing = false;
                // A turn shown as begun since Send counts from there.
                if !std::mem::take(&mut self.expecting) {
                    self.working_since = (self.now)();
                }
                let resumed: HashSet<String> = event
                    .get("resumedToolCallIds")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|id| id.as_str().map(str::to_owned))
                    .collect();
                if !resumed.is_empty() {
                    self.drop_replayed(&resumed);
                }
            }
            "agent_end" => {
                self.turns += 1;
                self.stop_working();
                // A turn that goes on by itself (omp's queue or a retry), unless it waits for work in the background.
                self.continuing = event.get("isTerminal") == Some(&Value::Bool(false))
                    && event.get("awaitingAsyncWork") != Some(&Value::Bool(true));
            }
            "auto_compaction_start" => self.set_compacting(true),
            "auto_compaction_end" => self.set_compacting(false),
            "auto_retry_start" => {
                let field = |key: &str| event.get(key).cloned().unwrap_or(Value::Null);
                self.retry = Some((field("attempt"), field("maxAttempts")));
            }
            "auto_retry_end" => {
                self.retry = None;
                if event.get("success") != Some(&Value::Bool(true)) {
                    self.continuing = false;
                }
            }
            "pause_changed" => self.paused_at = event.get("pausedAt").filter(|at| !at.is_null()).cloned(),
            // A sign-in's page to open, with omp's instructions for it.
            "ui_open_url" => {
                let mut page = json!({ "url": str_of(event, "url").unwrap_or_default() });
                if let Some(instructions) = str_of(event, "instructions") {
                    page["instructions"] = json!(instructions);
                }
                self.sign_in = Some(page);
            }
            // An extension's or omp's notification: a toast (a long one stays as a row).
            "ui_notify" => {
                let message = str_of(event, "message").unwrap_or_default();
                if !self.kept_signed_out(message) {
                    let tone = str_of(event, "notifyType").unwrap_or("info").to_owned();
                    self.show_toast(message.to_owned(), &tone);
                }
            }
            "command_output" => {
                let text = str_of(event, "text").unwrap_or_default();
                if text != RETRYING {
                    self.notify(text.to_owned(), "output");
                }
            }
            // omp's out-of-band notices: an error stays in the transcript until dismissed; anything else is a toast,
            // unless it is too long for one.
            "notice" => {
                let message = str_of(event, "message").unwrap_or_default();
                if self.kept_signed_out(message) {
                    return;
                }
                let text = match str_of(event, "source").filter(|source| !source.is_empty()) {
                    Some(source) => format!("{source}: {message}"),
                    None => message.to_owned(),
                };
                match str_of(event, "level").unwrap_or("info") {
                    "error" => self.notify(text, "error"),
                    level => {
                        let level = level.to_owned();
                        self.show_toast(text, &level);
                    }
                }
            }
            _ => {}
        }
    }

    /// Adds a finished message from the events, unless the transcript holds it already (read from the file), or it is
    /// from before what is shown (the older windows bring it, in its place).
    fn append(&mut self, message: Value, message_id: &str) {
        let time = message.get("timestamp").and_then(js_number).unwrap_or_else(|| (self.now)().to_string());
        let parent = self.entries.last().and_then(|entry| entry.get("id")).cloned().unwrap_or(Value::Null);
        let entry = json!({
            "type": "message",
            "id": format!("{LIVE_ID}{message_id}-{time}"),
            "parentId": parent,
            "message": message,
        });
        if let Some(key) = message_key(&entry) {
            if self.keys.contains(&key) {
                return;
            }
            let at = entry["message"].get("timestamp").and_then(Value::as_f64).unwrap_or(f64::INFINITY);
            let oldest = self.entries.iter().find_map(time_of).unwrap_or(f64::NEG_INFINITY);
            if self.has_older && at < oldest {
                return;
            }
            self.keys.insert(key);
        }
        self.entries.push(entry);
        self.beyond_window = true;
    }

    /// What omp drops when it retries a tool batch: after the reply that made the calls, their results and the stop
    /// that followed them (a reply without calls of its own that was stopped or failed).
    fn drop_replayed(&mut self, calls: &HashSet<String>) {
        let makes_call = |entry: &Value| {
            is_message(entry)
                && str_of(&entry["message"], "role") == Some("assistant")
                && entry["message"]["content"].as_array().is_some_and(|blocks| {
                    blocks.iter().any(|block| {
                        str_of(block, "type") == Some("toolCall") && str_of(block, "id").is_some_and(|id| calls.contains(id))
                    })
                })
        };
        let Some(anchor) = self.entries.iter().rposition(makes_call) else { return };
        let dropped = |entry: &Value| {
            if !is_message(entry) {
                return false;
            }
            let message = &entry["message"];
            match str_of(message, "role") {
                Some("toolResult") => str_of(message, "toolCallId").is_some_and(|id| calls.contains(id)),
                Some("assistant") => {
                    matches!(str_of(message, "stopReason"), Some("aborted" | "error"))
                        && !message["content"]
                            .as_array()
                            .is_some_and(|blocks| blocks.iter().any(|block| str_of(block, "type") == Some("toolCall")))
                }
                _ => false,
            }
        };
        let before = self.entries.len();
        let mut index = 0;
        let mut gone = Vec::new();
        self.entries.retain(|entry| {
            let keep = index <= anchor || !dropped(entry);
            if !keep {
                gone.extend(message_key(entry));
            }
            index += 1;
            keep
        });
        if self.entries.len() != before {
            for key in gone {
                self.keys.remove(&key);
            }
        }
    }
}
