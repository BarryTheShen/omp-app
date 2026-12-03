//! A chat as the transcript shows it, kept as the web app's `ChatStore` keeps it (`apps/ui/src/chat/store.ts`), for
//! the part that makes its rows: the file's window of entries (older windows added in front), and the server's events
//! (a reply being written, its messages as they end, the tools running, whether omp works, a `!`/`$` run, the notices
//! that stay as rows). `tests/chat.rs` holds it to what the web app's own store shows for the same events
//! (`tests/fixtures/events.ts`). The chat's model, queue, subagents, toasts and plan are not here: other parts follow
//! them.

use crate::rows::{partial_text, ActiveTool, Snapshot};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// The start of the id of a message shown from its events, before the file's window holds it.
const LIVE_ID: &str = "live-";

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
    now: Box<dyn Fn() -> i64 + Send>,
}

fn str_of<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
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

    /// The oldest entry shown, to read the next older window from.
    pub fn oldest_id(&self) -> Option<&str> {
        self.entries.first().and_then(|entry| str_of(entry, "id"))
    }

    pub fn has_older(&self) -> bool {
        self.has_older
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
    }

    fn notify(&mut self, text: String, level: &str) {
        let id = self.notices.last().map_or(0, |(id, _, _)| *id) + 1;
        self.notices.push((id, text, level.to_owned()));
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
                // The app asks for whole messages (`messageUpdates: "full"`); a delta it did not ask for is left.
                if event["message"].get("content").is_some() {
                    self.stream = Some(event["message"].clone());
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
            "agent_end" => self.stop_working(),
            "command_output" => self.notify(str_of(event, "text").unwrap_or_default().to_owned(), "output"),
            "notice" => {
                if str_of(event, "level") == Some("error") {
                    let message = str_of(event, "message").unwrap_or_default();
                    let text = match str_of(event, "source").filter(|source| !source.is_empty()) {
                        Some(source) => format!("{source}: {message}"),
                        None => message.to_owned(),
                    };
                    self.notify(text, "error");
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
