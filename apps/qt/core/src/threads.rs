//! Workbench's threads (`A0.threads`), kept current as the web app's panel keeps them (`panels/workbench/threads.ts`):
//! the list is read once per connection (only what changed since the one held, from a server that can say), then each
//! `changed` puts the thread's new summary in its place, or the list is read again when the change cannot be placed; a thread shown is read, then kept with the new summary when no entry was
//! added, else read again. `tests/threads.rs` holds `with_change`, `with_news` and `after_change` to the web app's own
//! functions.

use std::cmp::Ordering;

use serde_json::{json, Value};

use crate::client::{CallError, Connection};
use crate::pressed::Press;

/// The port, and the stream every device hears a thread change on.
pub const PORT: &str = "A0.threads";
pub const CHANGED: &str = "A0.threads/changed";

/// What a call makes of the thread it names, as the person's own changes to one do (the web's `threadEdits`): the fields of
/// its summary as they will be, `pinnedAt` null for no pin; a chat it is shared with or not any more is `share`, and what a
/// question of it needs `questionType`, one that waits for the person after all `clockStopped`, each the call's own
/// arguments (`with_shares`, `with_types`, `with_clocks`). None for any other call.
pub fn edit_of(method: &str, args: &Value, now: u64) -> Option<Value> {
    let field = |name: &str| Some(json!({ name: args[name] }));
    match method {
        "setPinned" => Some(json!({ "pinnedAt": (args["pinned"] == true).then_some(now) })),
        "setTitle" => field("title"),
        "setKind" => field("kind"),
        "setState" => field("state"),
        "setTags" => field("tags"),
        "share" => Some(json!({ "share": args })),
        "setQuestionType" => Some(json!({ "questionType": args })),
        "stopQuestionClock" => Some(json!({ "clockStopped": args })),
        _ => None,
    }
}

/// A thread's summary with what was pressed on it since (the web's `withEdits`).
pub fn with_edits(summary: &mut Value, edits: &[Press<Value>]) {
    let Some(summary) = summary.as_object_mut() else { return };
    for edit in edits {
        if summary.get("id").and_then(Value::as_str) != Some(&edit.on) {
            continue;
        }
        let beside = |fields: &&serde_json::Map<String, Value>| {
            ["share", "questionType", "clockStopped"].iter().any(|name| fields.contains_key(*name))
        };
        let Some(fields) = edit.makes.as_object().filter(|fields| !beside(fields)) else { continue };
        for (field, value) in fields {
            if value.is_null() {
                summary.remove(field);
            } else {
                summary.insert(field.clone(), value.clone());
            }
        }
    }
}

/// The chats that share threads (`thread-shares`) with what was pressed on them since.
pub fn with_shares(shares: &Value, edits: &[Press<Value>]) -> Value {
    let mut shares = shares.clone();
    for args in edits.iter().filter_map(|edit| edit.makes.get("share")) {
        share(&mut shares, args);
    }
    shares
}

/// Shares a thread with a chat, or takes it off it, as `share`'s arguments `{id, chat, on}` say.
pub fn share(shares: &mut Value, args: &Value) {
    let (Some(shares), Some(id)) = (shares.as_object_mut(), args["id"].as_str()) else { return };
    let thread = shares.entry(id).or_insert_with(|| json!({ "with": [] }));
    let Some(with) = thread["with"].as_array_mut() else { return };
    with.retain(|chat| *chat != args["chat"]);
    if args["on"] == true {
        with.push(args["chat"].clone());
    }
}

/// What each question that waits needs of the person, `{thread: {"ask/question": type}}`, as the status hub's
/// `question-types` has it: `decide`, `tell` or `do`. A word this app does not know reads as `decide`: no question is left
/// out for it (the contracts' `WorkThreadQuestionTypes`).
pub fn question_types(section: &Value) -> Value {
    let mut types = section.as_object().cloned().unwrap_or_default();
    types.retain(|_, own| own.is_object());
    for word in types.values_mut().filter_map(Value::as_object_mut).flat_map(|own| own.values_mut()) {
        if !matches!(word.as_str(), Some("tell" | "do")) {
            *word = "decide".into();
        }
    }
    Value::Object(types)
}

/// The types with what was pressed on them since.
pub fn with_types(types: &Value, edits: &[Press<Value>]) -> Value {
    let mut types = types.clone();
    for args in edits.iter().filter_map(|edit| edit.makes.get("questionType")) {
        set_type(&mut types, args);
    }
    types
}

/// Gives a question the type `setQuestionType`'s arguments say; one that waits no more has none.
pub fn set_type(types: &mut Value, args: &Value) {
    let [Some(thread), Some(ask), Some(question)] = ["id", "ask", "questionId"].map(|name| args[name].as_str()) else { return };
    if let Some(held) = types.get_mut(thread).and_then(|own| own.get_mut(format!("{ask}/{question}"))) {
        *held = args["type"].clone();
    }
}

/// A question that has its answer, or was put away, has no type any more, as `answer`'s or `putAway`'s arguments name it.
pub fn waits_no_more(types: &mut Value, args: &Value) {
    let [Some(thread), Some(ask), Some(question)] = ["id", "ask", "questionId"].map(|name| args[name].as_str()) else { return };
    if let Some(own) = types.get_mut(thread).and_then(Value::as_object_mut) {
        own.remove(&format!("{ask}/{question}"));
    }
}

/// The questions that go ahead by themselves, `{thread: {"ask/question": {at, pick, undo}}}`, as the status hub's
/// `question-clocks` has them; what is no clock is left out (the contracts' `WorkThreadQuestionClocks`).
pub fn question_clocks(section: &Value) -> Value {
    let mut clocks = section.as_object().cloned().unwrap_or_default();
    clocks.retain(|_, own| own.is_object());
    for own in clocks.values_mut().filter_map(Value::as_object_mut) {
        own.retain(|_, clock| clock["at"].is_number() && clock["pick"].is_string() && clock["undo"].is_string());
    }
    Value::Object(clocks)
}

/// The clocks without those the person stopped since.
pub fn with_clocks(clocks: &Value, edits: &[Press<Value>]) -> Value {
    let mut clocks = clocks.clone();
    for args in edits.iter().filter_map(|edit| edit.makes.get("clockStopped")) {
        stop_clock(&mut clocks, args);
    }
    clocks
}

/// Takes the clock off the question that `stopQuestionClock`'s arguments name.
pub fn stop_clock(clocks: &mut Value, args: &Value) {
    let [Some(thread), Some(ask), Some(question)] = ["id", "ask", "questionId"].map(|name| args[name].as_str()) else { return };
    if let Some(own) = clocks.get_mut(thread).and_then(Value::as_object_mut) {
        own.remove(&format!("{ask}/{question}"));
    }
}

/// The list with a changed thread as the change has it, in the server's order (latest entry first); `None` when the list
/// must be read again instead: the main chat changed, the server sent no summary, or the thread's chat is one the list
/// does not name yet (the web's `withChange`).
pub fn with_change(list: &Value, change: &Value) -> Option<Value> {
    let summary = change.get("summary")?;
    if change["id"].is_null() {
        return None;
    }
    let owner = &summary["owner"];
    if !owner.is_null() {
        let named = list["chats"].as_array().is_some_and(|chats| chats.iter().any(|chat| chat["threadId"] == *owner));
        if !named {
            return None;
        }
    }
    with_threads(list.clone(), std::slice::from_ref(summary))
}

/// The list held with what the server says changed since its stamp (an answer with `since: "found"`; the web's
/// `withNews`).
pub fn with_news(list: &Value, news: &Value) -> Option<Value> {
    let mut next = list.clone();
    let fields = next.as_object_mut()?;
    for (name, value) in news.as_object()? {
        if name != "threads" && name != "since" {
            fields.insert(name.clone(), value.clone());
        }
    }
    with_threads(next, news["threads"].as_array()?)
}

/// The list with these threads as they are now, in the server's order: the latest entry first.
fn with_threads(mut next: Value, moved: &[Value]) -> Option<Value> {
    let is_moved = |id: &Value| moved.iter().any(|thread| thread["id"] == *id);
    let mut threads = std::mem::take(next.get_mut("threads")?.as_array_mut()?);
    threads.retain(|thread| !is_moved(&thread["id"]));
    threads.extend(moved.iter().cloned());
    // Newest first; the same time, the greater id first (as the web app sorts them).
    threads.sort_by(|left, right| {
        let (left_at, right_at) = (left["updatedAt"].as_f64().unwrap_or(0.0), right["updatedAt"].as_f64().unwrap_or(0.0));
        right_at.partial_cmp(&left_at).unwrap_or(Ordering::Equal).then_with(|| {
            let (left_id, right_id) = (left["id"].as_str().unwrap_or(""), right["id"].as_str().unwrap_or(""));
            if right_id < left_id { Ordering::Less } else { Ordering::Greater }
        })
    });
    next["threads"] = Value::Array(threads);
    // A thread named only by id (closed long ago) that moved is listed whole from now on. `get_mut`: indexing a list
    // without `left` would add `"left": null` to it.
    if let Some(groups) = next.get_mut("left").and_then(Value::as_array_mut) {
        for group in groups {
            if let Some(ids) = group["ids"].as_array_mut() {
                ids.retain(|id| !is_moved(id));
            }
        }
    }
    Some(next)
}

/// A shown thread (`{summary, entries}`) after a change, without reading it again: the new summary over the entries it
/// shows, when no entry was added, or with the one entry the change carries appended; `None`: read it (an older server
/// sends no entry; a change missed meanwhile leaves a gap) (the web's `afterChange`). The person's words under its entries
/// (`quotes`) stay: a change that brings others carries no entry.
pub fn after_change(shown: Option<&Value>, change: &Value) -> Option<Value> {
    let shown = shown?;
    let summary = change.get("summary")?;
    let entries = shown["entries"].as_array()?;
    let count = summary["entries"].as_u64()?;
    let with = |entries: Vec<Value>| {
        let mut next = serde_json::json!({ "summary": summary, "entries": entries });
        keep_quotes(&mut next, Some(shown));
        next
    };
    if count == entries.len() as u64 {
        return Some(with(entries.clone()));
    }
    let entry = change.get("entry")?;
    if count != entries.len() as u64 + 1 || entries.iter().any(|each| each["id"] == entry["id"]) {
        return None;
    }
    let mut grown = entries.clone();
    grown.push(entry.clone());
    Some(with(grown))
}

/// What the list is asked with: the threads, the main chat, the owning chats' names and the briefing. Unless `all`, the
/// start list: open threads and closed ones active lately, the other closed ones only by id (`left`), as the web app
/// reads it at start (a whole list was 256 KB, 304 of its 353 threads closed). From a server that can say what changed
/// (`host.threads-since`), only that, by the stamp of the list `held`; empty when that one lacks what is asked for.
pub fn asked(held: Option<&Value>, all: bool, says_changes: bool) -> Value {
    let mut args = if all { serde_json::json!({}) } else { serde_json::json!({ "closed": "recent" }) };
    if says_changes {
        let whole = |list: &&Value| !all || list.get("left").is_none();
        args["since"] = held.filter(whole).and_then(|list| list["stamp"].as_str()).unwrap_or_default().into();
    }
    args
}

/// A server that sends only the entries after the ones a reader holds.
const TAILS: &str = "host.thread-tails";
/// A server that looks up the person's own words where a chat says they stand.
const QUOTES: &str = "host.quotes";
/// About what one piece of the threads read ahead brings, before compression: half a second of a slow line.
const AHEAD_PIECE: usize = 16 * 1024;

/// How many of a read thread's entries are as the server has them, for it to send only those after them: none of one opened
/// here, whose first entry is this app's own making until the thread is read once (the web's `entriesHeld`).
pub fn held(read: &Value) -> usize {
    let entries = read["entries"].as_array().map_or(&[][..], Vec::as_slice);
    entries.first().filter(|first| first["at"] == read["summary"]["createdAt"]).map_or(0, |_| entries.len())
}

/// The person's words of the read held stay under its entries until others are read.
fn keep_quotes(read: &mut Value, held: Option<&Value>) {
    if let Some(quotes) = held.and_then(|held| held.get("quotes")) {
        read["quotes"] = quotes.clone();
    }
}

/// The person's words under what was posted in one thread (`of`: `{id}`) or in a chat's open ones (`{owner}`), by thread and
/// entry; `None` when the server does not say (the web's `readQuotes`).
pub async fn read_quotes(connection: &Connection, of: Value) -> Option<serde_json::Map<String, Value>> {
    if !connection.has_capability(QUOTES) {
        return None;
    }
    match connection.call(PORT, "quotes", of).await.ok()?["threads"].take() {
        Value::Object(threads) => Some(threads),
        _ => None,
    }
}

/// A thread from what came of it: its `entries`, after the first `from` of the ones held when it says so, and the
/// person's words held.
pub fn joined(held: Option<&Value>, mut came: Value) -> Value {
    let from = came["from"].as_u64().and_then(|from| usize::try_from(from).ok()).unwrap_or(0);
    if let Some(came) = came.as_object_mut() {
        came.remove("from");
    }
    keep_quotes(&mut came, held);
    let Some(before) = held.and_then(|held| held["entries"].as_array()).filter(|_| from > 0) else { return came };
    if let Some(rest) = came["entries"].as_array_mut() {
        rest.splice(0..0, before.iter().take(from).cloned());
    }
    came
}

/// One thread: its summary, every entry and the person's words under them (`quotes`); of one `kept` here, only the entries
/// after its own come over the link.
pub async fn read(connection: &Connection, id: &str, kept: Option<Value>) -> Result<Value, CallError> {
    let have = kept.as_ref().filter(|_| connection.has_capability(TAILS)).map_or(0, held);
    let mut args = serde_json::json!({ "id": id });
    if have > 0 {
        args["have"] = have.into();
    }
    let words = read_quotes(connection, serde_json::json!({ "id": id }));
    let (came, words) = tokio::join!(connection.call(PORT, "read", args), words);
    let mut read = joined(kept.as_ref(), came?);
    if let (Some(mut words), Some(fields)) = (words, read.as_object_mut()) {
        match words.remove(id) {
            Some(quotes) => fields.insert("quotes".to_owned(), quotes),
            None => fields.remove("quotes"),
        };
    }
    Ok(read)
}

/// One chat's open threads (`{threads: [{summary, entries, from?}], more?}`, each for `joined`), read once the chat opened so
/// any of them shows at once; `have` (thread id → entry count) names those this computer holds already: the server leaves
/// one out when its count is the same, and sends of the others what comes after (the web's `preloadOpenThreads`).
pub async fn read_open(connection: &Connection, owner: &str, have: &serde_json::Map<String, Value>) -> Result<Value, CallError> {
    let mut args = serde_json::json!({ "owner": owner, "have": have });
    if connection.has_capability(TAILS) {
        args["tails"] = true.into();
        args["piece"] = AHEAD_PIECE.into();
    }
    connection.call(PORT, "readOpen", args).await
}

/// Whether a thread stands in a chat's Workbench: its own, or one shared with it (`thread-shares`; `threads.mjs` `isOf`).
pub fn is_of(summary: &Value, chat: &str, shares: &Value) -> bool {
    summary["owner"] == chat || shared_chats(summary, shares).any(|with| with == chat)
}

/// The chats a thread is shared with, beside the one that owns it.
pub fn shared_chats<'a>(summary: &Value, shares: &'a Value) -> impl Iterator<Item = &'a str> {
    let shared = summary["id"].as_str().and_then(|id| shares.get(id));
    shared.and_then(|shared| shared["with"].as_array()).into_iter().flatten().filter_map(Value::as_str)
}

/// Whether the list names every chat that shares a thread; one it does not name is read with the list.
pub fn names_all(list: &Value, shares: &Value) -> bool {
    let named = |chat: &Value| list["chats"].as_array().is_none_or(|chats| chats.iter().any(|one| one["threadId"] == *chat));
    let each = shares.as_object().into_iter().flat_map(|shares| shares.values());
    each.filter_map(|shared| shared["with"].as_array()).flatten().all(named)
}

/// Every thread's id in the list, for the ids named in texts (`threads.mjs` `knownIds`): sorted, so the string stays the same
/// while only the threads themselves change. Threads closed long ago, named by id alone in the start list, count too.
pub fn ids(list: &Value) -> String {
    let whole = list["threads"].as_array().into_iter().flatten().filter_map(|thread| thread["id"].as_str());
    let left = list["left"].as_array().into_iter().flatten().filter_map(|group| group["ids"].as_array()).flatten();
    let mut ids: Vec<&str> = whole.chain(left.filter_map(Value::as_str)).collect();
    ids.sort_unstable();
    ids.join(" ")
}

/// How many open threads hold a question the person can answer: what they have to do themselves (`types`) is not counted
/// (`threads.mjs` `toAnswer`).
pub fn waiting(list: &Value, types: &Value) -> i32 {
    let answers = |thread: &&Value| {
        let own = thread["id"].as_str().and_then(|id| types.get(id)).and_then(Value::as_object);
        let to_do = own.map_or(0, |own| own.values().filter(|word| *word == "do").count() as u64);
        thread["state"] == "open" && thread["unanswered"].as_u64().unwrap_or(0) > to_do
    };
    i32::try_from(list["threads"].as_array().into_iter().flatten().filter(answers).count()).unwrap_or(i32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn what_was_pressed_on_a_thread_shows_in_it() {
        let mut presses = crate::pressed::Pressed::default();
        let mut press = |id: &str, method: &str, args: Value| {
            presses.press(id, edit_of(method, &args, 5).unwrap(), id);
        };
        press("a", "setPinned", json!({ "id": "a", "pinned": true }));
        press("a", "setTitle", json!({ "id": "a", "title": "Second" }));
        press("a", "setState", json!({ "id": "a", "state": "closed" }));
        press("b", "setPinned", json!({ "id": "b", "pinned": false }));
        press("b", "setTags", json!({ "id": "b", "tags": ["x"] }));
        let shown = |mut summary: Value| {
            with_edits(&mut summary, presses.now());
            summary
        };
        assert_eq!(
            shown(json!({ "id": "a", "title": "First", "state": "open", "tags": [] })),
            json!({ "id": "a", "title": "Second", "state": "closed", "tags": [], "pinnedAt": 5 })
        );
        assert_eq!(shown(json!({ "id": "b", "pinnedAt": 3, "tags": [] })), json!({ "id": "b", "tags": ["x"] }));
        let other = json!({ "id": "c", "pinnedAt": 3 });
        assert_eq!(shown(other.clone()), other);
        assert_eq!(edit_of("message", &json!({ "id": "a", "text": "x" }), 5), None);
    }

    #[test]
    fn a_threads_later_entries_go_after_the_ones_held() {
        let entries = |ids: &[&str]| json!(ids.iter().enumerate().map(|(at, id)| json!({ "id": id, "at": at })).collect::<Vec<_>>());
        let kept = json!({ "summary": { "createdAt": 0, "entries": 2 }, "entries": entries(&["a", "b"]) });
        assert_eq!(held(&kept), 2);
        // One opened here has an entry of the app's own making, with the time it was sent.
        assert_eq!(held(&json!({ "summary": { "createdAt": 5 }, "entries": entries(&["e1"]) })), 0);
        let summary = json!({ "createdAt": 0, "entries": 3 });
        let next = joined(Some(&kept), json!({ "summary": summary, "entries": [{ "id": "c", "at": 9 }], "from": 2 }));
        assert_eq!(next["summary"]["entries"], 3);
        assert_eq!(next["entries"].as_array().unwrap().iter().map(|entry| entry["id"].as_str().unwrap()).collect::<Vec<_>>(), ["a", "b", "c"]);
        assert_eq!(next.get("from"), None);
        // Read from its start, it is what came: the thread was put back, or an older server answered.
        assert_eq!(joined(Some(&kept), json!({ "entries": [], "from": 0 }))["entries"], json!([]));
        assert_eq!(joined(Some(&kept), json!({ "entries": entries(&["x"]) }))["entries"][0]["id"], "x");
    }

    #[test]
    fn a_shared_thread_is_of_each_of_its_chats() {
        let shares = json!({ "t1": { "with": ["b", "c"] } });
        let shared = json!({ "id": "t1", "owner": "a" });
        assert!(["a", "b", "c"].iter().all(|chat| is_of(&shared, chat, &shares)));
        assert!(!is_of(&shared, "d", &shares));
        assert!(!is_of(&json!({ "id": "t2", "owner": "a" }), "b", &shares));
        // An older server shares nothing.
        assert!(!is_of(&shared, "b", &Value::Null));
        let list = json!({ "chats": [{ "threadId": "a" }, { "threadId": "b" }] });
        assert!(!names_all(&list, &shares));
        assert!(names_all(&list, &json!({ "t1": { "with": ["b"] } })));
        assert!(names_all(&list, &Value::Null));
    }

    #[test]
    fn a_thread_shared_with_a_chat_or_taken_off_it_is_so_at_the_press() {
        let mut pressed = crate::pressed::Pressed::default();
        for (id, chat, on) in [("t1", "c", true), ("t1", "b", false), ("t2", "a", true)] {
            let share = edit_of("share", &json!({ "id": id, "chat": chat, "on": on }), 1).unwrap();
            pressed.press(id, share, id);
        }
        let shares = json!({ "t1": { "with": ["b"], "steps": { "s": "b" } } });
        let shown = with_shares(&shares, pressed.now());
        assert_eq!(shown, json!({ "t1": { "with": ["c"], "steps": { "s": "b" } }, "t2": { "with": ["a"] } }));
        // The thread itself is as it was.
        let mut summary = json!({ "id": "t1", "title": "One" });
        with_edits(&mut summary, pressed.now());
        assert_eq!(summary, json!({ "id": "t1", "title": "One" }));
    }

    #[test]
    fn what_a_question_needs_is_read_and_a_word_not_known_is_one_to_decide() {
        let read = question_types(&json!({ "t1": { "a/1": "do", "a/2": "tell", "b/1": "dream" }, "t2": { "c/1": 5 }, "t3": null }));
        assert_eq!(read, json!({ "t1": { "a/1": "do", "a/2": "tell", "b/1": "decide" }, "t2": { "c/1": "decide" } }));
        assert_eq!(question_types(&Value::Null), json!({}));
        // Answered or put away, one waits no more; the others do.
        let mut left = read;
        waits_no_more(&mut left, &json!({ "id": "t1", "ask": "a", "questionId": "2", "until": 5 }));
        assert_eq!(left, json!({ "t1": { "a/1": "do", "b/1": "decide" }, "t2": { "c/1": "decide" } }));
    }

    #[tokio::test(start_paused = true)]
    async fn a_question_waits_for_the_person_at_the_press_and_goes_ahead_again_when_refused() {
        let clock = json!({ "at": 5, "pick": "Yes", "undo": "Say so." });
        let clocks = question_clocks(&json!({ "t1": { "a/1": clock, "a/2": { "at": "soon" }, "a/3": clock }, "t2": null }));
        assert_eq!(clocks, json!({ "t1": { "a/1": clock, "a/3": clock } }));
        let pressed = std::sync::Mutex::new(crate::pressed::Pressed::default());
        let args = json!({ "id": "t1", "ask": "a", "questionId": "1" });
        let turn = pressed.lock().unwrap().press("t1", edit_of("stopQuestionClock", &args, 1).unwrap(), "t1");
        let shown = || with_clocks(&clocks, pressed.lock().unwrap().now());
        assert_eq!(shown(), json!({ "t1": { "a/3": clock } }));
        // The thread itself is as it was.
        let mut summary = json!({ "id": "t1", "title": "One" });
        with_edits(&mut summary, pressed.lock().unwrap().now());
        assert_eq!(summary, json!({ "id": "t1", "title": "One" }));
        let refused = async { Err::<(), _>("This question no longer waits.") };
        crate::pressed::send(&pressed, turn, refused, |_| std::future::ready(()), || {}).await;
        assert_eq!(shown(), clocks);
    }

    #[tokio::test(start_paused = true)]
    async fn a_question_moved_to_another_type_is_so_at_the_press_and_back_when_refused() {
        let types = json!({ "t1": { "a/1": "do", "a/2": "tell" } });
        let pressed = std::sync::Mutex::new(crate::pressed::Pressed::default());
        let press = |question: &str, to: &str| {
            let args = json!({ "id": "t1", "ask": "a", "questionId": question, "type": to });
            pressed.lock().unwrap().press("t1", edit_of("setQuestionType", &args, 1).unwrap(), "t1")
        };
        let turn = press("1", "decide");
        let shown = || with_types(&types, pressed.lock().unwrap().now());
        assert_eq!(shown(), json!({ "t1": { "a/1": "decide", "a/2": "tell" } }));
        // The thread itself is as it was.
        let mut summary = json!({ "id": "t1", "title": "One" });
        with_edits(&mut summary, pressed.lock().unwrap().now());
        assert_eq!(summary, json!({ "id": "t1", "title": "One" }));
        let refused = async { Err::<(), _>("This question no longer waits.") };
        crate::pressed::send(&pressed, turn, refused, |_| std::future::ready(()), || {}).await;
        assert_eq!(shown(), types);
        // One answered meanwhile waits no more, and gets none.
        let _turn = press("3", "decide");
        assert_eq!(shown(), types);
    }

    #[test]
    fn a_thread_with_only_things_to_do_does_not_wait_for_an_answer() {
        let list = json!({ "threads": [
            { "id": "t1", "state": "open", "unanswered": 2 },
            { "id": "t2", "state": "open", "unanswered": 1 },
        ] });
        assert_eq!(waiting(&list, &json!({ "t1": { "a/1": "do", "a/2": "tell" }, "t2": { "b/1": "do" } })), 1);
        // The types come a moment after the list, or never from an older server.
        assert_eq!(waiting(&list, &json!({})), 2);
        assert_eq!(waiting(&list, &Value::Null), 2);
    }

    #[test]
    fn a_change_from_a_chat_the_list_does_not_name_reads_the_list_again() {
        let list = json!({ "threads": [], "mainChat": null, "chats": [{ "threadId": "a", "title": null }] });
        let summary = json!({ "id": "t1", "owner": "b", "updatedAt": 5 });
        assert_eq!(with_change(&list, &json!({ "id": "t1", "at": 5, "summary": summary })), None);
        let mine = json!({ "id": "t1", "owner": "a", "updatedAt": 5 });
        let next = with_change(&list, &json!({ "id": "t1", "at": 5, "summary": mine })).unwrap();
        assert_eq!(next["threads"][0]["id"], "t1");
    }

    #[test]
    fn a_change_carrying_its_entry_is_appended_and_a_gap_is_read_again() {
        let shown = json!({ "summary": { "id": "t", "entries": 1 }, "entries": [{ "id": "e1" }] });
        let next = after_change(
            Some(&shown),
            &json!({ "id": "t", "summary": { "id": "t", "entries": 2 }, "entry": { "id": "e2" } }),
        )
        .unwrap();
        assert_eq!(next["entries"], json!([{ "id": "e1" }, { "id": "e2" }]));
        let gap = json!({ "id": "t", "summary": { "id": "t", "entries": 3 }, "entry": { "id": "e3" } });
        assert_eq!(after_change(Some(&shown), &gap), None);
        let older = json!({ "id": "t", "summary": { "id": "t", "entries": 2 } });
        assert_eq!(after_change(Some(&shown), &older), None);
        let seen = json!({ "id": "t", "summary": { "id": "t", "entries": 1, "seenAt": 4 } });
        assert_eq!(after_change(Some(&shown), &seen).unwrap()["summary"]["seenAt"], 4);
    }

    #[test]
    fn the_ids_are_every_threads_in_one_order_and_only_open_ones_with_a_question_wait() {
        let list = |state: &str| json!({
            "threads": [
                { "id": "mxb", "state": state, "unanswered": 1 },
                { "id": "mxa", "state": "closed", "unanswered": 2 },
                { "id": "mxc", "state": "open", "unanswered": 0 },
            ],
            "left": [{ "owner": "a", "ids": ["mxold2", "mxold1"] }, { "owner": "b", "ids": [] }],
        });
        assert_eq!(ids(&list("open")), "mxa mxb mxc mxold1 mxold2");
        assert_eq!(ids(&list("open")), ids(&list("closed")));
        assert_eq!((waiting(&list("open"), &Value::Null), waiting(&list("closed"), &Value::Null)), (1, 0));
        assert_eq!((ids(&Value::Null), waiting(&Value::Null, &Value::Null)), (String::new(), 0));
    }

    #[test]
    fn a_thread_named_only_by_id_that_moves_is_listed_whole() {
        let list = json!({
            "threads": [], "mainChat": null, "chats": [{ "threadId": "a", "title": null }],
            "left": [{ "owner": "a", "ids": ["old-1", "old-2"] }],
        });
        let reopened = json!({ "id": "old-1", "owner": "a", "updatedAt": 9, "state": "open" });
        let next = with_change(&list, &json!({ "id": "old-1", "at": 9, "summary": reopened })).unwrap();
        assert_eq!(next["threads"][0]["id"], "old-1");
        assert_eq!(next["left"], json!([{ "owner": "a", "ids": ["old-2"] }]));
    }
}
