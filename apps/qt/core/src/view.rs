//! What the window's transcript list draws for each row (`rows::Row`): plain values QML reads, the row's key kept so
//! the list keeps a row's place and height while it changes. A message's Markdown, a reply's thinking and its calls, a
//! group of calls with its title (its last lead-in, as the web app's head shows it, or how many calls), a run, a
//! notice, a failure.

use crate::{notices, pictures};
use crate::rows::{GroupItem, Row};
use serde_json::{json, Value};
use std::collections::HashMap;

/// The longest one-line summary of a call's arguments.
const SUMMARY_MAX: usize = 120;
/// The most of a call's result an opened card shows (the file's window already cuts long results).
const OUTPUT_MAX: usize = 4000;

fn str_of<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// The words of a message's content: a string, or its text blocks joined.
fn text_of(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter(|block| str_of(block, "type") == Some("text"))
            .filter_map(|block| str_of(block, "text"))
            .collect::<Vec<_>>()
            .join("\n\n"),
        _ => String::new(),
    }
}

/// The pictures a message carries, as the files the list shows them from (`pictures::saved`), in their order: the web
/// transcript draws them under the bubble, each captioned with its number (`SentImages`).
fn pictures_of(content: &Value) -> Vec<String> {
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter(|block| str_of(block, "type") == Some("image"))
        .filter_map(|block| pictures::saved_url(str_of(block, "mimeType")?, str_of(block, "data")?))
        .collect()
}

fn cut(text: &str, max: usize) -> String {
    let line = text.lines().next().unwrap_or_default().trim();
    if line.chars().count() <= max {
        return line.to_owned();
    }
    let kept: String = line.chars().take(max - 1).collect();
    format!("{kept}…")
}

/// A call in one line: its tool and what it works on (a path, a command, a pattern, a query, an address).
pub fn call_summary(name: &str, args: &Value) -> String {
    let main = ["path", "file_path", "command", "cmd", "pattern", "query", "url", "description", "prompt"]
        .iter()
        .find_map(|key| str_of(args, key))
        .map(|value| cut(value, SUMMARY_MAX));
    match main {
        Some(main) if !main.is_empty() => format!("{name} · {main}"),
        _ => name.to_owned(),
    }
}

/// A lead-in as a group's title: plain words, without its colon, code marks, emphasis or a link's address.
pub fn lead_title(text: &str) -> String {
    let mut title = text.trim().trim_end_matches(':').to_owned();
    // A link keeps its words: [words](address) → words.
    while let Some(open) = title.find('[') {
        let Some(close) = title[open..].find("](").map(|at| open + at) else { break };
        let Some(end) = title[close..].find(')').map(|at| close + at) else { break };
        let words = title[open + 1..close].to_owned();
        title.replace_range(open..=end, &words);
    }
    for mark in ["**", "__", "~~", "`"] {
        title = title.replace(mark, "");
    }
    title
}

/// A call's result: whether it failed, and what it returned (its text, cut to `OUTPUT_MAX`); `running` for a call omp
/// runs now, which has no result yet.
pub struct CallResult {
    pub failed: bool,
    pub output: String,
    pub running: bool,
}

/// The results of calls, by call id, and the calls omp runs now (`running`, their ids), which have none yet.
pub fn call_results(entries: &[Value], running: &[&str]) -> HashMap<String, CallResult> {
    let mut results: HashMap<String, CallResult> = entries
        .iter()
        .filter(|entry| str_of(entry, "type") == Some("message") && entry["message"]["role"] == "toolResult")
        .filter_map(|entry| {
            let message = &entry["message"];
            let text = text_of(&message["content"]);
            let output = if text.chars().count() > OUTPUT_MAX {
                format!("{}…", text.chars().take(OUTPUT_MAX).collect::<String>())
            } else {
                text
            };
            let result = CallResult { failed: message["isError"] == true, output, running: false };
            Some((str_of(message, "toolCallId")?.to_owned(), result))
        })
        .collect();
    for id in running {
        results
            .entry((*id).to_owned())
            .or_insert(CallResult { failed: false, output: String::new(), running: true });
    }
    results
}

pub type Results = HashMap<String, CallResult>;

fn call_view(id: &str, name: &str, args: &Value, pending: bool, results: &Results) -> Value {
    let result = results.get(id);
    let state = match result {
        Some(result) if result.running => "running",
        Some(result) if result.failed => "failed",
        Some(_) => "done",
        None if pending => "running",
        None => "done",
    };
    let output = result.map_or("", |result| result.output.as_str());
    json!({ "id": id, "name": name, "summary": call_summary(name, args), "state": state, "output": output })
}

/// A reply's parts: its words (Markdown), its thinking, and its calls.
fn reply_view(message: &Value, results: &Results, pending: bool) -> Value {
    let blocks = message["content"].as_array().cloned().unwrap_or_default();
    let thinking: Vec<String> = blocks
        .iter()
        .filter(|block| str_of(block, "type") == Some("thinking"))
        .filter_map(|block| str_of(block, "thinking").map(str::to_owned))
        .collect();
    let calls: Vec<Value> = blocks
        .iter()
        .filter(|block| str_of(block, "type") == Some("toolCall"))
        .map(|block| {
            call_view(
                str_of(block, "id").unwrap_or_default(),
                str_of(block, "name").unwrap_or_default(),
                &block["arguments"],
                pending,
                results,
            )
        })
        .collect();
    json!({
        "markdown": text_of(&message["content"]),
        "thinking": thinking.join("\n\n"),
        "calls": calls,
        "stopped": message["stopReason"] == "aborted",
    })
}

fn with(mut base: Value, more: Value) -> Value {
    if let (Some(base), Value::Object(more)) = (base.as_object_mut(), more) {
        base.extend(more);
    }
    base
}

/// One of omp's messages it shows, drawn from its details (`CustomBody` of the web app's transcript): a finished
/// background job as its rows, with what it delivered to fold out; any other kind as a note under its heading, folded to
/// a line when it is longer than a short one; a kind not known keeps its type as a chip.
fn custom_view(key: &str, custom_type: &str, details: &Value, content: &Value) -> Value {
    if custom_type == "async-result" {
        return json!({
            "kind": "custom", "key": key, "jobs": notices::job_rows(details), "delivered": notices::delivered_text(content),
            "folds": true, "heading": Value::Null, "rows": [], "body": "", "start": "", "chip": "",
        });
    }
    let note = notices::describe_notice(custom_type, details, &notices::content_text(content));
    json!({
        "kind": "custom", "key": key, "jobs": [], "delivered": "",
        "folds": notices::notice_folds(&note), "start": notices::notice_start(&note.body),
        "heading": note.heading.clone().unwrap_or_else(|| "Message".into()),
        "rows": note.rows, "body": note.body, "chip": if note.known { "" } else { custom_type },
    })
}

/// The row as the list draws it, as the web app's transcript (`EntryRow`): `null` for what it does not draw (a tool's
/// result, which its call shows; a message omp keeps from view; an entry of a kind it does not know).
pub fn view_row(row: &Row, results: &Results) -> Value {
    let key = row.key();
    match row {
        Row::Entry { entry, .. } => {
            let message = &entry["message"];
            match (str_of(entry, "type"), str_of(message, "role")) {
                (Some("message"), Some("user")) => {
                    // A message something other than the person put into the chat (a watcher, a wake-up, Workbench) is
                    // a notice under its source's name, never the person's message.
                    let text = text_of(&message["content"]);
                    if let Some(notice) = notices::split_app_notice(&notices::content_text(&message["content"])) {
                        return custom_view(&key, "app-notice", &json!({ "source": notice.source }), &json!(notice.text));
                    }
                    // Edit needs omp's own id for it, which a message shown from events gets once the file holds it.
                    let id = str_of(entry, "id").unwrap_or_default();
                    json!({
                        "kind": "user", "key": key, "markdown": text, "pictures": pictures_of(&message["content"]),
                        "entryId": id, "editable": !id.is_empty() && !id.starts_with("live-"),
                    })
                }
                (Some("message"), Some("assistant")) => {
                    with(json!({ "kind": "assistant", "key": key, "pending": false }), reply_view(message, results, false))
                }
                (Some("message"), Some("custom")) if message["display"] == json!(true) => custom_view(
                    &key,
                    str_of(message, "customType").unwrap_or_default(),
                    &message["details"],
                    &message["content"],
                ),
                (Some("message"), _) => Value::Null,
                // Another person's prompt in a shared chat: their message, with who wrote it.
                (Some("custom_message"), _) if str_of(entry, "customType") == Some("collab-prompt") => json!({
                    "kind": "user", "key": key, "markdown": text_of(&entry["content"]), "pictures": pictures_of(&entry["content"]),
                    "entryId": "", "editable": false,
                    "from": str_of(&entry["details"], "from").unwrap_or("guest"),
                }),
                (Some("custom_message"), _) if entry["display"] == json!(true) => {
                    custom_view(&key, str_of(entry, "customType").unwrap_or_default(), &entry["details"], &entry["content"])
                }
                (Some("compaction"), _) => json!({
                    "kind": "divider", "key": key,
                    "text": format!("context compacted · {} tokens", notices::fmt_tokens(entry["tokensBefore"].as_f64().unwrap_or(f64::NAN))),
                    "title": str_of(entry, "shortSummary").or_else(|| str_of(entry, "summary")).unwrap_or_default(),
                }),
                (Some("branch_summary"), _) => json!({
                    "kind": "divider", "key": key, "text": "branch summary", "title": str_of(entry, "summary").unwrap_or_default(),
                }),
                (Some("model_change"), _) => json!({
                    "kind": "marker", "key": key, "text": format!("model → {}", str_of(entry, "model").unwrap_or_default()),
                }),
                (Some("thinking_level_change"), _) => json!({
                    "kind": "marker", "key": key,
                    "text": format!("thinking → {}", str_of(entry, "thinkingLevel").unwrap_or("off")),
                }),
                _ => Value::Null,
            }
        }
        Row::Failure { error, latest, .. } => json!({ "kind": "failure", "key": key, "text": error, "latest": latest }),
        Row::Stream { message, pending, .. } => {
            with(json!({ "kind": "assistant", "key": key, "pending": pending }), reply_view(message, results, *pending))
        }
        Row::Tools { tools, .. } => json!({
            "kind": "tools", "key": key,
            "calls": tools.iter().map(|tool| call_view(&tool.id, &tool.name, &tool.args, true, results)).collect::<Vec<_>>(),
        }),
        Row::Working { .. } => json!({ "kind": "working", "key": key }),
        Row::Shell { run, .. } => json!({
            "kind": "shell", "key": key, "method": run.method, "input": run.input, "output": run.output,
            "exitCode": run.exit_code, "running": run.running, "cancelled": run.cancelled,
        }),
        Row::Notice { text, level, .. } => json!({ "kind": "notice", "key": key, "text": text, "level": level }),
        Row::ToolGroup { items, busy, .. } => {
            let calls: Vec<Value> = items
                .iter()
                .filter_map(|item| match item {
                    GroupItem::Call { id, name, args, pending, .. } => Some(call_view(id, name, args, *pending, results)),
                    _ => None,
                })
                .collect();
            let lead = items.iter().rev().find_map(|item| match item {
                GroupItem::Lead { text, .. } => Some(lead_title(text)),
                _ => None,
            });
            let title = lead.unwrap_or_else(|| format!("{} tool calls", calls.len()));
            json!({ "kind": "group", "key": key, "title": title, "busy": busy, "calls": calls })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_call_reads_as_its_tool_and_what_it_works_on() {
        assert_eq!(call_summary("read", &json!({"path": "src/a.ts"})), "read · src/a.ts");
        assert_eq!(call_summary("bash", &json!({"command": "make\nmore"})), "bash · make");
        assert_eq!(call_summary("todo", &json!({"ops": []})), "todo");
        assert!(call_summary("grep", &json!({"pattern": "x".repeat(300)})).ends_with('…'));
    }

    #[test]
    fn a_lead_in_titles_its_group_in_plain_words() {
        assert_eq!(lead_title("Checking the **queue**:"), "Checking the queue");
        assert_eq!(lead_title("Reading [the docs](https://x.y/z) and `rows.ts`:"), "Reading the docs and rows.ts");
    }

    #[test]
    fn a_call_is_running_until_its_result_and_failed_when_it_says_so() {
        let results = call_results(
            &[
                json!({"type": "message", "message": {"role": "toolResult", "toolCallId": "c1", "isError": true,
                    "content": [{"type": "text", "text": "no such file"}]}}),
                json!({"type": "message", "message": {"role": "toolResult", "toolCallId": "c2", "isError": false,
                    "content": [{"type": "text", "text": "x".repeat(OUTPUT_MAX + 10)}]}}),
            ],
            &["c4", "c2"],
        );
        let failed = call_view("c1", "read", &json!({}), false, &results);
        assert_eq!((failed["state"].as_str(), failed["output"].as_str()), (Some("failed"), Some("no such file")));
        let done = call_view("c2", "read", &json!({}), true, &results);
        assert_eq!(done["state"], "done", "a result ends the call, whatever omp still reports");
        assert_eq!(done["output"].as_str().unwrap().chars().count(), OUTPUT_MAX + 1);
        assert_eq!(call_view("c3", "read", &json!({}), true, &results)["state"], "running");
        // A finished reply's call that omp still runs (an ask waiting on its answer) is running, not done.
        assert_eq!(call_view("c4", "ask", &json!({}), false, &results)["state"], "running");
        assert_eq!(call_view("c5", "ask", &json!({}), false, &results)["state"], "done");
    }
}
