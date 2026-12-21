//! A chat as the transcript shows it, kept as the web app's `ChatStore` keeps it (`apps/ui/src/chat/store.ts`), for
//! the part that makes its rows: the file's window of entries (older windows added in front), and the server's events
//! (a reply being written, its messages as they end, the tools running, whether omp works, a `!`/`$` run, the notices
//! that stay as rows); and its status, for the line above the message box and the toast (`status`: the step omp is
//! on and since when, the pause, whether the turn goes on by itself, omp's last status line). `tests/chat.rs` holds it
//! to what the web app's own store shows for the same events (`tests/fixtures/events.ts`). The chat's model, queue,
//! subagents and plan are not here: other parts follow them.

use crate::rows::{partial_text, ActiveTool, Snapshot};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// The start of the id of a message shown from its events, before the file's window holds it.
const LIVE_ID: &str = "live-";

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
    beyond_window: bool,
    stream: Option<Value>,
    stream_done: bool,
    /// In the order omp started them; a tool updated keeps its place (as a JavaScript `Map`).
    active_tools: Vec<ActiveTool>,
    /// A background job's latest report, by the call that started it (its card shows it).
    jobs: HashMap<String, Value>,
    working: bool,
    shell: Option<LiveShell>,
    /// Commands and code sent with `!!` or `$$` from here, until omp starts them.
    excluded: HashSet<String>,
    notices: Vec<(i64, String, String)>,
    /// When the turn (or a compaction while idle) started.
    working_since: i64,
    compacting: bool,
    /// omp retries a failed request: its attempt and how many it makes.
    retry: Option<(Value, Value)>,
    continuing: bool,
    paused_at: Option<Value>,
    toast: Option<Toast>,
    /// The page a sign-in asks to open (omp's `ui_open_url`: `{url, instructions?}`), until the sign-in ends.
    sign_in: Option<Value>,
    toast_seq: i64,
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

/// A message's role and time, which stay the same when the file's copy replaces one shown from its events.
fn message_key(entry: &Value) -> Option<String> {
    if !is_message(entry) {
        return None;
    }
    let message = &entry["message"];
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

fn proposal_of(tool: &str, details: &Value, failed: bool, args: &Value) -> Option<Value> {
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
            compacting: false,
            retry: None,
            continuing: false,
            paused_at: None,
            toast: None,
            sign_in: None,
            toast_seq: 0,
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

    /// The file entry of a call's result that the window brought cut (`outputCut`, `detailsCut`): an opened card reads
    /// it whole. None once it is whole, or for a call without a saved result.
    pub fn cut_result_entry(&self, call_id: &str) -> Option<String> {
        self.entries
            .iter()
            .find(|entry| {
                let message = &entry["message"];
                message["role"] == "toolResult"
                    && message["toolCallId"] == call_id
                    && (message.get("outputCut").is_some() || message.get("detailsCut").is_some())
            })
            .and_then(|entry| entry["id"].as_str().map(str::to_owned))
    }

    /// Puts a file entry read whole in place of the one with its id the window brought; false when none is shown.
    pub fn replace_entry(&mut self, whole: Value) -> bool {
        let Some(id) = whole["id"].as_str() else { return false };
        match self.entries.iter_mut().find(|entry| entry["id"] == id) {
            Some(entry) => {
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
    pub fn set_window(&mut self, entries: Vec<Value>, has_older: bool, keep_live: bool) {
        let live = if keep_live { self.live_after(&entries) } else { Vec::new() };
        let first = entries.first().and_then(|entry| str_of(entry, "id")).map(str::to_owned);
        let at = first.and_then(|first| self.entries.iter().position(|entry| str_of(entry, "id") == Some(&first)));
        let kept: Vec<Value> = match at {
            Some(at) if at > 0 => self.entries[..at].to_vec(),
            _ => Vec::new(),
        };
        let kept_any = !kept.is_empty();
        self.beyond_window = !live.is_empty();
        self.entries = kept.into_iter().chain(entries).chain(live).collect();
        self.keys = self.entries.iter().filter_map(message_key).collect();
        if !kept_any {
            self.has_older = has_older;
        }
        // A reply the file now holds is shown from the file.
        if self.stream.is_some() && self.stream_done {
            self.stream = None;
        }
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
                    && time_of(entry).unwrap_or(f64::NEG_INFINITY) > newest
            })
            .cloned()
            .collect()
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

    fn stop_working(&mut self) {
        self.working = false;
        self.active_tools.clear();
        self.retry = None;
        self.continuing = false;
    }

    fn notify(&mut self, text: String, level: &str) {
        let id = self.notices.last().map_or(0, |(id, _, _)| *id) + 1;
        self.notices.push((id, text, level.to_owned()));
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

    /// The chat's pause and compaction as omp's `get_state` read them, for a chat opened while paused or compacting.
    pub fn set_state_flags(&mut self, paused_at: Option<Value>, compacting: Option<bool>) {
        self.paused_at = paused_at.filter(|at| !at.is_null());
        if let Some(compacting) = compacting {
            self.set_compacting(compacting);
        }
    }

    /// The notice's row goes (its ×).
    pub fn dismiss_notice(&mut self, id: i64) {
        self.notices.retain(|(notice, _, _)| *notice != id);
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
                self.working = true;
                self.continuing = false;
                self.working_since = (self.now)();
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
                let tone = str_of(event, "notifyType").unwrap_or("info").to_owned();
                self.show_toast(str_of(event, "message").unwrap_or_default().to_owned(), &tone);
            }
            "command_output" => self.notify(str_of(event, "text").unwrap_or_default().to_owned(), "output"),
            // omp's out-of-band notices: an error stays in the transcript until dismissed; anything else is a toast,
            // unless it is too long for one.
            "notice" => {
                let message = str_of(event, "message").unwrap_or_default();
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
