//! The desktop app's chat against the web app's store: for each chat in `fixtures/events.json` (a window of its file,
//! then the server's events, with the rows and the status the web app's own `ChatStore` showed at each mark),
//! `ChatState` must give the same rows and the same status (the working line's step and start, the pause, whether the
//! turn goes on, the toast) at the same marks.

use omp_core::chat::{ChatState, CutResult};
use omp_core::services::Service;
use omp_core::rows::{build_rows, shape, transcript, Row};
use omp_core::view::{call_results, view_row};
use serde_json::{json, Value};
use std::collections::HashMap;

#[test]
fn every_mark_shows_the_web_apps_rows() {
    let chats: Value = serde_json::from_str(include_str!("fixtures/events.json")).expect("events.json is JSON");
    let chats = chats.as_array().expect("a list of chats");
    assert!(chats.len() >= 8);
    let mut failures = Vec::new();
    for chat in chats {
        let now = chat["now"].as_i64().unwrap();
        let mut state = ChatState::new(move || now);
        state.set_window(chat["window"].as_array().cloned().unwrap_or_default(), chat["hasOlder"] == true, false);
        let mut marks = chat["snaps"].as_array().unwrap().iter();
        for step in chat["steps"].as_array().unwrap() {
            if step.get("snap").is_none() {
                state.apply(&step["payload"]);
                continue;
            }
            let mark = marks.next().expect("a mark for each snap");
            let rows: Vec<Value> = transcript(&state.snapshot(), &mut HashMap::new(), true).iter().map(shape).collect();
            let expected = mark["rows"].as_array().cloned().unwrap_or_default();
            if rows != expected {
                failures.push(format!(
                    "{} / {}:\n  web:  {}\n  rust: {}",
                    chat["name"],
                    mark["name"],
                    serde_json::to_string(&expected).unwrap(),
                    serde_json::to_string(&rows).unwrap()
                ));
            }
            let status = state.status().to_json();
            if status != mark["status"] {
                failures.push(format!(
                    "{} / {} (status):\n  web:  {}\n  rust: {}",
                    chat["name"],
                    mark["name"],
                    mark["status"],
                    status
                ));
            }
        }
    }
    assert!(failures.is_empty(), "rows or status differ from the web app's store:\n{}", failures.join("\n"));
}

#[test]
fn an_older_window_goes_in_front_without_repeating_what_is_shown() {
    let entry = |id: &str, time: i64| {
        serde_json::json!({"type": "message", "id": id, "message": {"role": "user", "content": [], "timestamp": time}})
    };
    let mut state = ChatState::new(|| 0);
    state.set_window(vec![entry("b", 2), entry("c", 3)], true, false);
    assert_eq!(state.oldest_id(), Some("b"));
    state.prepend_window(vec![entry("a", 1), entry("b", 2)], false);
    assert_eq!(state.oldest_id(), Some("a"));
    assert!(!state.has_older());
    assert_eq!(state.snapshot().entries.len(), 3);
    // The newest window read again keeps the older entries loaded above it.
    state.set_window(vec![entry("b", 2), entry("c", 3), entry("d", 4)], true, false);
    assert_eq!(state.snapshot().entries.len(), 4);
    assert!(!state.has_older());
}

#[test]
fn a_window_read_since_the_newest_entry_adds_only_what_is_new() {
    let entry = |id: &str, time: i64| {
        serde_json::json!({"type": "message", "id": id, "message": {"role": "user", "content": [], "timestamp": time}})
    };
    let ids = |state: &ChatState| -> Vec<String> {
        state.snapshot().entries.iter().map(|entry| entry["id"].as_str().unwrap_or_default().to_owned()).collect()
    };
    let mut state = ChatState::new(|| 0);
    state.set_window(vec![entry("a", 1), entry("b", 2)], true, false);
    assert_eq!(state.newest_file_id().as_deref(), Some("b"));
    assert!(state.extend_window("b", vec![entry("c", 3)]));
    assert_eq!(ids(&state), ["a", "b", "c"]);
    assert!(state.has_older(), "what is above the window stays to be read");
    assert!(state.extend_window("c", Vec::new()));
    assert_eq!(ids(&state), ["a", "b", "c"]);
    assert!(!state.extend_window("gone", Vec::new()), "an entry no longer shown is read whole");
    assert_eq!(ids(&state), ["a", "b", "c"]);
}

#[test]
fn the_kept_copy_is_the_newest_entries_that_fit() {
    let entries: Vec<Value> = ["a", "b", "c"].iter().map(|id| serde_json::json!({ "id": id, "text": "x".repeat(100) })).collect();
    let refs: Vec<&Value> = entries.iter().collect();
    let size = entries[2].to_string().len();
    let (kept, left_out) = omp_core::kept::kept_tail(&refs, size * 2 + 1);
    assert_eq!(kept.iter().map(|entry| entry["id"].as_str().unwrap()).collect::<Vec<_>>(), ["b", "c"]);
    assert!(left_out);
    let (kept, left_out) = omp_core::kept::kept_tail(&refs, 10);
    assert_eq!(kept.len(), 1, "the newest entry stays even alone over the budget");
    assert!(left_out);
    let (kept, left_out) = omp_core::kept::kept_tail(&refs, 1 << 20);
    assert_eq!(kept.len(), 3);
    assert!(!left_out);
}

#[test]
fn a_sign_in_page_shows_until_the_sign_in_ends() {
    let mut state = ChatState::new(|| 0);
    assert_eq!(state.sign_in(), Value::Null);
    let opened = |instructions: Option<&str>| {
        let mut event = serde_json::json!({ "type": "ui_open_url", "url": "https://example.com/device" });
        if let Some(words) = instructions {
            event["instructions"] = serde_json::json!(words);
        }
        serde_json::json!({ "kind": "event", "event": event })
    };
    state.apply(&opened(Some("Enter the code ABCD")));
    assert_eq!(state.sign_in(), serde_json::json!({ "url": "https://example.com/device", "instructions": "Enter the code ABCD" }));
    // A page without instructions replaces it whole; the status the web app compares stays as it was.
    state.apply(&opened(None));
    assert_eq!(state.sign_in(), serde_json::json!({ "url": "https://example.com/device" }));
    assert!(state.status().to_json().get("signIn").is_none());
    state.clear_sign_in();
    assert_eq!(state.sign_in(), Value::Null);
}

#[test]
fn restores_the_last_plan_proposal_until_a_user_message() {
    let entry = |role: &str, content: Value| serde_json::json!({
        "type": "message",
        "message": { "role": role, "content": content },
    });
    let assistant = entry("assistant", serde_json::json!([{
        "type": "toolCall",
        "id": "call-1",
        "arguments": { "command": "propose" },
    }]));
    let result = serde_json::json!({
        "type": "message",
        "message": {
            "role": "toolResult",
            "toolName": "bash",
            "toolCallId": "call-1",
            "details": {
                "toolCommands": [{
                    "tool": "propose",
                    "mode": "execute",
                    "exitCode": 0,
                    "inner": { "planFilePath": "local://plans/fix-the-login-plan.md" },
                }],
            },
        },
    });
    let expected = serde_json::json!({
        "call": "call-1",
        "planFilePath": "local://plans/fix-the-login-plan.md",
        "title": "plans/fix-the-login",
    });
    let mut state = ChatState::new(|| 0);
    state.set_window(vec![assistant.clone(), result.clone()], false, false);
    assert_eq!(state.waiting_proposal(), Some(expected));

    let user = entry("user", serde_json::json!([]));
    state.set_window(vec![assistant, result, user], false, false);
    assert_eq!(state.waiting_proposal(), None);
}

#[test]
fn an_opened_cards_cut_result_is_found_by_its_call_and_put_back_whole() {
    let result = |cut: bool| {
        let mut message = serde_json::json!({
            "role": "toolResult", "toolCallId": "call-1", "toolName": "todo",
            "content": [{"type": "text", "text": "ok"}], "details": {}, "isError": false, "timestamp": 2
        });
        if cut {
            message["detailsCut"] = serde_json::json!(true);
        } else {
            message["details"] = serde_json::json!({"phases": [{"name": "Build", "tasks": []}]});
        }
        serde_json::json!({"type": "message", "id": "r1", "message": message})
    };
    let user = serde_json::json!({"type": "message", "id": "u1", "message": {"role": "user", "content": [], "timestamp": 1}});
    let mut state = ChatState::new(|| 0);
    state.set_window(vec![user, result(true)], false, false);
    assert_eq!(state.cut_parts("call-1"), [CutResult::Entry("r1".into())]);
    assert_eq!(state.cut_parts("call-2"), []);
    assert!(state.replace_entry(result(false)));
    // Whole now: nothing more to read, and the rows carry its details.
    assert_eq!(state.cut_parts("call-1"), []);
    let shown = state.snapshot().entries;
    assert_eq!(shown.len(), 2);
    assert_eq!(shown[1]["message"]["details"]["phases"][0]["name"], "Build");
    assert!(!state.replace_entry(serde_json::json!({"type": "message", "id": "gone", "message": {}})));
}

#[test]
fn a_message_just_sent_is_known_by_its_words_among_those_that_came_after() {
    let said = |id: &str, text: &str, at: i64| {
        serde_json::json!({"type": "message", "id": id, "message": {"role": "user", "content": [{"type": "text", "text": text}], "timestamp": at}})
    };
    let mut state = ChatState::new(|| 0);
    state.set_window(vec![said("u1", "yes", 1_000)], false, false);
    let after = state.newest_time().unwrap();
    // The same words from a moment before are another message.
    assert!(state.copy_of("yes", 0, after).is_none());
    state.set_window(vec![said("u1", "yes", 1_000), said("u2", "yes\n\n<added by an extension>", 1_400)], false, false);
    assert!(state.copy_of(" yes", 0, after).is_some());
    assert!(state.copy_of("no", 0, after).is_none());
}

/// A light window (`host.window-light`): a step's line only, no thinking, a long notice's start.
#[test]
fn what_a_light_window_left_out_is_named_for_its_row_and_comes_when_opened() {
    let reply = |content: Value| json!({ "type": "message", "id": "a1", "message": { "role": "assistant", "content": content } });
    let result = json!({ "type": "message", "id": "r1",
        "message": { "role": "toolResult", "toolCallId": "c1", "toolName": "bash", "content": [], "outputCut": true } });
    let notice = json!({ "type": "custom_message", "id": "n1", "customType": "note", "display": true,
        "content": "The start of it", "contentCut": true });
    let mut state = ChatState::new(|| 0);
    state.set_window(
        vec![
            reply(json!([
                { "type": "thinking", "thinking": "", "thinkingCut": true, "part": 0 },
                { "type": "toolCall", "id": "c1", "name": "bash", "arguments": { "command": "echo" }, "argsCut": true },
                { "type": "toolCall", "id": "c2", "name": "read", "arguments": { "path": "a.ts" } },
            ])),
            result,
            notice,
        ],
        false,
        false,
    );
    let rows = |state: &ChatState, grouping: bool| -> Vec<Value> {
        let snapshot = state.snapshot();
        let results = call_results(&snapshot.entries, &snapshot.active_tools);
        let rows = transcript(&snapshot, &mut HashMap::new(), grouping);
        rows.iter().map(|row| view_row(row, &results)).filter(|row| !row.is_null()).collect()
    };
    let plain = rows(&state, false);
    assert_eq!(plain[0]["thinkingCut"], "a1");
    assert_eq!(plain[0]["calls"][0]["result"]["cut"], true);
    let note = plain.last().unwrap();
    assert_eq!((&note["cut"], &note["folds"]), (&json!("n1"), &json!(true)));
    let grouped = rows(&state, true);
    let group = grouped.iter().find(|row| row["kind"] == "group").unwrap();
    let thought = group["items"].as_array().unwrap().iter().find(|item| item["kind"] == "thinking").unwrap();
    assert_eq!(thought["cut"], "a1");
    // Its card reads the result, and the reply for the whole command.
    assert_eq!(state.cut_parts("c1"), [CutResult::Entry("r1".into()), CutResult::Entry("a1".into())]);

    assert!(state.replace_entry(reply(json!([
        { "type": "thinking", "thinking": "First look at the files." },
        { "type": "toolCall", "id": "c1", "name": "bash", "arguments": { "command": "echo a long command" } },
    ]))));
    assert_eq!(state.cut_parts("c1"), [CutResult::Entry("r1".into())]);
    let plain = rows(&state, false);
    assert_eq!((&plain[0]["thinkingCut"], &plain[0]["thinking"]), (&json!(""), &json!("First look at the files.")));
}

/// omp's own word of what it does (`get_state`), for a chat opened in the middle of a turn whose start the server's
/// replay no longer held, or whose link came back during one.
#[test]
fn what_was_read_whole_stays_whole_when_the_chats_end_is_read_again() {
    let reply = |id: &str, args: Value, cut: bool| {
        let mut call = json!({ "type": "toolCall", "id": "c1", "name": "bash", "arguments": args });
        if cut {
            call["argsCut"] = json!(true);
        }
        json!({ "type": "message", "id": id, "message": { "role": "assistant", "content": [call], "timestamp": 5 } })
    };
    let result = |id: &str, call: &str, words: Option<&str>| {
        let mut message = json!({ "role": "toolResult", "toolCallId": call, "toolName": "bash", "content": [], "timestamp": 7 });
        match words {
            Some(words) => message["content"] = json!([{ "type": "text", "text": words }]),
            None => message["outputCut"] = json!(true),
        }
        json!({ "type": "message", "id": id, "message": message })
    };
    let mut state = ChatState::new(|| 0);
    state.set_window(vec![reply("r1", json!({}), true)], false, false);
    // The result came by an event, and is read by its call as the step is opened, the reply by its id.
    state.apply(&json!({ "kind": "event", "event": { "type": "message_end", "message": result("", "c1", None)["message"] } }));
    assert!(state.replace_entry(result("t1", "c1", Some("all of it"))));
    assert!(state.replace_entry(reply("r1", json!({ "command": "echo all" }), false)));
    assert!(state.cut_parts("c1").is_empty());
    // The turn ends: the file's end comes as its closed rows show it, with a step more, of the same millisecond.
    state.set_window(vec![reply("r1", json!({}), true), result("t1", "c1", None), result("t2", "c2", None)], false, true);
    let ids: Vec<&str> = state.window_entries().iter().map(|entry| entry["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["r1", "t1", "t2"]);
    assert!(state.cut_parts("c1").is_empty(), "the open step");
    assert_eq!(state.window_entries()[1]["message"]["content"][0]["text"], "all of it");
    assert_eq!(state.window_entries()[0]["message"]["content"][0]["arguments"]["command"], "echo all");
    assert_eq!(state.cut_parts("c2"), [CutResult::Entry("t2".into())]);
    // And once more, by its id in the file.
    state.set_window(vec![reply("r1", json!({}), true), result("t1", "c1", None)], false, true);
    assert!(state.cut_parts("c1").is_empty());
}

#[test]
fn a_chat_opened_during_a_turn_it_did_not_see_begin_shows_that_omp_works() {
    let event = |kind: &str| json!({ "kind": "event", "event": { "type": kind } });
    let works = |state: &ChatState| state.snapshot().working;
    let mut state = ChatState::new(|| 7);
    let asked = state.turns();
    state.set_state_flags(&json!({ "isStreaming": true, "isCompacting": false }), asked);
    assert!(works(&state));
    state.apply(&event("agent_end"));
    assert!(!works(&state));
    // The turn ended after the read was asked: what it said then is old.
    state.set_state_flags(&json!({ "isStreaming": true }), asked);
    assert!(!works(&state));
    // The other way round: one that ended while the link was down stops showing as working.
    state.apply(&event("agent_start"));
    let asked = state.turns();
    state.set_state_flags(&json!({ "isStreaming": false, "pausedAt": 5 }), asked);
    assert!(!works(&state));
    // A message on its way begins a turn yet; a server of before the field says nothing.
    state.expect_turn();
    let asked = state.turns();
    state.set_state_flags(&json!({ "isStreaming": false }), asked);
    state.set_state_flags(&Value::Null, asked);
    assert!(works(&state));
}

#[test]
fn of_steps_that_end_at_the_same_moment_each_shows_its_result() {
    let result = |call: &str| json!({ "role": "toolResult", "toolCallId": call, "toolName": "bash",
        "content": [{ "type": "text", "text": call }], "isError": false, "timestamp": 5 });
    let user = json!({ "type": "message", "id": "u1", "message": { "role": "user", "content": "go", "timestamp": 1 } });
    let mut state = ChatState::new(|| 0);
    state.set_window(vec![user.clone()], false, false);
    for call in ["c1", "c2"] {
        state.apply(&json!({ "kind": "event", "event": { "type": "message_end", "message": result(call) } }));
    }
    let shown = |state: &ChatState| -> Vec<String> {
        state.snapshot().entries.iter().filter_map(|entry| entry["message"]["toolCallId"].as_str().map(str::to_owned)).collect()
    };
    assert_eq!(shown(&state), ["c1", "c2"]);
    // A window of the file that has the first only.
    let read = json!({ "type": "message", "id": "r1", "message": result("c1") });
    state.set_window(vec![user, read], false, true);
    assert_eq!(shown(&state), ["c1", "c2"]);
}

#[test]
fn a_notice_said_again_is_one_row_and_closing_it_names_all_its_events() {
    let said = |text: &str| json!({ "kind": "event", "event": { "type": "command_output", "text": text } });
    let mut state = ChatState::new(|| 7);
    for seq in [4, 5, 9] {
        state.hear(&said("Nothing to retry."), seq);
    }
    state.hear(&said("Another word."), 10);
    // The app's own words have no number, and are not taken for a command's.
    state.say_error("The link was lost.".into());
    let notices = state.snapshot().notices;
    assert_eq!(notices.iter().map(|notice| &*notice.text).collect::<Vec<_>>(), ["Nothing to retry.", "Another word.", "The link was lost."]);
    assert_eq!(state.dismiss_notice(notices[0].id), [4, 5, 9]);
    assert_eq!(state.dismiss_notice(notices[0].id), [0u64; 0]);
    assert_eq!(state.dismiss_notice(notices[2].id), [0u64; 0]);
    assert_eq!(state.snapshot().notices.len(), 1);
}

#[test]
fn a_retry_leaves_no_row_and_a_warning_said_with_every_turn_stands_where_it_was_said_last() {
    let event = |event: Value| json!({ "kind": "event", "event": event });
    let printed = |text: &str| event(json!({ "type": "command_output", "text": text }));
    let warning = event(json!({ "type": "notice", "level": "error", "message": "disk full", "source": "session-persistence" }));
    let say = |at: u64| {
        let reply = json!({ "role": "assistant", "content": [{ "type": "text", "text": "A reply." }], "timestamp": at });
        event(json!({ "type": "message_end", "message": reply }))
    };
    let mut state = ChatState::new(|| 7);
    let events = [say(1), warning.clone(), printed("Retrying the last failed turn."), printed("Active tools: bash"), say(2), warning];
    for (seq, event) in (2..).zip(&events) {
        state.hear(event, seq);
    }
    let notices = state.snapshot().notices;
    let shown: Vec<_> = notices.iter().map(|notice| (&*notice.text, &*notice.seqs)).collect();
    assert_eq!(shown, [("Active tools: bash", &[5][..]), ("session-persistence: disk full", &[3, 7])]);
    assert_ne!(notices[0].after, notices[1].after);
}

#[test]
fn a_missing_sign_in_is_said_once_and_goes_once_signed_in() {
    let missing = "No API key for provider: anthropic";
    let notice = |text: &str| json!({ "kind": "event", "event": { "type": "notice", "level": "warning", "message": text } });
    let user = json!({ "type": "message", "id": "u1", "message": { "role": "user", "timestamp": 1, "content": "hello" } });
    let failed = json!({ "type": "message", "id": "a1", "message": {
        "role": "assistant", "timestamp": 2, "content": [], "stopReason": "error", "errorMessage": missing,
    } });
    let notices = |state: &ChatState| {
        build_rows(&state.snapshot()).iter().filter(|row| matches!(row, Row::Notice { .. })).count()
    };
    // Short enough for a toast, it still stays as a row.
    let mut state = ChatState::new(|| 7);
    state.set_window(vec![user.clone()], false, true);
    state.hear(&notice("Claude is signed out on the app's computer. Sign in to go on."), 4);
    assert!(state.status().toast.is_none());
    assert_eq!(notices(&state), 1);
    // The chat's last word says the same: the notice is not drawn beside it.
    state.set_window(vec![user, failed], false, true);
    state.hear(&notice("A GitHub Copilot account was signed out automatically."), 5);
    assert_eq!(notices(&state), 1);
    assert_eq!(state.signed_in("Claude"), [4]);
    assert_eq!(state.status().toast.map(|toast| toast.text).as_deref(), Some("Signed in to Claude."));
    assert_eq!(state.snapshot().notices.len(), 1);
}

#[test]
fn a_chats_services_are_one_row_a_new_one_brings_it_to_the_newest_place() {
    let service = |port: u64| Service { id: format!("s{port}"), program: Some("python3".into()), port };
    let texts = |state: &ChatState| state.snapshot().notices.into_iter().map(|notice| notice.text).collect::<Vec<_>>();
    let mut state = ChatState::new(|| 7);
    state.set_services(&[service(3000)]);
    state.say_error("omp stopped".into());
    state.set_services(&[service(3000), service(3001)]);
    assert_eq!(texts(&state), ["omp stopped", "python3 is listening on ports 3000 and 3001. They open on your paired devices."]);
    let id = state.snapshot().notices[1].id;
    assert!(state.is_services(id) && !state.is_services(state.snapshot().notices[0].id));
    // One stops: the row stays where it is, as the one it was.
    state.say_error("Another word.".into());
    state.set_services(&[service(3001)]);
    let notices = state.snapshot().notices;
    assert_eq!((notices[1].id, &*notices[1].text), (id, "python3 is listening on port 3001. It opens on your paired devices."));
    state.set_services(&[]);
    assert_eq!(texts(&state), ["omp stopped", "Another word."]);
    state.set_services(&[]);
    assert_eq!(texts(&state).len(), 2);
}
