//! A chat reopened after more came than one window holds (`ChatState::set_window_beyond`, `fill_gap`): what this computer
//! kept stays on the screen, a line says what is still on its way, and the windows between close it.

use omp_core::chat::ChatState;
use omp_core::rows::{build_rows, shape};
use serde_json::{json, Value};

fn entries(ids: &[&str]) -> Vec<Value> {
    ids.iter()
        .enumerate()
        .map(|(at, id)| {
            json!({ "type": "message", "id": id, "timestamp": "2026-12-22T13:00:00.000Z",
                "message": { "role": "user", "content": *id, "timestamp": at } })
        })
        .collect()
}

fn shown(state: &ChatState) -> Vec<String> {
    state.file_entries().iter().map(|entry| entry["id"].as_str().unwrap().to_owned()).collect()
}

/// The rows' kinds and entries in order, the gap's line as `…`.
fn drawn(state: &ChatState) -> Vec<String> {
    build_rows(&state.snapshot())
        .iter()
        .map(|row| shape(row))
        .map(|row| if row["kind"] == "gap" { "…".to_owned() } else { row["id"].as_str().unwrap_or("?").to_owned() })
        .collect()
}

/// A chat whose kept copy is `a b c`, reopened on a newest window that starts at `x`.
fn reopened() -> ChatState {
    let mut state = ChatState::new(|| 0);
    state.set_window(entries(&["a", "b", "c"]), true, false);
    state.set_window_beyond(entries(&["x", "y"]), true, false);
    state
}

#[test]
fn the_kept_copy_stays_above_the_newest_window_with_a_line_between() {
    let state = reopened();
    assert_eq!(drawn(&state), ["a", "b", "c", "…", "x", "y"]);
    assert_eq!(state.gap(), Some("x"));
    assert!(state.has_older());
    // What came since is read after the newest entry, not after the kept copy's.
    assert_eq!(state.newest_file_id().as_deref(), Some("y"));
}

#[test]
fn windows_between_fill_it_until_they_reach_the_kept_copy() {
    let mut state = reopened();
    state.fill_gap(entries(&["u", "v"]), true);
    assert_eq!(drawn(&state), ["a", "b", "c", "…", "u", "v", "x", "y"]);
    assert_eq!(state.gap(), Some("u"));
    state.fill_gap(entries(&["b", "c", "d"]), true);
    assert_eq!(drawn(&state), ["a", "b", "c", "d", "u", "v", "x", "y"]);
    assert_eq!(state.gap(), None);
    assert!(state.has_older());
}

#[test]
fn what_was_kept_of_another_branch_goes_where_the_two_part() {
    let mut state = reopened();
    state.fill_gap(entries(&["b", "q", "w"]), true);
    assert_eq!(shown(&state), ["a", "b", "q", "w", "x", "y"]);
    assert_eq!(state.gap(), None);

    let mut state = reopened();
    state.fill_gap(entries(&["m", "n"]), false);
    assert_eq!(shown(&state), ["m", "n", "x", "y"]);
    assert!(!state.has_older());
}

#[test]
fn a_window_that_reaches_what_is_shown_or_the_files_start_leaves_no_gap() {
    let mut state = ChatState::new(|| 0);
    state.set_window(entries(&["a", "b", "c"]), true, false);
    state.set_window_beyond(entries(&["b", "c", "d"]), true, false);
    assert_eq!(drawn(&state), ["a", "b", "c", "d"]);
    state.set_window_beyond(entries(&["k", "l"]), false, false);
    assert_eq!(drawn(&state), ["k", "l"]);
    assert!(!state.has_older());

    let mut empty = ChatState::new(|| 0);
    empty.set_window_beyond(entries(&["x"]), true, false);
    assert_eq!(drawn(&empty), ["x"]);
    assert_eq!(empty.gap(), None);
}

#[test]
fn a_second_jump_keeps_the_newer_part_only() {
    let mut state = reopened();
    state.set_window_beyond(entries(&["z"]), true, false);
    assert_eq!(drawn(&state), ["x", "y", "…", "z"]);
    assert!(state.has_older());
}

#[test]
fn new_entries_follow_below_the_gap_and_scrolling_up_goes_on_above_it() {
    let mut state = reopened();
    assert!(state.extend_window("y", entries(&["z"])));
    state.prepend_window(entries(&["0"]), false);
    assert_eq!(drawn(&state), ["0", "a", "b", "c", "…", "x", "y", "z"]);
    assert!(!state.has_older());
}

#[test]
fn a_gap_that_cannot_be_read_leaves_the_newest_window_to_scroll_up_from() {
    let mut state = reopened();
    state.drop_above_gap();
    assert_eq!(drawn(&state), ["x", "y"]);
    assert_eq!(state.gap(), None);
    assert!(state.has_older());
}
