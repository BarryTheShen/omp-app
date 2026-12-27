//! The transcript's rows, as the web app makes them (`apps/ui/src/chat/rows.ts`), function for function, so the two
//! apps show the same rows, tool groups and keys for the same chat: `build_rows` (the entries, then what a turn shows
//! live), `group_tool_runs` (each run of two or more tool calls as one group, crossing replies) and `working_in_group`.
//! `tests/rows.rs` holds them to rows the web app's own code made (`tests/fixtures/rows.ts`). A change to `rows.ts` is
//! made here too, and the fixture written again.
//!
//! Entries are kept as JSON (`serde_json::Value`): they are omp's session entries, read as the web app reads them, with
//! fields it does not know left as they are.

use crate::services::Service;
use crate::signed_out::signed_out_of;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// A `!` (bash) or `$` (Python) run: the command, what it printed and how it ended; `running` while omp runs it.
#[derive(Debug, Clone, PartialEq)]
pub struct ShellRun {
    pub method: &'static str,
    pub input: String,
    pub output: String,
    pub exit_code: Option<i64>,
    pub cancelled: bool,
    pub truncated: bool,
    pub exclude_from_context: bool,
    pub running: bool,
    /// The entry whose output the window brought cut to its head and tail: read whole for "Show all output".
    pub cut_entry: Option<String>,
}

/// A command's output without its terminal colour and cursor codes (the web's `ANSI`: `ESC [ … letter`).
fn without_codes(output: &str) -> String {
    let mut parts = output.split("\u{1b}[");
    let mut text = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        // Its numbers and marks, then the one character that ends it.
        match part.find(|c: char| !(' '..='?').contains(&c)) {
            Some(end) if ('@'..='~').contains(&part[end..].chars().next().unwrap_or(' ')) => text.push_str(&part[end + 1..]),
            _ => {
                text.push_str("\u{1b}[");
                text.push_str(part);
            }
        }
    }
    text
}

/// A tool omp runs now (`ActiveTool`), with what it has printed so far (`partial`: its last `partialResult` as text,
/// as the web's `messageText` reads it, the end kept when it is long).
#[derive(Debug, Clone, PartialEq)]
pub struct ActiveTool {
    pub id: String,
    pub name: String,
    pub args: Value,
    pub intent: Option<String>,
    pub partial: String,
}

/// The most of a running tool's output kept, from its end; the card shows the last 2048 characters.
const PARTIAL_MAX: usize = 4096;

/// A tool's `partialResult` as text (the web's `messageText`): a string; text and thinking blocks joined by lines; an
/// object's `text` or its `content`. Only its last `PARTIAL_MAX` characters are kept.
pub fn partial_text(partial: &Value) -> String {
    fn text(value: &Value) -> String {
        match value {
            Value::String(text) => text.clone(),
            Value::Array(blocks) => blocks
                .iter()
                .filter_map(|block| match block {
                    Value::String(text) => Some(text.clone()),
                    Value::Object(_) => block["text"].as_str().or_else(|| block["thinking"].as_str()).map(str::to_owned),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("\n"),
            Value::Object(map) => match map.get("text").and_then(Value::as_str) {
                Some(text) => text.to_owned(),
                None => map.get("content").map(text).unwrap_or_default(),
            },
            _ => String::new(),
        }
    }
    let whole = text(partial);
    let count = whole.chars().count();
    if count <= PARTIAL_MAX {
        return whole;
    }
    whole.chars().skip(count - PARTIAL_MAX).collect()
}

/// One thing a group of tool calls holds, in order: a call, the thinking between calls, or a line leading into one.
#[derive(Debug, Clone, PartialEq)]
pub enum GroupItem {
    Call { id: String, name: String, intent: Option<String>, args: Value, pending: bool },
    /// `cut`: the entry to read for the text, when the window left it out (`thinkingCut`).
    Thinking { key: String, text: String, redacted: bool, cut: Option<String> },
    Lead { key: String, text: String },
}

/// One item of the transcript list.
#[derive(Debug, Clone, PartialEq)]
pub enum Row {
    Entry { key: String, entry: Value },
    /// `tries`: how many times it failed so, one try after the other (`fold_tries`).
    Failure { key: String, error: String, latest: bool, tries: usize },
    Stream { key: String, message: Value, pending: bool },
    Tools { key: String, tools: Vec<ActiveTool>, first: bool },
    Working { key: String },
    Shell { key: String, run: ShellRun },
    Notice { key: String, id: i64, text: String, level: String, services: Vec<Service> },
    /// Entries of the file still on their way, between what this computer kept and the newest window.
    Gap { key: String },
    ToolGroup { key: String, items: Vec<GroupItem>, busy: bool },
}

impl Row {
    pub fn key(&self) -> &str {
        match self {
            Row::Entry { key, .. }
            | Row::Failure { key, .. }
            | Row::Stream { key, .. }
            | Row::Tools { key, .. }
            | Row::Working { key }
            | Row::Gap { key }
            | Row::Shell { key, .. }
            | Row::Notice { key, .. }
            | Row::ToolGroup { key, .. } => key,
        }
    }
}

/// What a command printed, or something that explains the chat (`ChatNotice`).
#[derive(Debug, Clone, Default)]
pub struct Notice {
    pub id: i64,
    pub text: String,
    pub level: String,
    /// The entry it came after (`entry_key`; `FIRST` before any), whose row it stays under as the chat goes on. None: at
    /// the end, for what the app says of the chat as it is now.
    pub after: Option<String>,
    /// The services this chat started that are shared by themselves, all in one row, the newest last.
    pub services: Vec<Service>,
    /// The numbers its events have on the chat's stream, one for each time it was said; none for the app's own.
    pub seqs: Vec<u64>,
}

/// The place of a notice that came before anything was said (`Notice::after`): ahead of the first entry.
pub const FIRST: &str = "";

/// What the rows are made from: the chat's entries and what its turn shows live (`ChatSnapshot`'s parts).
#[derive(Debug, Clone, Default)]
pub struct Snapshot {
    pub entries: Vec<Value>,
    pub stream: Option<Value>,
    pub stream_done: bool,
    /// In the order omp started them.
    pub active_tools: Vec<ActiveTool>,
    pub working: bool,
    /// A `!` or `$` run omp runs now: its method, input and whether it is kept out of the context.
    pub shell: Option<(&'static str, String, bool)>,
    pub notices: Vec<Notice>,
    pub has_older: bool,
    /// The entry above which some of the file is not here yet (`ChatState::gap`): a line says so there.
    pub gap: Option<String>,
}

/// The longest one-line text that reads as leading into the next call.
const LEAD_IN_MAX: usize = 200;
const SILENT_ABORT_MARKER: &str = "__omp.silent_abort__";
const SILENT_ABORT_FLAG: i64 = 0x0200_0000;

/// A one-line text ending in a colon, short: what the model says it does next.
pub fn is_lead_in(text: &str) -> bool {
    let line = text.trim();
    // JavaScript counts UTF-16 units; the limit is far from where the two counts differ in practice.
    let length = line.encode_utf16().count();
    length > 0 && length < LEAD_IN_MAX && line.ends_with(':') && !line.contains('\n')
}

fn str_of<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

fn role(entry: &Value) -> Option<&str> {
    if str_of(entry, "type") != Some("message") {
        return None;
    }
    entry.get("message").and_then(|message| str_of(message, "role"))
}

fn content(message: &Value) -> &[Value] {
    message.get("content").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// A number as JavaScript writes it in a template: an integer without a fraction; absent is "undefined".
fn js_number(value: Option<&Value>) -> String {
    match value {
        Some(Value::Number(number)) => match number.as_i64() {
            Some(whole) => whole.to_string(),
            None => number.as_f64().map(|f| f.to_string()).unwrap_or_default(),
        },
        _ => "undefined".into(),
    }
}

fn silent_abort(message: &Value) -> bool {
    let error_id = message.get("errorId").and_then(Value::as_i64).unwrap_or(0);
    str_of(message, "errorMessage") == Some(SILENT_ABORT_MARKER) || error_id & SILENT_ABORT_FLAG != 0
}

/// A `!` or `$` run omp saved in the session (its `bashExecution` and `pythonExecution` messages).
fn saved_shell_run(entry: &Value) -> Option<ShellRun> {
    let message = entry.get("message")?;
    let method = match role(entry)? {
        "bashExecution" => "bash",
        "pythonExecution" => "python",
        _ => return None,
    };
    let input = if method == "bash" { str_of(message, "command") } else { str_of(message, "code") };
    Some(ShellRun {
        method,
        input: input.unwrap_or_default().to_owned(),
        output: without_codes(str_of(message, "output").unwrap_or_default()),
        cut_entry: (message.get("outputCut") == Some(&Value::Bool(true))).then(|| str_of(entry, "id").map(str::to_owned)).flatten(),
        exit_code: message.get("exitCode").and_then(Value::as_f64).map(|code| code as i64),
        cancelled: message.get("cancelled") == Some(&Value::Bool(true)),
        truncated: message.get("truncated") == Some(&Value::Bool(true)),
        exclude_from_context: message.get("excludeFromContext") == Some(&Value::Bool(true)),
        running: false,
    })
}

/// Whether a reply holds nothing to read: one that failed before its first word comes with an empty text in it.
fn said_nothing(message: &Value) -> bool {
    content(message)
        .iter()
        .all(|block| str_of(block, "type") == Some("text") && str_of(block, "text").unwrap_or_default().trim().is_empty())
}

/// A reply that ended in an error, with what omp said about it, and whether it held nothing.
fn failure(entry: &Value) -> Option<(String, bool)> {
    if role(entry)? != "assistant" {
        return None;
    }
    let message = &entry["message"];
    if str_of(message, "stopReason") != Some("error") {
        return None;
    }
    let error = str_of(message, "errorMessage").map(str::trim).unwrap_or_default();
    let error = if error.is_empty() { "The request failed.".to_owned() } else { error.to_owned() };
    Some((error, said_nothing(message)))
}

/// Whether the transcript draws anything for the entry: tool results show inside their call's card.
pub fn drawn(entry: &Value) -> bool {
    match str_of(entry, "type") {
        Some("message") => {
            if failure(entry).is_some_and(|(_, empty)| empty) {
                return false;
            }
            let message = &entry["message"];
            match str_of(message, "role") {
                Some("custom") => message.get("display") == Some(&Value::Bool(true)),
                Some("assistant") => !said_nothing(message) || !silent_abort(message),
                Some("user") => true,
                _ => false,
            }
        }
        Some("custom_message") => {
            str_of(entry, "customType") == Some("collab-prompt") || entry.get("display") == Some(&Value::Bool(true))
        }
        Some("compaction" | "branch_summary" | "model_change" | "thinking_level_change") => true,
        _ => false,
    }
}

/// A key that stays the same when a message first shown live is read back from the file under omp's own entry id.
pub fn entry_key(entry: &Value) -> String {
    let message = (str_of(entry, "type") == Some("message")).then(|| key_of_message(&entry["message"])).flatten();
    message.unwrap_or_else(|| str_of(entry, "id").unwrap_or_default().to_owned())
}

/// A message's role and time: its entry's key, which the reply being written has before it is one. A tool's result goes by
/// its call: two may end in the same millisecond.
pub fn key_of_message(message: &Value) -> Option<String> {
    if let Some(call) = str_of(message, "toolCallId") {
        return Some(format!("m:{}:{call}", str_of(message, "role").unwrap_or("undefined")));
    }
    match message.get("timestamp") {
        Some(Value::Null) | None => None,
        timestamp => Some(format!("m:{}:{}", str_of(message, "role").unwrap_or("undefined"), js_number(timestamp))),
    }
}

pub fn build_rows(snapshot: &Snapshot) -> Vec<Row> {
    let mut rows = Vec::new();
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut committed_calls: HashSet<String> = HashSet::new();
    let mut last_failure: Option<usize> = None;
    // The model and thinking level a chat starts with are its settings, not changes: drawn from its first message on.
    let mut started = snapshot.has_older;
    // The notices, each after the entry it came after.
    let mut placed: HashSet<i64> = HashSet::new();
    let mut place = |rows: &mut Vec<Row>, key: Option<&str>| {
        for notice in &snapshot.notices {
            if (key.is_none() || notice.after.as_deref() == key) && placed.insert(notice.id) {
                let (id, text, level) = (notice.id, notice.text.clone(), notice.level.clone());
                rows.push(Row::Notice { key: format!("notice:{id}"), id, text, level, services: notice.services.clone() });
            }
        }
    };
    if !snapshot.entries.is_empty() {
        place(&mut rows, Some(FIRST));
    }
    for entry in &snapshot.entries {
        let kind = str_of(entry, "type");
        if snapshot.gap.is_some() && snapshot.gap.as_deref() == str_of(entry, "id") {
            rows.push(Row::Gap { key: "gap".into() });
        }
        if kind == Some("message") {
            started = true;
        }
        let base = entry_key(entry);
        if !started && matches!(kind, Some("model_change" | "thinking_level_change")) {
            place(&mut rows, Some(&base));
            continue;
        }
        let role = role(entry);
        if role == Some("assistant") {
            for block in content(&entry["message"]) {
                if str_of(block, "type") == Some("toolCall") {
                    committed_calls.insert(str_of(block, "id").unwrap_or_default().to_owned());
                }
            }
        }
        let failed = failure(entry);
        if role == Some("user") || (role == Some("assistant") && failed.is_none()) {
            last_failure = None;
        }
        if let Some(run) = saved_shell_run(entry) {
            rows.push(Row::Shell { key: base.clone(), run });
            place(&mut rows, Some(&base));
            continue;
        }
        if drawn(entry) {
            let count = seen.entry(base.clone()).or_insert(0);
            let key = if *count == 0 { base.clone() } else { format!("{base}#{count}") };
            *count += 1;
            rows.push(Row::Entry { key, entry: entry.clone() });
        }
        if let Some((error, _)) = failed {
            last_failure = Some(rows.len());
            rows.push(Row::Failure { key: format!("{base}:failure"), error, latest: false, tries: 1 });
        }
        place(&mut rows, Some(&base));
    }
    let stream = snapshot.stream.as_ref();
    // Which provider the chat's last word says is signed out.
    let mut missing = None;
    if let Some(at) = last_failure.filter(|_| !snapshot.working && stream.is_none()) {
        if let Some(Row::Failure { latest, error, .. }) = rows.get_mut(at) {
            *latest = true;
            missing = signed_out_of(error);
        }
    }
    if let Some(message) = stream {
        rows.push(Row::Stream {
            key: live_key(message),
            message: message.clone(),
            pending: !snapshot.stream_done,
        });
    }
    let in_stream = |id: &str| {
        stream.is_some_and(|message| {
            content(message)
                .iter()
                .any(|block| str_of(block, "type") == Some("toolCall") && str_of(block, "id") == Some(id))
        })
    };
    let tools: Vec<ActiveTool> = snapshot
        .active_tools
        .iter()
        .filter(|tool| !committed_calls.contains(&tool.id) && !in_stream(&tool.id))
        .cloned()
        .collect();
    if let Some(first) = tools.first() {
        rows.push(Row::Tools { key: format!("live:tools:{}", first.id), tools, first: stream.is_none() });
    }
    if snapshot.working && stream.is_none() && snapshot.active_tools.is_empty() {
        rows.push(Row::Working { key: "live:working".into() });
    }
    if let Some((method, input, exclude_from_context)) = &snapshot.shell {
        rows.push(Row::Shell {
            key: "live:shell".into(),
            run: ShellRun {
                method,
                input: input.clone(),
                output: String::new(),
                exit_code: None,
                cancelled: false,
                truncated: false,
                exclude_from_context: *exclude_from_context,
                running: true,
                cut_entry: None,
            },
        });
    }
    place(&mut rows, None);
    // Said once: the notices that say the same as the last word go (a chat that stopped for it is told again as it opens).
    if let Some(missing) = missing {
        let same = |text: &str| signed_out_of(text).is_some_and(|out| out.name == missing.name);
        rows.retain(|row| !matches!(row, Row::Notice { text, .. } if same(text)));
    }
    fold_tries(&mut rows);
    rows
}

/// A request that failed again as it was tried again, with nothing said between, is one row that counts: a chat whose
/// sign-in had ended got a row for every try (Dec 24). It keeps the first's key, so its view stays, and says what failed
/// last.
fn fold_tries(rows: &mut Vec<Row>) {
    rows.dedup_by(|again, first| match (again, first) {
        (
            Row::Failure { error: said, latest: last, tries: more, .. },
            Row::Failure { error, latest, tries, .. },
        ) => {
            *error = std::mem::take(said);
            *latest = *last;
            *tries += *more;
            true
        }
        _ => false,
    });
}

/// A piece of the list as grouping sees it: a row it leaves whole, or one block of a reply (or one running tool).
enum Piece {
    Whole(usize),
    Part { source: usize, index: usize, item: Option<GroupItem> },
}

/// The item a reply's block is in a group, or None when it breaks one.
fn block_item(block: &Value, key: String, pending: bool, settled: bool, entry: Option<&str>) -> Option<GroupItem> {
    match str_of(block, "type")? {
        "toolCall" => Some(GroupItem::Call {
            id: str_of(block, "id").unwrap_or_default().to_owned(),
            name: str_of(block, "name").unwrap_or_default().to_owned(),
            intent: str_of(block, "intent").map(str::to_owned),
            args: block.get("arguments").cloned().unwrap_or(Value::Null),
            pending,
        }),
        "thinking" => Some(GroupItem::Thinking {
            key,
            text: str_of(block, "thinking").unwrap_or_default().to_owned(),
            redacted: false,
            cut: entry.filter(|_| block["thinkingCut"] == true).map(str::to_owned),
        }),
        "redactedThinking" => Some(GroupItem::Thinking { key, text: String::new(), redacted: true, cut: None }),
        "text" => {
            let text = str_of(block, "text").unwrap_or_default();
            (settled && is_lead_in(text)).then(|| GroupItem::Lead { key, text: text.trim().to_owned() })
        }
        _ => None,
    }
}

/// The reply a row draws, when its blocks may go in a group; a reply that failed or was stopped stays whole.
fn reply_of(row: &Row) -> Option<(&Value, bool)> {
    match row {
        Row::Stream { message, pending, .. } => Some((message, *pending)),
        Row::Entry { entry, .. } if role(entry) == Some("assistant") => {
            let message = &entry["message"];
            match str_of(message, "stopReason") {
                Some("error" | "aborted") => None,
                _ => Some((message, false)),
            }
        }
        _ => None,
    }
}

fn pieces_of(at: usize, row: &Row) -> Vec<Piece> {
    if let Row::Tools { tools, .. } = row {
        return tools
            .iter()
            .enumerate()
            .map(|(index, tool)| Piece::Part {
                source: at,
                index,
                item: Some(GroupItem::Call {
                    id: tool.id.clone(),
                    name: tool.name.clone(),
                    intent: tool.intent.clone(),
                    args: tool.args.clone(),
                    pending: true,
                }),
            })
            .collect();
    }
    let mut pieces = Vec::new();
    if let Some((message, pending)) = reply_of(row) {
        let blocks = content(message);
        for (index, block) in blocks.iter().enumerate() {
            // A blank text block draws nothing; it neither breaks a run nor needs a row.
            if str_of(block, "type") == Some("text") && str_of(block, "text").unwrap_or_default().trim().is_empty() {
                continue;
            }
            let settled = !pending || index + 1 < blocks.len();
            let entry = if let Row::Entry { entry, .. } = row { str_of(entry, "id") } else { None };
            let item = block_item(block, format!("{}:{index}", row.key()), pending, settled, entry);
            pieces.push(Piece::Part { source: at, index, item });
        }
    }
    if pieces.is_empty() {
        vec![Piece::Whole(at)]
    } else {
        pieces
    }
}

/// A row drawing only some of its source's blocks (or running tools), under a key of its own past the first.
fn part_row(source: &Row, indices: &[usize], key: String) -> Row {
    let keep = |items: &[Value]| -> Vec<Value> { indices.iter().filter_map(|&at| items.get(at).cloned()).collect() };
    match source {
        Row::Tools { tools, first, .. } => Row::Tools {
            key,
            tools: indices.iter().filter_map(|&at| tools.get(at).cloned()).collect(),
            first: *first,
        },
        Row::Stream { message, pending, .. } => {
            let mut message = message.clone();
            message["content"] = Value::Array(keep(content(&message)));
            Row::Stream { key, message, pending: *pending }
        }
        Row::Entry { entry, .. } => {
            let mut entry = entry.clone();
            let kept = keep(content(&entry["message"]));
            entry["message"]["content"] = Value::Array(kept);
            Row::Entry { key, entry }
        }
        other => other.clone(),
    }
}

/// The transcript with each run of tool calls drawn as one group: two calls or more with no text, message or notice
/// between them (thinking may sit inside). `keys` (call id → group key, kept by the caller across draws) keeps a
/// group's key while it grows at either end; a new group takes its first call's id.
pub fn group_tool_runs(rows: Vec<Row>, keys: &mut HashMap<String, String>) -> Vec<Row> {
    let pieces: Vec<Piece> = rows.iter().enumerate().flat_map(|(at, row)| pieces_of(at, row)).collect();
    let item_at = |at: usize| match pieces.get(at) {
        Some(Piece::Part { item: Some(item), .. }) => Some(item),
        _ => None,
    };
    let mut grouped: HashSet<usize> = HashSet::new();
    let mut start = 0;
    for at in 0..=pieces.len() {
        if item_at(at).is_some() {
            continue;
        }
        let calls = (start..at).filter(|&i| matches!(item_at(i), Some(GroupItem::Call { .. }))).count();
        if calls >= 2 {
            grouped.extend(start..at);
        }
        start = at + 1;
    }
    if grouped.is_empty() {
        return rows;
    }
    let split: HashSet<usize> = grouped
        .iter()
        .filter_map(|&at| match &pieces[at] {
            Piece::Part { source, .. } => Some(*source),
            Piece::Whole(_) => None,
        })
        .collect();

    let mut out: Vec<Row> = Vec::new();
    let mut parts_made: HashMap<usize, usize> = HashMap::new();
    let mut part: Option<(usize, Vec<usize>)> = None;
    let mut group: Vec<GroupItem> = Vec::new();
    let mut used: HashSet<String> = HashSet::new();
    let mut live = false;

    let flush_part = |part: &mut Option<(usize, Vec<usize>)>, out: &mut Vec<Row>, parts_made: &mut HashMap<usize, usize>| {
        let Some((source, indices)) = part.take() else { return };
        if !split.contains(&source) {
            out.push(rows[source].clone());
            return;
        }
        let made = parts_made.entry(source).or_insert(0);
        let key = if *made == 0 { rows[source].key().to_owned() } else { format!("{}:p{made}", rows[source].key()) };
        *made += 1;
        out.push(part_row(&rows[source], &indices, key));
    };
    let mut flush_group = |group: &mut Vec<GroupItem>, out: &mut Vec<Row>, live: &mut bool, last: bool| {
        if group.is_empty() {
            return;
        }
        let ids: Vec<String> = group
            .iter()
            .filter_map(|item| match item {
                GroupItem::Call { id, .. } => Some(id.clone()),
                _ => None,
            })
            .collect();
        let known = ids.iter().filter_map(|id| keys.get(id)).find(|key| !used.contains(*key)).cloned();
        let mut key = known.unwrap_or_else(|| format!("group:{}", ids.first().map(String::as_str).unwrap_or("")));
        // A run split in two (a message now between its calls) leaves the second half a key of its own.
        while used.contains(&key) {
            key.push('+');
        }
        used.insert(key.clone());
        for id in &ids {
            keys.insert(id.clone(), key.clone());
        }
        out.push(Row::ToolGroup { key, items: std::mem::take(group), busy: last && *live });
        *live = false;
    };

    for (at, piece) in pieces.iter().enumerate() {
        match piece {
            Piece::Whole(source) => {
                flush_part(&mut part, &mut out, &mut parts_made);
                flush_group(&mut group, &mut out, &mut live, false);
                out.push(rows[*source].clone());
            }
            Piece::Part { source, index, item } => {
                if let (true, Some(item)) = (grouped.contains(&at), item) {
                    flush_part(&mut part, &mut out, &mut parts_made);
                    group.push(item.clone());
                    if let Row::Stream { pending: true, .. } = rows[*source] {
                        live = true;
                    }
                    continue;
                }
                flush_group(&mut group, &mut out, &mut live, false);
                if part.as_ref().map(|(was, _)| *was) != Some(*source) {
                    flush_part(&mut part, &mut out, &mut parts_made);
                    part = Some((*source, Vec::new()));
                }
                if let Some((_, indices)) = part.as_mut() {
                    indices.push(*index);
                }
            }
        }
    }
    flush_part(&mut part, &mut out, &mut parts_made);
    flush_group(&mut group, &mut out, &mut live, true);
    out
}

/// A group of tool calls last in the chat, while omp works between its steps, shows it in its own head in place of the
/// "thinking…" row under it.
pub fn working_in_group(mut rows: Vec<Row>) -> Vec<Row> {
    let Some(at) = rows.iter().position(|row| matches!(row, Row::Working { .. })) else { return rows };
    if at == 0 {
        return rows;
    }
    if let Row::ToolGroup { busy, .. } = &mut rows[at - 1] {
        *busy = true;
        rows.remove(at);
    }
    rows
}

/// The rows a chat shows: `build_rows`, and with `grouping` (the look's "Group tool calls", the web's
/// `TranscriptList`) its tool runs grouped and its work shown in a last group.
pub fn transcript(snapshot: &Snapshot, keys: &mut HashMap<String, String>, grouping: bool) -> Vec<Row> {
    let rows = build_rows(snapshot);
    if grouping {
        working_in_group(group_tool_runs(rows, keys))
    } else {
        rows
    }
}

/// Gives the reply being written the key its entry gets once it is one, unless a row has that. Under another one the list
/// took the whole reply down as it ended and made it again: 0.6 s for one of 18,000 characters, 1.5 s with tables in it.
pub fn named_as_written(rows: &mut [Row]) {
    let taken: HashSet<String> =
        rows.iter().filter(|row| !matches!(row, Row::Stream { .. })).map(|row| row.key().to_owned()).collect();
    for row in rows {
        let Row::Stream { key, message, .. } = row else { continue };
        let written = key_of_message(message)
            .zip(key.strip_prefix(&live_key(message)))
            .map(|(entry, part)| format!("{entry}{part}"));
        if let Some(written) = written.filter(|written| !taken.contains(written)) {
            *key = written;
        }
    }
}

fn live_key(message: &Value) -> String {
    format!("live:stream:{}", js_number(message.get("timestamp")))
}

/// A row in the plain shape `tests/fixtures/rows.ts` writes: what the list draws and under what key.
pub fn shape(row: &Row) -> Value {
    let block_types = |message: &Value| -> Value {
        content(message).iter().map(|block| block.get("type").cloned().unwrap_or(Value::Null)).collect()
    };
    match row {
        Row::Entry { key, entry } => {
            let mut shaped = json!({ "kind": "entry", "key": key, "id": entry["id"], "type": entry["type"] });
            if role(entry) == Some("assistant") {
                shaped["blocks"] = block_types(&entry["message"]);
            }
            shaped
        }
        Row::Failure { key, error, latest, .. } => json!({ "kind": "failure", "key": key, "error": error, "latest": latest }),
        Row::Stream { key, message, pending } => {
            json!({ "kind": "stream", "key": key, "pending": pending, "blocks": block_types(message) })
        }
        Row::Tools { key, tools, first } => json!({
            "kind": "tools", "key": key, "first": first,
            "tools": tools.iter().map(|tool| tool.id.clone()).collect::<Vec<_>>(),
        }),
        Row::Working { key } => json!({ "kind": "working", "key": key }),
        Row::Gap { key } => json!({ "kind": "gap", "key": key }),
        Row::Shell { key, run } => json!({
            "kind": "shell", "key": key, "method": run.method, "input": run.input, "output": run.output,
            "exitCode": run.exit_code, "cancelled": run.cancelled, "truncated": run.truncated,
            "excludeFromContext": run.exclude_from_context, "running": run.running,
        }),
        Row::Notice { key, id, .. } => json!({ "kind": "notice", "key": key, "id": id }),
        Row::ToolGroup { key, items, busy } => json!({
            "kind": "toolgroup", "key": key, "busy": busy,
            "items": items.iter().map(|item| match item {
                GroupItem::Call { id, name, intent, pending, .. } =>
                    json!({ "kind": "call", "id": id, "name": name, "intent": intent, "pending": pending }),
                GroupItem::Thinking { key, redacted, .. } => json!({ "kind": "thinking", "key": key, "redacted": redacted }),
                GroupItem::Lead { key, text } => json!({ "kind": "lead", "key": key, "text": text }),
            }).collect::<Vec<_>>(),
        }),
    }
}
