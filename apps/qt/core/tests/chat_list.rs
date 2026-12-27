//! The chat list's sections and marks, case by case from the web app's sidebar (`Sidebar.tsx` 217-256, 461-477).

use omp_core::chat_list::{ChatList, read_folded, title_of, toggle_folded};
use serde_json::{Value, json};

const FOLDER: &str = "/home/u/proj";

fn session(id: &str, title: &str, running: bool) -> Value {
    json!({
        "id": id,
        "displayTitle": title,
        "sessionFile": format!("{FOLDER}/.omp/{id}.jsonl"),
        "cwd": FOLDER,
        "turn": if running { "running" } else { "idle" },
    })
}

fn list(sessions: Vec<Value>) -> ChatList {
    let mut chats = ChatList::new(FOLDER);
    chats.read_sessions(&json!({ "sessions": sessions }));
    chats
}

/// Each section's label with its rows' ids.
fn shape(chats: &ChatList) -> Vec<(String, Vec<String>)> {
    chats
        .sections()
        .as_array()
        .unwrap()
        .iter()
        .map(|section| {
            let ids = section["rows"].as_array().unwrap().iter().map(|row| row["id"].as_str().unwrap().to_owned()).collect();
            (section["label"].as_str().unwrap().to_owned(), ids)
        })
        .collect()
}

fn row(chats: &ChatList, id: &str) -> Value {
    chats
        .sections()
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|section| section["rows"].as_array().unwrap().clone())
        .find(|row| row["id"] == id)
        .unwrap()
}

fn running(id: &str, folder: &str, state: &str) -> Value {
    json!({ "threadId": id, "folder": folder, "title": format!("{id} title"), "sessionFile": format!("{folder}/{id}.jsonl"), "state": state })
}

fn strs(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|id| (*id).to_owned()).collect()
}

#[test]
fn running_chats_come_first_each_part_in_the_servers_order() {
    let chats = list(vec![session("a", "A", false), session("b", "B", true), session("c", "C", false), session("d", "D", true)]);
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), strs(&["b", "d", "a", "c"]))]);
}

#[test]
fn a_pin_pressed_shows_before_the_server_has_it() {
    let mut chats = list(vec![session("a", "A", false), session("b", "B", false)]);
    chats.read_pins(&json!({ "pins": [{ "sessionId": "b" }], "revision": "r1" }));
    let presses = chats.presses();
    presses.lock().unwrap().press("a", true, "pins");
    presses.lock().unwrap().press("b", false, "pins");
    assert_eq!(shape(&chats), vec![("Pinned".to_owned(), strs(&["a"])), ("Chats".to_owned(), strs(&["b"]))]);
    presses.lock().unwrap().press("a", false, "pins");
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), strs(&["a", "b"]))]);
    // What the server has is as it was.
    assert_eq!(chats.pin_revision(), Some("r1"));
}

#[test]
fn in_each_section_those_that_wait_come_first_then_those_that_run() {
    let ids = ["a", "b", "c", "d", "e", "f"];
    let mut chats = list(ids.iter().map(|id| session(id, id, ["b", "e"].contains(id))).collect());
    let pins = ["a", "b", "c"].map(|id| json!({ "sessionId": id }));
    chats.read_pins(&json!({ "pins": pins, "revision": "r1" }));
    chats.read_running(&json!({ "chats": [running("c", FOLDER, "waiting"), running("f", FOLDER, "waiting")] }));
    assert_eq!(shape(&chats), vec![("Pinned".to_owned(), strs(&["c", "b", "a"])), ("Chats".to_owned(), strs(&["f", "e", "d"]))]);
    assert_eq!(row(&chats, "c")["pinned"], true);
    assert_eq!(chats.pin_revision(), Some("r1"));
}

#[test]
fn the_mark_is_waiting_then_paused_then_running_then_continuing() {
    let mut chats = list(vec![session("w", "W", true), session("p", "P", true), session("r", "R", true), session("c", "C", false), session("n", "N", false)]);
    chats.read_running(&json!({ "chats": [running("w", FOLDER, "waiting"), running("r", FOLDER, "working")] }));
    chats.read_paused(&json!({ "chats": [{ "id": "w" }, { "id": "p" }] }));
    chats.read_continuing(&json!({ "chats": [{ "id": "r", "continuesAt": 5 }, { "id": "c", "continuesAt": 6 }] }));
    assert_eq!(row(&chats, "w")["mark"], "waiting");
    assert_eq!(row(&chats, "p")["mark"], "paused");
    assert_eq!(row(&chats, "r")["mark"], "running");
    assert_eq!(row(&chats, "c")["mark"], "continuing");
    assert_eq!(row(&chats, "n")["mark"], Value::Null);
}

#[test]
fn a_chat_starting_without_a_file_heads_chats_until_its_file_is_listed() {
    let mut chats = list(vec![session("a", "A", false)]);
    chats.running_changed("new1", true);
    // A chat kept ready has no id of its own yet: no row.
    chats.running_changed("provisional-1", true);
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), strs(&["new1", "a"]))]);
    assert_eq!(row(&chats, "new1")["mark"], "running");
    assert_eq!(row(&chats, "new1")["menu"], false);
    // The next read lists its file: one row, the saved one.
    chats.read_sessions(&json!({ "sessions": [session("new1", "First words", true), session("a", "A", false)] }));
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), strs(&["new1", "a"]))]);
    assert_eq!(row(&chats, "new1")["title"], "First words");
}

#[test]
fn chats_of_other_folders_stand_after_this_ones_running_ones_with_their_folders_name() {
    let mut chats = list(vec![session("a", "A", false), session("b", "B", true)]);
    chats.running_changed("new", true);
    chats.read_running(&json!({ "chats": [running("x", "/home/u/other/", "working"), running("a", FOLDER, "idle")] }));
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), strs(&["new", "b", "x", "a"]))]);
    assert_eq!(row(&chats, "x")["place"], "other");
    assert_eq!(row(&chats, "x")["mark"], "running");
    // An idle chat of this folder stops at once; one that works asks first.
    assert_eq!(row(&chats, "a")["stop"], "now");
    assert_eq!(row(&chats, "x")["stop"], "ask");
}

#[test]
fn events_move_the_marks_and_pins_without_a_read() {
    let mut chats = list(vec![session("a", "A", false)]);
    chats.pause_changed("a", true);
    assert_eq!(row(&chats, "a")["mark"], "paused");
    chats.pause_changed("a", false);
    chats.continue_changed("a", Some(7));
    assert_eq!(row(&chats, "a")["mark"], "continuing");
    chats.pinned("a", &json!({ "pinned": true, "revision": "r2" }));
    assert_eq!(shape(&chats)[0], ("Pinned".to_owned(), strs(&["a"])));
    assert_eq!(chats.pin_revision(), Some("r2"));
    assert_eq!(chats.saved_file("a"), Some((format!("{FOLDER}/.omp/a.jsonl").as_str(), FOLDER)));
}

#[test]
fn titles_fall_back_to_the_first_message_then_new_chat() {
    assert_eq!(title_of(&json!({"displayTitle": "Fix it", "title": "🔧 Fix it"})), "Fix it");
    assert_eq!(title_of(&json!({"displayTitle": null, "title": null, "firstPrompt": "why"})), "why");
    assert_eq!(title_of(&json!({"displayTitle": "  ", "title": null, "firstPrompt": null})), "New chat");
}

#[test]
fn folded_sections_are_kept_in_a_file() {
    let dir = std::env::temp_dir().join(format!("omp-list-folded-{}", std::process::id()));
    let path = dir.join("state").join("list-folded.json");
    assert!(read_folded(&path).is_empty());
    assert_eq!(toggle_folded(&path, "Pinned"), vec!["Pinned".to_owned()]);
    assert_eq!(toggle_folded(&path, "Chats"), vec!["Pinned".to_owned(), "Chats".to_owned()]);
    assert_eq!(toggle_folded(&path, "Pinned"), vec!["Chats".to_owned()]);
    assert_eq!(read_folded(&path), vec!["Chats".to_owned()]);
    omp_core::kept::settle();
    std::fs::write(&path, "{not a list").unwrap();
    assert!(read_folded(&path).is_empty());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_chats_continue_time_and_usage_pause_are_kept_for_its_window() {
    let mut chats = list(vec![session("a", "A", false), session("b", "B", false)]);
    chats.read_continuing(&json!({ "chats": [{ "id": "a", "continuesAt": 1_800 }] }));
    assert_eq!(chats.continues_at("a"), Some(1_800));
    chats.continue_changed("a", None);
    assert_eq!(chats.continues_at("a"), None);
    assert_eq!(row(&chats, "a")["mark"], Value::Null);
    // Its own mark, and a usage rule's hold of a chat without one.
    let hold = json!({ "providerId": "anthropic", "until": null });
    chats.read_usage(
        &json!({ "chats": [{ "id": "a", "percent": 95, "hold": null }] }),
        &json!({ "chats": [{ "id": "a", "hold": hold, "continuesAt": null }, { "id": "b", "hold": hold, "continuesAt": null }] }),
    );
    assert_eq!(chats.usage_pause("a"), Some(&json!({ "percent": 95, "hold": null })));
    assert_eq!(chats.usage_pause("b"), Some(&json!({ "percent": null, "hold": hold })));
    chats.usage_changed("b", &Value::Null, &Value::Null);
    assert_eq!(chats.usage_pause("b"), None);
}

#[test]
fn a_search_shows_the_older_chats_it_read_after_the_first_page_and_lets_them_go_after() {
    let mut chats = ChatList::new(FOLDER);
    chats.read_sessions(&json!({ "sessions": [session("new", "New one", false)], "nextCursor": "a.1.x.new" }));
    assert_eq!(chats.first_cursor().as_deref(), Some("a.1.x.new"));
    // A page read while no search is on is not kept.
    chats.add_older(&json!({ "sessions": [session("old", "Old one", false)] }));
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), vec!["new".to_owned()])]);
    chats.set_searching(true);
    // A chat the first page holds too (the list was read again meanwhile) shows once.
    chats.add_older(&json!({ "sessions": [session("old", "Old one", false), session("new", "New one", false)] }));
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), vec!["new".to_owned(), "old".to_owned()])]);
    assert_eq!(row(&chats, "old")["sessionFile"], json!(format!("{FOLDER}/.omp/old.jsonl")));
    chats.set_searching(false);
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), vec!["new".to_owned()])]);
    chats.read_sessions(&json!({ "sessions": [session("new", "New one", false)], "nextCursor": null }));
    assert_eq!(chats.first_cursor(), None);
}

/// A chat last written at this minute.
fn written(id: &str, minute: u32) -> Value {
    let mut chat = session(id, &format!("{id} title"), false);
    chat["updatedAt"] = json!(format!("2026-12-25T00:{minute:02}:00.000Z"));
    chat
}

#[test]
fn a_chat_being_deleted_has_no_row_wherever_it_stands() {
    let mut chats = ChatList::new(FOLDER);
    let page = json!({ "sessions": [written("a", 9), written("b", 8)], "pinned": [written("old", 1)], "nextCursor": "a.1.x.b" });
    chats.read_sessions(&page);
    chats.read_pins(&json!({ "pins": [{ "sessionId": "old" }], "revision": "r1" }));
    chats.set_searching(true);
    chats.add_older(&json!({ "sessions": [written("older", 2)] }));
    let leaving = chats.leaving();
    for id in ["b", "old", "older"] {
        leaving.lock().unwrap().press(id, (), id);
    }
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), strs(&["a"]))]);
    // The list read again while the server still has them.
    chats.read_sessions(&page);
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), strs(&["a"]))]);
    // Its file is still known: it is what is deleted.
    assert!(chats.saved_file("b").is_some());
}

#[tokio::test]
async fn the_kept_list_is_without_a_chat_from_the_press_that_deletes_it_and_has_it_again_when_refused() {
    let mut chats = ChatList::new(FOLDER);
    let kept = json!({ "folder": FOLDER, "sections": "[]", "chats": "[1]" });
    // Not read yet: what is kept is all there is.
    assert_eq!(chats.kept_now(kept.clone()), None);
    chats.read_sessions(&json!({ "sessions": [written("a", 9), written("b", 8)] }));
    let ids = |chats: &ChatList| {
        let now = chats.kept_now(kept.clone()).unwrap();
        assert_eq!((&now["folder"], &now["chats"]), (&kept["folder"], &kept["chats"]));
        let sections: Value = serde_json::from_str(now["sections"].as_str().unwrap()).unwrap();
        sections[0]["rows"].as_array().unwrap().iter().map(|row| row["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>()
    };
    let leaving = chats.leaving();
    let turn = leaving.lock().unwrap().press("a", (), "a");
    assert_eq!(ids(&chats), strs(&["b"]));
    omp_core::pressed::send(&leaving, turn, async { Err::<(), _>("refused") }, |_| async {}, || {}).await;
    assert_eq!(ids(&chats), strs(&["a", "b"]));
    assert_eq!(chats.kept_now(json!({ "folder": "/elsewhere", "sections": "[]" })), None);
}

#[test]
fn a_pinned_chat_older_than_the_page_stands_in_pinned_and_can_be_opened_renamed_and_deleted() {
    let mut chats = ChatList::new(FOLDER);
    chats.read_sessions(&json!({ "sessions": [written("a", 9), written("b", 8)], "pinned": [written("old", 1)], "nextCursor": "a.1.x.b" }));
    chats.read_pins(&json!({ "pins": [{ "sessionId": "b" }, { "sessionId": "old" }], "revision": "r1" }));
    assert_eq!(shape(&chats), vec![("Pinned".to_owned(), strs(&["b", "old"])), ("Chats".to_owned(), strs(&["a"]))]);
    let file = format!("{FOLDER}/.omp/old.jsonl");
    assert_eq!(chats.chat_file("old"), Some(file.as_str()));
    assert_eq!(chats.saved_file("old"), Some((file.as_str(), FOLDER)));
    // Its copy is not kept current here: the page's are.
    assert_eq!(chats.to_keep(8).into_iter().map(|chat| chat.id).collect::<Vec<_>>(), strs(&["b", "a"]));
    chats.renamed("old", "Another name");
    assert_eq!(row(&chats, "old")["title"], "Another name");
    // A search reads it among the older ones too: one row.
    chats.set_searching(true);
    chats.add_older(&json!({ "sessions": [written("older", 2), written("old", 1)] }));
    assert_eq!(shape(&chats)[0].1, strs(&["b", "old"]));
    assert_eq!(shape(&chats)[1].1, strs(&["a", "older"]));
    // Unpinned, it is one of the older chats.
    chats.pinned("old", &json!({ "pinned": false, "revision": "r2" }));
    assert_eq!(shape(&chats), vec![("Pinned".to_owned(), strs(&["b"])), ("Chats".to_owned(), strs(&["a", "older", "old"]))]);
    chats.removed("old");
    assert_eq!(shape(&chats)[1].1, strs(&["a", "older"]));
}

#[test]
fn a_search_still_finds_a_chat_that_newer_ones_push_over_the_pages_end() {
    let mut chats = ChatList::new(FOLDER);
    let page = |sessions: Value| json!({ "sessions": sessions, "nextCursor": "a.1.x.y" });
    chats.read_sessions(&page(json!([written("c", 7), written("gone", 6), written("b", 5), written("a", 4)])));
    chats.set_searching(true);
    chats.add_older(&json!({ "sessions": [written("old", 1)] }));
    // Two new chats: "a" is over the end now, and "gone" was deleted.
    chats.read_sessions(&page(json!([written("e", 9), written("d", 8), written("c", 7), written("b", 5)])));
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), strs(&["e", "d", "c", "b", "a", "old"]))]);
    assert_eq!(chats.saved_file("a").map(|(file, _)| file.to_owned()), Some(format!("{FOLDER}/.omp/a.jsonl")));
    // Written again, it is the page's: one row.
    chats.read_sessions(&page(json!([written("a", 10), written("e", 9), written("d", 8), written("c", 7)])));
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), strs(&["a", "e", "d", "c", "b", "old"]))]);
    // A list that is all on one page has no chat over its end.
    chats.read_sessions(&json!({ "sessions": [written("a", 10)], "nextCursor": null }));
    assert_eq!(chats.first_cursor(), None);
    chats.set_searching(false);
    assert_eq!(shape(&chats), vec![("Chats".to_owned(), strs(&["a"]))]);
}

#[test]
fn a_chat_just_started_shows_its_first_message_until_its_file_is_written() {
    let mut chats = list(vec![session("a", "Saved", false)]);
    chats.running_changed("b", true);
    assert_eq!(chats.unnamed(), ["b"]);
    assert_eq!(row(&chats, "b")["title"], "New chat");
    assert!(chats.name_starting(&json!([{ "threadId": "b", "text": "Look at the logs" }])));
    assert!(chats.unnamed().is_empty());
    assert_eq!(row(&chats, "b")["title"], "Look at the logs");
    // Its name once omp has written the file.
    chats.read_sessions(&json!({ "sessions": [session("b", "Read the logs", true)] }));
    assert_eq!(row(&chats, "b")["title"], "Read the logs");
    assert!(!chats.name_starting(&json!([])));
}

#[test]
fn the_chats_kept_current_here_are_the_running_then_the_pinned_then_the_newest() {
    let mut chats = list(vec![session("newest", "A", false), session("next", "B", false), session("runs", "C", true), session("pinned", "D", false)]);
    chats.read_pins(&json!({ "pins": [{ "sessionId": "pinned" }], "revision": "r" }));
    chats.read_running(&json!({ "chats": [
        running("elsewhere", "/home/u/other", "working"),
        running("idle elsewhere", "/home/u/other", "idle"),
        running("runs", FOLDER, "working"),
    ] }));
    let ids = |limit: usize| chats.to_keep(limit).into_iter().map(|chat| chat.id).collect::<Vec<_>>();
    assert_eq!(ids(8), strs(&["runs", "elsewhere", "pinned", "newest", "next"]));
    assert_eq!(ids(3), strs(&["runs", "elsewhere", "pinned"]));
}
