//! omp's other messages and the app's notices, as the web app's transcript draws them (`vendor/collab-web/lib/notices.ts`,
//! `lib/format.ts`, contracts' `core/app-notice.ts`): a message something other than the person put into the chat
//! (`<app-notice source="…">`) is a notice under its source's name, never the person's message; omp's own messages it
//! shows (`display`) are drawn from their details (an agent's message, the advisor's notes, processes a launch ended, a
//! tangent, a background job that finished); a notice of more than a short line starts folded to its heading and a line.
//! `tests/notices.rs` holds each function to the web app's own on the same inputs (`fixtures/notices.ts`).

use serde::Serialize;
use serde_json::Value;

/// A finished background job's row, as omp's terminal writes it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct JobRow {
    pub tone: &'static str,
    pub text: &'static str,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(rename = "jobId")]
    pub job_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<String>,
}

/// A process a launch supervised and that has ended.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProcessRow {
    pub tone: &'static str,
    pub text: &'static str,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<String>,
}

/// One of omp's messages as it is drawn: whether its kind is known (else its type shows as a chip), its heading, its
/// processes, and Markdown under the heading.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NoticeView {
    pub known: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading: Option<String>,
    pub rows: Vec<ProcessRow>,
    pub body: String,
}

/// A message put into the chat by something other than the person: where it came from and its text.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AppNotice {
    pub source: String,
    pub text: String,
}

/// A string with something in it.
fn text_of(value: &Value) -> Option<&str> {
    value.as_str().filter(|text| !text.is_empty())
}

/// JavaScript's `x.toFixed(digits)` for the numbers the transcript writes: rounded half up on the number's exact
/// decimal value (Rust's own formatting rounds a tie to even).
fn to_fixed(x: f64, digits: usize) -> String {
    let exact = format!("{x:.40}");
    let (whole, fraction) = exact.split_once('.').unwrap_or((&exact, ""));
    let kept = &fraction[..digits];
    let next = fraction.as_bytes().get(digits).copied().unwrap_or(b'0');
    let mut number: Vec<u8> = format!("{whole}{kept}").into_bytes();
    if next >= b'5' {
        let mut at = number.len();
        loop {
            if at == 0 {
                number.insert(0, b'1');
                break;
            }
            at -= 1;
            if number[at] == b'9' {
                number[at] = b'0';
            } else if number[at].is_ascii_digit() {
                number[at] += 1;
                break;
            } else {
                number.insert(at + 1, b'1');
                break;
            }
        }
    }
    let number = String::from_utf8(number).unwrap_or_default();
    if digits == 0 {
        return number;
    }
    let (head, tail) = number.split_at(number.len() - digits);
    format!("{head}.{tail}")
}

/// JavaScript's `Math.round` for the positive numbers here.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// A number as JavaScript's `String(n)` writes a whole one.
fn js_whole(x: f64) -> String {
    format!("{}", x as i64)
}

/// "850ms", "4.2s", "3m07s", "1h05m" (the web's `fmtDuration`).
pub fn fmt_duration(ms: f64) -> String {
    if !ms.is_finite() || ms < 0.0 {
        return "0ms".into();
    }
    if ms < 1000.0 {
        return format!("{}ms", js_whole(js_round(ms)));
    }
    let s = ms / 1000.0;
    if s < 60.0 {
        return format!("{}s", to_fixed(s, 1));
    }
    let min = (s / 60.0).floor();
    if min < 60.0 {
        return format!("{}m{:0>2}s", js_whole(min), js_whole(js_round(s % 60.0)));
    }
    let h = (min / 60.0).floor();
    format!("{}h{:0>2}m", js_whole(h), js_whole(min % 60.0))
}

/// "0", "842", "1.2k", "312k", "4.5M" (the web's `fmtTokens`).
pub fn fmt_tokens(n: f64) -> String {
    if !n.is_finite() || n <= 0.0 {
        return "0".into();
    }
    if n < 1000.0 {
        return js_whole(js_round(n));
    }
    if n < 1_000_000.0 {
        let k = n / 1000.0;
        return format!("{}k", if k >= 100.0 { js_whole(js_round(k)) } else { to_fixed(k, 1) });
    }
    let m = n / 1_000_000.0;
    format!("{}M", if m >= 100.0 { js_whole(js_round(m)) } else { to_fixed(m, 1) })
}

/// One row per job: a batch lists them in `jobs`; an older delivery puts one job's fields on the details.
pub fn job_rows(details: &Value) -> Vec<JobRow> {
    let record = details.as_object();
    let listed: Vec<&serde_json::Map<String, Value>> = record
        .and_then(|record| record.get("jobs"))
        .and_then(Value::as_array)
        .map(|jobs| jobs.iter().filter_map(Value::as_object).collect())
        .unwrap_or_default();
    let empty = serde_json::Map::new();
    let jobs = if listed.is_empty() { vec![record.unwrap_or(&empty)] } else { listed };
    jobs.into_iter()
        .map(|job| {
            let field = |key: &str| job.get(key).and_then(text_of);
            let (tone, text) = match field("status") {
                Some("failed") => ("err", "Background job failed"),
                Some("cancelled") => ("muted", "Background job cancelled"),
                _ => ("ok", "Background job completed"),
            };
            let duration = job.get("durationMs").and_then(Value::as_f64).filter(|ms| ms.is_finite()).map(fmt_duration);
            JobRow {
                tone,
                text,
                kind: field("type").unwrap_or("job").to_owned(),
                job_id: field("jobId").unwrap_or("unknown").to_owned(),
                duration,
            }
        })
        .collect()
}

/// The text of a message's content: a string, or its text blocks joined by lines.
pub fn content_text(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter(|part| part.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|part| part.get("text").and_then(text_of))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// What omp delivered for the jobs, for the row to fold out: the text inside `<system-notice>`, without its header and
/// the line telling the model to go on.
pub fn delivered_text(content: &Value) -> String {
    let text = match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts
            .iter()
            .map(|part| {
                if part.get("type").and_then(Value::as_str) == Some("text") {
                    part.get("text").and_then(text_of).unwrap_or("").to_owned()
                } else {
                    String::new()
                }
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    };
    let mut inner = text.as_str();
    let opened = inner.trim_start();
    if let Some(rest) = opened.strip_prefix("<system-notice>") {
        inner = rest.trim_start();
    }
    let closed = inner.trim_end();
    if let Some(rest) = closed.strip_suffix("</system-notice>") {
        inner = rest.trim_end();
    }
    let mut lines: Vec<&str> = inner.split('\n').collect();
    let first = lines.first().copied().unwrap_or("");
    let jobs_header = first.starts_with("Background job ")
        || first
            .split_once(' ')
            .is_some_and(|(count, rest)| !count.is_empty() && count.bytes().all(|b| b.is_ascii_digit()) && rest.starts_with("background jobs "));
    if jobs_header {
        lines.remove(0);
    }
    if lines.first().is_some_and(|line| line.starts_with("Resume your work")) {
        lines.remove(0);
    }
    lines.join("\n").trim().to_owned()
}

fn is_tag_start(c: char) -> bool {
    c.is_ascii_alphabetic()
}
fn is_tag_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

/// omp's text without the one tag wrapped around it (`<irc>…</irc>`), else the text trimmed.
pub fn without_wrapper(text: &str) -> String {
    let unwrapped = (|| {
        let rest = text.trim_start().strip_prefix('<')?;
        let name_end = rest.find(|c: char| !is_tag_char(c)).unwrap_or(rest.len());
        let name = &rest[..name_end];
        if name.is_empty() || !name.starts_with(is_tag_start) {
            return None;
        }
        let after = &rest[name_end..];
        let after = if let Some(after) = after.strip_prefix('>') {
            after
        } else {
            // Attributes: a white space, then anything but `>`, then `>`.
            if !after.starts_with(char::is_whitespace) {
                return None;
            }
            let close = after.find('>')?;
            &after[close + 1..]
        };
        let body = after.trim_end();
        let close = format!("</{name}>");
        if body.len() < close.len() || !body[body.len() - close.len()..].eq_ignore_ascii_case(&close) {
            return None;
        }
        Some(body[..body.len() - close.len()].trim().to_owned())
    })();
    unwrapped.unwrap_or_else(|| text.trim().to_owned())
}

/// The headings of notices from known sources; others read "Notice from <source>".
fn app_notice_heading(source: &str) -> Option<&'static str> {
    Some(match source {
        "questions" => "Your answers from Questions",
        "issue-watch" => "From the issue watcher",
        "wake" => "Scheduled wake-up",
        "agent-access" => "Agent access",
        "thread" => "From Workbench",
        "chat-thread" => "From another chat's agent",
        "job" => "Agent's job",
        "restart" => "The chat was started again",
        "broadcast" => "To all agents and chats",
        _ => return None,
    })
}

/// A message to all as the person reads it (the web's `toAll`): over it whose it is, to whom and until when, read from the
/// line the app put over the words (the server's `broadcasts/words.ts`), and the words by themselves.
fn to_all(text: &str) -> Option<(String, String)> {
    let (line, words) = text.split_once("\n\n").filter(|(line, _)| !line.contains('\n'))?;
    let (from, rest) = match line.strip_prefix("The agent ") {
        None => ("you".to_owned(), line.strip_prefix("The user")?),
        Some(named) => {
            // Its name is a JSON string.
            let mut names = serde_json::Deserializer::from_str(named).into_iter::<String>();
            let name = names.next()?.ok()?;
            (name, &named[names.byte_offset()..])
        }
    };
    let (whom, rest) = rest.strip_prefix(" sent this to ")?.split_once(" on ")?;
    if !whom.starts_with("all ") || !whom.chars().all(|c| c.is_ascii_lowercase() || c == ' ') {
        return None;
    }
    // When it was sent, with the time zone in brackets.
    let rest = rest.split_once('(')?.1.split_once(')')?.1;
    let until = match rest.strip_prefix(", and it counts until ") {
        Some(until) => Some(until.split_once('.')?.0),
        None => rest.strip_prefix('.').map(|_| None)?,
    };
    let heading = format!("From {from} to {whom}{}", until.map_or_else(String::new, |until| format!(", until {until}")));
    let words: Vec<&str> = words.split('\n').map(|line| line.strip_prefix("  ").unwrap_or(line)).collect();
    Some((heading, words.join("\n")))
}

/// omp's cut for a tangent's work: 56 characters, an ellipsis last.
const TANGENT_PREVIEW: usize = 56;

/// A message of omp's from its details (the web's `describeNotice`).
pub fn describe_notice(custom_type: &str, details: &Value, text: &str) -> NoticeView {
    let record = details.as_object();
    let said = |key: &str| -> Option<String> {
        record.and_then(|record| record.get(key)).and_then(text_of).map(str::trim).filter(|said| !said.is_empty()).map(str::to_owned)
    };
    let note = |heading: String, body: String| NoticeView { known: true, heading: Some(heading), rows: vec![], body };
    match custom_type {
        "app-notice" => {
            let source = said("source").unwrap_or_default();
            // One that was left in the chat without a turn comes in its block.
            let text = split_app_notice(text).map_or_else(|| text.to_owned(), |notice| notice.text);
            if let Some((heading, words)) = to_all(&text).filter(|_| source == "broadcast") {
                return note(heading, words);
            }
            let heading = app_notice_heading(&source).map(str::to_owned).unwrap_or_else(|| {
                format!("Notice from {}", if source.is_empty() { "the app" } else { &source })
            });
            note(heading, text)
        }
        "irc:incoming" => note(
            said("from").map_or("Message from another agent".into(), |from| format!("Message from {from}")),
            said("message").unwrap_or_else(|| without_wrapper(text)),
        ),
        "irc:autoreply" => note(
            said("to").map_or("Automatic reply".into(), |to| format!("Automatic reply to {to}")),
            said("body").unwrap_or_else(|| without_wrapper(text)),
        ),
        "irc:relay" => note(
            format!(
                "Message from {} to {}",
                said("from").unwrap_or_else(|| "an agent".into()),
                said("to").unwrap_or_else(|| "another agent".into())
            ),
            said("body").unwrap_or_else(|| without_wrapper(text)),
        ),
        "irc:workpool" => {
            let heading = format!(
                "Pool {} to {}",
                said("pool").unwrap_or_else(|| "?".into()),
                said("to").unwrap_or_else(|| "?".into())
            );
            note(
                match said("mode") {
                    Some(mode) => format!("{heading} ({mode})"),
                    None => heading,
                },
                said("body").unwrap_or_else(|| without_wrapper(text)),
            )
        }
        "advisor" => {
            let notes: Vec<&str> = record
                .and_then(|record| record.get("notes"))
                .and_then(Value::as_array)
                .map(|notes| notes.iter().filter_map(|each| each.get("note").and_then(text_of)).collect())
                .unwrap_or_default();
            note("Advisor note".into(), if notes.is_empty() { without_wrapper(text) } else { notes.join("\n\n") })
        }
        "launch-completion" => {
            let rows: Vec<ProcessRow> = record
                .and_then(|record| record.get("daemons"))
                .and_then(Value::as_array)
                .map(|daemons| {
                    daemons
                        .iter()
                        .filter_map(Value::as_object)
                        .map(|daemon| {
                            let exit = daemon.get("exitCode").filter(|exit| exit.is_number()).cloned();
                            let failed = daemon.get("state").and_then(Value::as_str) == Some("failed")
                                || exit.as_ref().and_then(Value::as_f64).is_some_and(|exit| exit != 0.0);
                            let ran = match (
                                daemon.get("startedAt").and_then(Value::as_f64),
                                daemon.get("exitedAt").and_then(Value::as_f64),
                            ) {
                                (Some(started), Some(exited)) => Some(fmt_duration(exited - started)),
                                _ => None,
                            };
                            ProcessRow {
                                tone: if failed { "err" } else { "ok" },
                                text: if failed { "Supervised process failed" } else { "Supervised process completed" },
                                name: daemon.get("name").and_then(text_of).unwrap_or("process").to_owned(),
                                exit,
                                duration: ran,
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            if rows.is_empty() {
                note("Process finished".into(), without_wrapper(text))
            } else {
                NoticeView { known: true, heading: None, rows, body: String::new() }
            }
        }
        "background-tan-dispatch" => {
            let job = said("jobId").map_or("a background job".to_owned(), |id| format!("background job {id}"));
            let work = record
                .and_then(|record| record.get("work"))
                .and_then(text_of)
                .map(|work| work.split_whitespace().collect::<Vec<_>>().join(" "))
                .unwrap_or_default();
            let preview = if work.encode_utf16().count() <= TANGENT_PREVIEW {
                work
            } else {
                format!("{}…", work.chars().take(TANGENT_PREVIEW - 1).collect::<String>())
            };
            note(
                if preview.is_empty() { format!("Tangent sent to {job}") } else { format!("Tangent sent to {job}: {preview}") },
                without_wrapper(text),
            )
        }
        _ => NoticeView { known: false, heading: None, rows: vec![], body: without_wrapper(text) },
    }
}

/// A notice of more than one line, or of one long one, starts folded.
const FOLD_CHARS: usize = 200;

pub fn notice_folds(note: &NoticeView) -> bool {
    let body = note.body.trim();
    body.encode_utf16().count() > FOLD_CHARS || body.contains('\n')
}

/// A line without its Markdown list, quote or heading mark (`^\s*(?:#+|>|[-*+]|\d+[.)])\s+`) and emphasis marks; an
/// underscore inside a name is none.
fn plain_line(line: &str) -> String {
    let trimmed = line.trim_start();
    let mark_end = if trimmed.starts_with('#') {
        Some(trimmed.find(|c| c != '#').unwrap_or(trimmed.len()))
    } else if trimmed.starts_with(['>', '-', '*', '+']) {
        Some(1)
    } else {
        let digits = trimmed.find(|c: char| !c.is_ascii_digit()).unwrap_or(trimmed.len());
        (digits > 0 && trimmed[digits..].starts_with(['.', ')'])).then_some(digits + 1)
    };
    let line = match mark_end {
        Some(end) if trimmed[end..].starts_with(char::is_whitespace) => trimmed[end..].trim_start(),
        _ => line,
    };
    let letter = |at: Option<&u8>| at.is_some_and(u8::is_ascii_alphanumeric);
    let inside = |at: usize| at > 0 && letter(line.as_bytes().get(at - 1)) && letter(line.as_bytes().get(at + 1));
    let kept = line.char_indices().filter(|&(at, c)| !matches!(c, '*' | '`') && (c != '_' || inside(at)));
    kept.map(|(_, c)| c).collect::<String>().trim().to_owned()
}

/// The app's own lines in a Workbench notice, which say nothing about what was written.
fn thread_chrome(line: &str) -> bool {
    line.starts_with("The person sent a ")
        || line.starts_with("The person sent an ")
        || line.starts_with("Reply in the thread")
        || line.starts_with("Thread ") && line[7..].split_once(' ').is_some_and(|(id, rest)| !id.is_empty() && rest.starts_with("still has no "))
}

/// A folded notice's line: its first line with words; a Workbench notice's reads as the thread's title and the first
/// of the person's words.
pub fn notice_start(body: &str) -> String {
    let lines: Vec<String> = body.split('\n').map(plain_line).filter(|line| !line.is_empty()).collect();
    let first = lines.first().cloned().unwrap_or_default();
    let title = first.strip_prefix("Thread ").and_then(|rest| {
        let (id, after) = rest.split_once(' ')?;
        if id.is_empty() || id.chars().any(char::is_whitespace) {
            return None;
        }
        let quoted = after.strip_prefix('"')?;
        let end = quoted.find('"')?;
        Some(quoted[..end].to_owned())
    });
    let Some(title) = title else { return first };
    match lines.iter().skip(1).find(|line| !thread_chrome(line)) {
        Some(said) => format!("{title}: {said}"),
        None => title,
    }
}

/// The notice a message is, or `None` when it is anything else (the person's own words among them).
pub fn split_app_notice(message: &str) -> Option<AppNotice> {
    const OPEN: &str = "<app-notice source=\"";
    const CLOSE: &str = "</app-notice>";
    if !message.starts_with(OPEN) || !message.ends_with(&format!("\n{CLOSE}")) {
        return None;
    }
    let quote = message[OPEN.len()..].find("\">\n")? + OPEN.len();
    let source = &message[OPEN.len()..quote];
    let body_end = message.len() - CLOSE.len() - 1;
    if quote + 3 > body_end {
        return None;
    }
    let body = &message[quote + 3..body_end];
    let source_ok = source.len() <= 32
        && source.starts_with(|c: char| c.is_ascii_lowercase())
        && source.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !source_ok || body.contains('<') || body.trim().is_empty() {
        return None;
    }
    Some(AppNotice {
        source: source.to_owned(),
        text: body.replace("&gt;", ">").replace("&lt;", "<").replace("&amp;", "&"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_round_as_javascript_does() {
        assert_eq!(fmt_duration(1250.0), "1.3s");
        assert_eq!(fmt_duration(999.5), "1000ms");
        assert_eq!(fmt_tokens(1050.0), "1.1k");
    }
}
