//! What the window's transcript list draws for each row (`rows::Row`): plain values QML reads, the row's key kept so
//! the list keeps a row's place and height while it changes. A message's Markdown, a reply's thinking and its calls, a
//! group of calls with its title (its last lead-in, as the web app's head shows it, or how many calls), a run, a
//! notice, a failure.

use crate::{notices, pictures};
use crate::rows::{ActiveTool, GroupItem, Row};
use crate::services::linked;
use crate::signed_out::signed_out_of;
use serde_json::{json, Value};
use std::collections::HashMap;

/// The most of a call's result text a row carries, over all its text blocks; the renderers cut further.
const RESULT_TEXT_MAX: usize = 20_000;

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
pub fn pictures_of(content: &Value) -> Vec<String> {
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter(|block| str_of(block, "type") == Some("image"))
        .filter_map(|block| pictures::saved_url(str_of(block, "mimeType")?, str_of(block, "data")?))
        .collect()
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

/// A call's result as the renderers read it (`ToolResultLike`): whether it failed, its content (text blocks cut to
/// `RESULT_TEXT_MAX` over all; pictures as the files the list shows them from) and its details; `running` for a call omp
/// runs now, which has none yet but what it printed so far (`partial`) and the intent omp gave it (`intent`).
pub struct CallResult {
    pub failed: bool,
    pub content: Vec<Value>,
    pub details: Value,
    pub running: bool,
    pub partial: String,
    pub intent: Option<String>,
    /// The window brought it, or its call's arguments, cut (`outputCut`, `detailsCut`, `argsCut`): an opened card reads
    /// both whole (`readWhole`).
    pub cut: bool,
}

/// A result's content as a row carries it.
fn result_content(content: &Value) -> Vec<Value> {
    let blocks = match content {
        Value::String(text) => vec![json!({ "type": "text", "text": text })],
        Value::Array(blocks) => blocks.clone(),
        _ => Vec::new(),
    };
    let mut left = RESULT_TEXT_MAX;
    blocks
        .iter()
        .filter_map(|block| match str_of(block, "type") {
            Some("text") => {
                let text = str_of(block, "text")?;
                if left == 0 {
                    return None;
                }
                let kept: String = text.chars().take(left).collect();
                let count = kept.chars().count();
                left -= count;
                let text = if count < text.chars().count() { format!("{kept}…") } else { kept };
                Some(json!({ "type": "text", "text": text }))
            }
            Some("image") => {
                let mime = str_of(block, "mimeType")?;
                let src = pictures::saved_url(mime, str_of(block, "data")?)?;
                Some(json!({ "type": "image", "mimeType": mime, "src": src }))
            }
            _ => None,
        })
        .collect()
}

/// A result's details as a row carries them: pictures kept there (`images`, as `generate_image` keeps what it made out
/// of the model's context) as files, like the content's, rather than their base64.
fn result_details(details: &Value) -> Value {
    let mut details = details.clone();
    if let Some(images) = details.get_mut("images").and_then(Value::as_array_mut) {
        for image in images.iter_mut() {
            let saved = str_of(image, "mimeType")
                .zip(str_of(image, "data"))
                .and_then(|(mime, data)| Some(json!({ "mimeType": mime, "src": pictures::saved_url(mime, data)? })));
            if let Some(saved) = saved {
                *image = saved;
            }
        }
    }
    details
}

/// The results of calls, by call id, and the calls omp runs now (`running`), which have none yet but their output so far.
pub fn call_results(entries: &[Value], running: &[ActiveTool]) -> HashMap<String, CallResult> {
    let mut results: HashMap<String, CallResult> = entries
        .iter()
        .filter(|entry| str_of(entry, "type") == Some("message") && entry["message"]["role"] == "toolResult")
        .filter_map(|entry| {
            let message = &entry["message"];
            let result = CallResult {
                failed: message["isError"] == true,
                content: result_content(&message["content"]),
                details: result_details(&message["details"]),
                running: false,
                partial: String::new(),
                intent: None,
                cut: message.get("outputCut").is_some() || message.get("detailsCut").is_some(),
            };
            Some((str_of(message, "toolCallId")?.to_owned(), result))
        })
        .collect();
    for block in entries.iter().flat_map(|entry| entry["message"]["content"].as_array().into_iter().flatten()) {
        if block["argsCut"] == true {
            if let Some(result) = str_of(block, "id").and_then(|id| results.get_mut(id)) {
                result.cut = true;
            }
        }
    }
    for tool in running {
        results.entry(tool.id.clone()).or_insert(CallResult {
            failed: false,
            content: Vec::new(),
            details: Value::Null,
            running: true,
            partial: tool.partial.clone(),
            intent: tool.intent.clone(),
            cut: false,
        });
    }
    results
}

pub type Results = HashMap<String, CallResult>;

/// A call as its card draws it (`ToolView`): its tool, its arguments without the model's intent (`i`), that intent (the
/// one given, else the one omp runs it with, else the arguments'), its state, its result once it has one, and while it
/// runs what it printed so far (`partial`).
fn call_view(id: &str, name: &str, args: &Value, pending: bool, results: &Results, intent: Option<&str>) -> Value {
    let result = results.get(id);
    let state = match result {
        Some(result) if result.running => "running",
        Some(result) if result.failed => "failed",
        Some(_) => "done",
        None if pending => "running",
        None => "done",
    };
    let running_intent = result.and_then(|result| result.intent.as_deref());
    let intent = [intent, running_intent, str_of(args, "i")]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|intent| !intent.is_empty());
    let shown: serde_json::Map<String, Value> = args
        .as_object()
        .map(|map| map.iter().filter(|(key, _)| key.as_str() != "i").map(|(key, value)| (key.clone(), value.clone())).collect())
        .unwrap_or_default();
    let partial = result.filter(|result| result.running).map_or("", |result| result.partial.as_str());
    let result = result
        .filter(|result| !result.running)
        .map(|result| json!({ "content": result.content, "details": result.details, "isError": result.failed, "cut": result.cut }));
    json!({ "id": id, "name": name, "args": shown, "intent": intent, "state": state, "result": result, "partial": partial })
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
                str_of(block, "intent"),
            )
        })
        .collect();
    json!({
        "markdown": text_of(&message["content"]),
        "thinking": thinking.join("\n\n"),
        "calls": calls,
        "stopped": message["stopReason"] == "aborted",
        // What omp said about the stop ("Interrupted by user"), drawn after the "aborted" chip as the web's
        // `tr-stop`; none for a stop omp made itself (`__omp.silent_abort__`, collab-web `lib/abort.ts`).
        "stopMessage": match str_of(message, "errorMessage") {
            Some(text) if message["stopReason"] == "aborted" && text != "__omp.silent_abort__" => text.trim(),
            _ => "",
        },
    })
}

fn content_blocks(message: &Value) -> impl Iterator<Item = &Value> {
    message["content"].as_array().into_iter().flatten()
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
/// `cut`: the entry to read for the rest of its text, when the window left it out (`contentCut`), else empty.
fn custom_view(key: &str, custom_type: &str, details: &Value, content: &Value, cut: &str) -> Value {
    if custom_type == "async-result" {
        return json!({
            "kind": "custom", "key": key, "jobs": notices::job_rows(details), "delivered": notices::delivered_text(content),
            "folds": true, "heading": Value::Null, "rows": [], "body": "", "start": "", "chip": "", "cut": cut,
        });
    }
    let note = notices::describe_notice(custom_type, details, &notices::content_text(content));
    json!({
        "kind": "custom", "key": key, "jobs": [], "delivered": "",
        "folds": !cut.is_empty() || notices::notice_folds(&note), "start": notices::notice_start(&note.body), "cut": cut,
        "heading": note.heading.clone().unwrap_or_else(|| "Message".into()),
        "rows": note.rows, "body": note.body, "chip": if note.known { "" } else { custom_type },
    })
}

/// A message of the person's longer than this comes to the window without its rest (`more`: how many characters that is),
/// until it is asked for (`ChatState::show_whole`). Formatting 500,000 characters, a pasted file, held the window for
/// 16 s each time its chat opened (Dec 22).
pub const LONG_TEXT: usize = 12_000;

/// Leaves the rest of a long message out of its row, after a line where one ends near.
pub fn cut_long(row: &mut Value) {
    let Some(text) = row["markdown"].as_str().filter(|text| text.len() > LONG_TEXT) else { return };
    let Some((end, _)) = text.char_indices().nth(LONG_TEXT) else { return };
    let head = &text[..end];
    let head = head.rfind('\n').filter(|at| head.len() - at < 2_000).map_or(head, |at| &head[..at]);
    let more = text[head.len()..].chars().count();
    let head = head.to_owned();
    row["more"] = json!(more);
    row["markdown"] = Value::String(head);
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
                        return custom_view(&key, "app-notice", &json!({ "source": notice.source }), &json!(notice.text), "");
                    }
                    // Edit needs omp's own id for it, which a message shown from events gets once the file holds it.
                    let id = str_of(entry, "id").unwrap_or_default();
                    json!({
                        "kind": "user", "key": key, "markdown": text, "pictures": pictures_of(&message["content"]),
                        "entryId": id, "editable": !id.is_empty() && !id.starts_with("live-"),
                    })
                }
                (Some("message"), Some("assistant")) => {
                    // The entry to read for the thinking the window left out, once it is opened.
                    let cut = content_blocks(message).any(|block| block["thinkingCut"] == true);
                    let cut = if cut { str_of(entry, "id").unwrap_or_default() } else { "" };
                    with(
                        json!({ "kind": "assistant", "key": key, "pending": false, "thinkingCut": cut }),
                        reply_view(message, results, false),
                    )
                }
                (Some("message"), Some("custom")) if message["display"] == json!(true) => custom_view(
                    &key,
                    str_of(message, "customType").unwrap_or_default(),
                    &message["details"],
                    &message["content"],
                    if message["contentCut"] == true { str_of(entry, "id").unwrap_or_default() } else { "" },
                ),
                (Some("message"), _) => Value::Null,
                // Another person's prompt in a shared chat: their message, with who wrote it.
                (Some("custom_message"), _) if str_of(entry, "customType") == Some("collab-prompt") => json!({
                    "kind": "user", "key": key, "markdown": text_of(&entry["content"]), "pictures": pictures_of(&entry["content"]),
                    "entryId": "", "editable": false,
                    "from": str_of(&entry["details"], "from").unwrap_or("guest"),
                }),
                (Some("custom_message"), _) if entry["display"] == json!(true) => {
                    let cut = if entry["contentCut"] == true { str_of(entry, "id").unwrap_or_default() } else { "" };
                    let custom_type = str_of(entry, "customType").unwrap_or_default();
                    custom_view(&key, custom_type, &entry["details"], &entry["content"], cut)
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
        Row::Failure { error, latest, tries, .. } => json!({
            "kind": "failure", "key": key, "text": error, "latest": latest, "tries": tries,
            "signedOut": signed_out_of(error).map(|out| out.to_json()),
        }),
        Row::Stream { message, pending, .. } => {
            with(json!({ "kind": "assistant", "key": key, "pending": pending }), reply_view(message, results, *pending))
        }
        Row::Tools { tools, .. } => json!({
            "kind": "tools", "key": key,
            "calls": tools
                .iter()
                .map(|tool| call_view(&tool.id, &tool.name, &tool.args, true, results, tool.intent.as_deref()))
                .collect::<Vec<_>>(),
        }),
        Row::Working { .. } => json!({ "kind": "working", "key": key }),
        Row::Gap { .. } => json!({ "kind": "divider", "key": key, "text": "Loading the messages in between…", "title": "" }),
        Row::Shell { run, .. } => json!({
            "kind": "shell", "key": key, "method": run.method, "input": run.input, "output": run.output,
            "exitCode": run.exit_code, "running": run.running, "cancelled": run.cancelled,
            "truncated": run.truncated, "excludeFromContext": run.exclude_from_context, "cutEntry": run.cut_entry,
        }),
        Row::Notice { id, text, level, services, .. } => {
            let services: Vec<Value> =
                linked(services).iter().map(|service| json!({ "id": service.id, "port": service.port })).collect();
            json!({
                "kind": "notice", "key": key, "id": id, "text": text, "level": level, "services": services,
                "signedOut": signed_out_of(text).map(|out| out.to_json()),
            })
        }
        // A run of calls as one card (the web's `ToolGroup`): its items in order (each call as its card, the thinking
        // and the lead-ins between them), and its title, the last lead-in in plain words.
        Row::ToolGroup { items, busy, .. } => {
            let items: Vec<Value> = items
                .iter()
                .map(|item| match item {
                    GroupItem::Call { id, name, args, pending, intent } => {
                        json!({ "kind": "call", "call": call_view(id, name, args, *pending, results, intent.as_deref()) })
                    }
                    GroupItem::Thinking { key, text, redacted, cut } => json!({
                        "kind": "thinking", "key": key, "text": text, "redacted": redacted,
                        "cut": cut.as_deref().unwrap_or_default(),
                    }),
                    GroupItem::Lead { key, text } => json!({ "kind": "lead", "key": key, "text": text }),
                })
                .collect();
            let title = items.iter().rev().find(|item| item["kind"] == "lead").and_then(|item| item["text"].as_str()).map(lead_title);
            json!({ "kind": "group", "key": key, "title": title, "busy": busy, "items": items })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_call_carries_its_arguments_without_the_intent_and_the_intent_apart() {
        let args = json!({"path": "src/a.ts", "i": " Reading the file: src/a.ts "});
        let call = call_view("c1", "read", &args, false, &HashMap::new(), None);
        assert_eq!(call["args"], json!({"path": "src/a.ts"}));
        assert_eq!(call["intent"], "Reading the file: src/a.ts");
        assert_eq!(call["result"], Value::Null);
        assert_eq!(call_view("c2", "todo", &json!({"ops": []}), false, &HashMap::new(), None)["intent"], Value::Null);
        // An intent given with the call (its block's, its group item's) comes first; an empty one counts as none.
        assert_eq!(call_view("c1", "read", &args, false, &HashMap::new(), Some("Given"))["intent"], "Given");
        assert_eq!(call_view("c1", "read", &args, false, &HashMap::new(), Some("  "))["intent"], "Reading the file: src/a.ts");
    }

    #[test]
    fn a_lead_in_titles_its_group_in_plain_words() {
        assert_eq!(lead_title("Checking the **queue**:"), "Checking the queue");
        assert_eq!(lead_title("Reading [the docs](https://x.y/z) and `rows.ts`:"), "Reading the docs and rows.ts");
    }

    #[test]
    fn a_call_is_running_until_its_result_and_failed_when_it_says_so() {
        let active = |id: &str, partial: &str| ActiveTool {
            id: id.to_owned(),
            name: "read".to_owned(),
            args: Value::Null,
            intent: Some("Running it".to_owned()),
            partial: partial.to_owned(),
        };
        let results = call_results(
            &[
                json!({"type": "message", "message": {"role": "toolResult", "toolCallId": "c1", "isError": true,
                    "content": [{"type": "text", "text": "no such file"}], "details": {"exitCode": 2}}}),
                json!({"type": "message", "message": {"role": "toolResult", "toolCallId": "c2", "isError": false,
                    "content": [{"type": "text", "text": "x".repeat(RESULT_TEXT_MAX + 10)}, {"type": "text", "text": "more"}]}}),
            ],
            &[active("c4", "line one\nline two"), active("c2", "stale")],
        );
        let failed = call_view("c1", "read", &json!({}), false, &results, None);
        assert_eq!(failed["state"], "failed");
        assert_eq!(
            failed["result"],
            json!({"content": [{"type": "text", "text": "no such file"}], "details": {"exitCode": 2}, "isError": true, "cut": false})
        );
        let done = call_view("c2", "read", &json!({}), true, &results, None);
        assert_eq!(done["state"], "done", "a result ends the call, whatever omp still reports");
        let content = done["result"]["content"].as_array().unwrap();
        assert_eq!(content.len(), 1, "text past the cut is left out");
        assert_eq!(content[0]["text"].as_str().unwrap().chars().count(), RESULT_TEXT_MAX + 1);
        assert_eq!(call_view("c3", "read", &json!({}), true, &results, None)["state"], "running");
        // A finished reply's call that omp still runs (an ask waiting on its answer) is running, not done.
        let asking = call_view("c4", "ask", &json!({"i": "From the arguments"}), false, &results, None);
        assert_eq!((asking["state"].as_str(), &asking["result"]), (Some("running"), &Value::Null));
        assert_eq!(asking["partial"], "line one\nline two", "a running call carries what it printed so far");
        assert_eq!(asking["intent"], "Running it", "the intent omp runs it with comes before the arguments'");
        assert_eq!(done["partial"], "", "a finished call carries none");
        assert_eq!(call_view("c5", "ask", &json!({}), false, &results, None)["state"], "done");
    }

    #[test]
    fn a_long_message_comes_without_its_rest() {
        let mut short = json!({"kind": "user", "markdown": "é".repeat(LONG_TEXT)});
        cut_long(&mut short);
        assert_eq!((short["markdown"].as_str().unwrap().chars().count(), &short["more"]), (LONG_TEXT, &Value::Null));
        // Cut after the line that ends near the limit; the line's own end counts as part of the rest.
        let mut lines = json!({"kind": "user", "markdown": format!("{}\n{}", "é".repeat(LONG_TEXT - 100), "b".repeat(5_000))});
        cut_long(&mut lines);
        assert_eq!(lines["markdown"], "é".repeat(LONG_TEXT - 100));
        assert_eq!(lines["more"], 5_001);
        // One endless line is cut right at the limit.
        let mut solid = json!({"kind": "user", "markdown": "x".repeat(LONG_TEXT + 7)});
        cut_long(&mut solid);
        assert_eq!((solid["markdown"].as_str().unwrap().len(), &solid["more"]), (LONG_TEXT, &json!(7)));
        // A row that carries no text of a message stays as it is.
        let mut divider = json!({"kind": "divider", "text": "x"});
        cut_long(&mut divider);
        assert_eq!(divider, json!({"kind": "divider", "text": "x"}));
    }
}
