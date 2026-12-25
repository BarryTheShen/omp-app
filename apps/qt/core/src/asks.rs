//! What omp waits on in a chat: its dialogs (a tool's approval, a choice, yes or no, a text, an editor, its questions),
//! kept as the web app's store keeps them (`apps/ui/src/chat/store.ts`, `addRequest`, `restoreRequests`, `ui_cancel`,
//! `ui_answered`); an approval's choices and details as its card shows them (`apps/ui/src/chat/asks.ts`); and what Stop
//! hands back to the message box (`apps/ui/src/chat/restored.ts`, the composer's `restoreMessages`).
//!
//! Those open as the chat opens come from the server's list (`openRequests`): the open's replay of the events cannot tell
//! open dialogs from answered ones. Later ones come by the events.

use serde_json::{json, Value};

fn str_of<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// A dialog a person answers (`ui.*`), as against the calls of the app's tools.
fn is_dialog(request: &Value) -> bool {
    str_of(request, "method").is_some_and(|method| method.starts_with("ui."))
}

/// The dialogs open in a chat, oldest first: the card shows the first.
#[derive(Default)]
pub struct Asks {
    open: Vec<Value>,
}

impl Asks {
    /// The server's list at the open (`[{seq, request}]`): its dialogs first, then any that came by events since.
    pub fn restore(&mut self, listed: &[Value]) {
        let restored: Vec<Value> =
            listed.iter().map(|item| item["request"].clone()).filter(is_dialog).collect();
        let ids: Vec<&str> = restored.iter().filter_map(|request| str_of(request, "id")).collect();
        let kept: Vec<Value> = self
            .open
            .iter()
            .filter(|request| !str_of(request, "id").is_some_and(|id| ids.contains(&id)))
            .cloned()
            .collect();
        self.open = restored.into_iter().chain(kept).collect();
    }

    /// One payload of the chat's events. Whether the open dialogs changed.
    pub fn apply(&mut self, payload: &Value) -> bool {
        match str_of(payload, "kind") {
            Some("host_request") => {
                let request = &payload["request"];
                let Some(id) = str_of(request, "id") else { return false };
                if !is_dialog(request) || self.open.iter().any(|open| str_of(open, "id") == Some(id)) {
                    return false;
                }
                self.open.push(request.clone());
                true
            }
            Some("event") => match str_of(&payload["event"], "type") {
                // omp closed the dialog itself, or another page answered it.
                Some("ui_cancel" | "ui_answered") => {
                    str_of(&payload["event"], "requestId").is_some_and(|id| self.remove(id))
                }
                _ => false,
            },
            _ => false,
        }
    }

    /// Whether every dialog of `told` is among these.
    pub fn holds(&self, told: &Asks) -> bool {
        told.open.iter().all(|request| self.open.iter().any(|open| open["id"] == request["id"]))
    }

    /// The dialog answered here. Whether it was open.
    pub fn remove(&mut self, id: &str) -> bool {
        let before = self.open.len();
        self.open.retain(|open| str_of(open, "id") != Some(id));
        self.open.len() != before
    }

    /// The open dialogs as the card draws them (`view`).
    pub fn view(&self) -> Value {
        Value::Array(self.open.iter().map(view).collect())
    }
}

/// omp's choices for a tool approval in omp's order: each grant, each grant's "always", Approve (Approve Once beside
/// grants), the session's, Deny. Each with its words, its answer, and how it looks (`once`, `deny`, `other`).
pub fn approval_choices(prompt: &Value) -> Vec<Value> {
    let grants = prompt["grants"].as_array().cloned().unwrap_or_default();
    let mut choices = Vec::new();
    for grant in &grants {
        let answer = json!({ "grant": grant["scope"], "always": false });
        choices.push(json!({ "label": grant["label"], "answer": answer, "kind": "other" }));
    }
    for grant in &grants {
        let answer = json!({ "grant": grant["scope"], "always": true });
        choices.push(json!({ "label": grant["alwaysLabel"], "answer": answer, "kind": "other" }));
    }
    let approve = if grants.is_empty() { "Approve" } else { "Approve Once" };
    choices.push(json!({ "label": approve, "answer": "once", "kind": "once" }));
    if let Some(session) = str_of(prompt, "session") {
        choices.push(json!({ "label": session, "answer": "session", "kind": "other" }));
    }
    choices.push(json!({ "label": "Deny", "answer": "deny", "kind": "deny" }));
    choices
}

/// What an approval shows under its title: omp's lines after the first, the short version or all of it.
pub fn approval_details(prompt: &Value, full: bool) -> String {
    let text = str_of(prompt, if full { "full" } else { "compact" }).unwrap_or_default();
    text.split('\n').skip(1).collect::<Vec<_>>().join("\n").trim().to_owned()
}

/// A dialog as its card draws it: its id, method, title and params, and an approval's choices and details.
fn view(request: &Value) -> Value {
    let method = str_of(request, "method").unwrap_or_default();
    let params = &request["params"];
    let mut card = json!({ "id": request["id"], "method": method, "params": params });
    match method {
        "ui.approve" => {
            let prompt = &params["prompt"];
            let title = str_of(prompt, "compact").and_then(|text| text.split('\n').next()).unwrap_or_default();
            card["title"] = json!(if title.is_empty() { "Allow this tool?" } else { title });
            card["choices"] = json!(approval_choices(prompt));
            card["details"] = json!(approval_details(prompt, false));
            card["fullDetails"] = json!(approval_details(prompt, true));
            card["hasMore"] = json!(prompt["full"] != prompt["compact"]);
            card["grants"] = json!(prompt["grants"].as_array().map_or(0, Vec::len));
        }
        _ => card["title"] = json!(str_of(params, "title").unwrap_or_default()),
    }
    card
}

const NOTICE_OPEN: &str = "<app-notice source=\"";
const NOTICE_CLOSE: &str = "</app-notice>";
const CONTEXT_OPEN: &str = "<host-context ";

/// A notice something other than the person put into the chat (`splitAppNotice`): its whole text is one block.
fn is_app_notice(message: &str) -> bool {
    let Some(rest) = message.strip_prefix(NOTICE_OPEN) else { return false };
    if !message.ends_with(&format!("\n{NOTICE_CLOSE}")) {
        return false;
    }
    let Some(quote) = rest.find("\">\n") else { return false };
    let source = &rest[..quote];
    let body = &message[NOTICE_OPEN.len() + quote + 3..message.len() - NOTICE_CLOSE.len() - 1];
    let source_ok = source.chars().next().is_some_and(|first| first.is_ascii_lowercase())
        && source.len() <= 32
        && source.chars().all(|char| char.is_ascii_lowercase() || char.is_ascii_digit() || char == '-');
    source_ok && !body.contains('<') && !body.trim().is_empty()
}

/// What the person typed, without the context a side panel sent after it (a block that ends the message).
fn typed_text(message: &str) -> &str {
    match message.rfind(CONTEXT_OPEN) {
        Some(0) => "",
        Some(at) if message[..at].ends_with("\n\n") => &message[..at - 2],
        _ => message,
    }
}

/// The message box after Stop gave back the messages still queued (`[{text, images?}]`): each one's typed text that the
/// box does not hold already, then what the box held, a blank line between them. A notice is not the person's: it
/// stays out.
pub fn restored_text(messages: &[Value], current: &str) -> String {
    let held = format!("\n\n{current}\n\n");
    let mut parts: Vec<String> = messages
        .iter()
        .filter_map(|message| str_of(message, "text"))
        .filter(|text| !is_app_notice(text))
        .map(|text| typed_text(text).to_owned())
        .filter(|part| !held.contains(&format!("\n\n{part}\n\n")))
        .collect();
    parts.push(current.to_owned());
    parts.into_iter().filter(|part| !part.trim().is_empty()).collect::<Vec<_>>().join("\n\n")
}

/// The messages given back to the box (Stop's queue, an edited message) as the box takes them (`restoreMessages`): each
/// one's typed text with its pictures (`{text, images}`); a notice is not the person's and stays out.
pub fn given_back(messages: &[Value]) -> Vec<Value> {
    messages
        .iter()
        .filter_map(|message| Some((str_of(message, "text")?, message)))
        .filter(|(text, _)| !is_app_notice(text))
        .map(|(text, message)| {
            json!({ "text": typed_text(text), "images": message["images"].as_array().cloned().unwrap_or_default() })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asked(id: &str, method: &str) -> Value {
        json!({ "kind": "host_request", "request": { "id": id, "method": method, "params": { "title": id } } })
    }

    fn ids(asks: &Asks) -> Vec<String> {
        asks.view().as_array().unwrap().iter().map(|card| card["id"].as_str().unwrap().to_owned()).collect()
    }

    #[test]
    fn dialogs_come_live_once_each_and_go_when_omp_or_another_page_closes_them() {
        let mut asks = Asks::default();
        assert!(asks.apply(&asked("r1", "ui.select")));
        assert!(!asks.apply(&asked("r1", "ui.select")));
        assert!(!asks.apply(&asked("t1", "tool.call")), "a tool's call is not a person's to answer");
        assert!(asks.apply(&asked("r2", "ui.confirm")));
        assert_eq!(ids(&asks), ["r1", "r2"]);
        assert!(asks.apply(&json!({ "kind": "event", "event": { "type": "ui_answered", "requestId": "r1" } })));
        assert!(asks.apply(&json!({ "kind": "event", "event": { "type": "ui_cancel", "requestId": "r2" } })));
        assert!(ids(&asks).is_empty());
    }

    #[test]
    fn the_servers_list_at_the_open_comes_first_and_keeps_those_asked_since() {
        let mut asks = Asks::default();
        asks.apply(&asked("late", "ui.input"));
        asks.apply(&asked("both", "ui.input"));
        asks.restore(&[
            json!({ "seq": 3, "request": { "id": "both", "method": "ui.input", "params": {} } }),
            json!({ "seq": 1, "request": { "id": "tool", "method": "tool.call", "params": {} } }),
        ]);
        assert_eq!(ids(&asks), ["both", "late"]);
        assert!(asks.remove("both"));
        assert!(!asks.remove("both"));
    }

    #[test]
    fn a_dialog_opened_after_the_list_was_asked_for_is_missed_from_it() {
        let (mut told, mut asks) = (Asks::default(), Asks::default());
        told.apply(&asked("r1", "ui.select"));
        asks.restore(&[]);
        assert!(!asks.holds(&told));
        asks.restore(&[json!({ "seq": 1, "request": { "id": "r1", "method": "ui.select", "params": {} } })]);
        assert!(asks.holds(&told));
        // Answered as the chat opened: nothing to ask for.
        told.apply(&json!({ "kind": "event", "event": { "type": "ui_answered", "requestId": "r1" } }));
        assert!(Asks::default().holds(&told));
    }

    #[test]
    fn an_approval_offers_omps_choices_in_omps_order() {
        let plain = json!({ "full": "Run bash\nls", "compact": "Run bash\nls" });
        let labels = |prompt: &Value| -> Vec<String> {
            approval_choices(prompt).iter().map(|choice| choice["label"].as_str().unwrap().to_owned()).collect()
        };
        assert_eq!(labels(&plain), ["Approve", "Deny"]);
        let granted = json!({
            "full": "Write file\n/a/b.ts\nmore", "compact": "Write file\n/a/b.ts", "session": "Approve for this session",
            "grants": [{ "scope": "folder", "label": "Approve Directory: /a", "alwaysLabel": "Always Approve Directory: /a" }],
        });
        assert_eq!(
            labels(&granted),
            ["Approve Directory: /a", "Always Approve Directory: /a", "Approve Once", "Approve for this session", "Deny"]
        );
        assert_eq!(approval_choices(&granted)[1]["answer"], json!({ "grant": "folder", "always": true }));
        assert_eq!(approval_details(&granted, false), "/a/b.ts");
        assert_eq!(approval_details(&granted, true), "/a/b.ts\nmore");
        let card = view(&json!({ "id": "a", "method": "ui.approve", "params": { "prompt": granted } }));
        assert_eq!((card["title"].as_str(), card["hasMore"].as_bool()), (Some("Write file"), Some(true)));
    }

    #[test]
    fn stop_gives_back_what_was_typed_once_and_never_a_notice() {
        let notice = "<app-notice source=\"wake\">\nTime to check\n</app-notice>";
        let with_context = "look here\n\n<host-context host=\"zen\" kind=\"page\" title=\"t\">\n</host-context>";
        let messages = [json!({ "text": "first" }), json!({ "text": notice }), json!({ "text": with_context })];
        assert_eq!(restored_text(&messages, ""), "first\n\nlook here");
        assert_eq!(restored_text(&messages, "first"), "look here\n\nfirst");
        assert_eq!(restored_text(&[], "kept"), "kept");
        assert!(!is_app_notice("<app-notice source=\"Wake\">\nx\n</app-notice>"));
        let picture = json!({ "type": "image", "data": "AAAA", "mimeType": "image/png" });
        let back = given_back(&[json!({ "text": with_context, "images": [picture] }), json!({ "text": notice })]);
        assert_eq!(back, vec![json!({ "text": "look here", "images": [picture] })]);
        assert_eq!(given_back(&[json!({ "text": "plain" })]), vec![json!({ "text": "plain", "images": [] })]);
    }
}
