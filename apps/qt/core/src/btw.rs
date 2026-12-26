//! A chat's side questions (omp's `/btw`, its BTW history), as the web app's `BtwStore` keeps them
//! (`apps/ui/src/btw/btw.ts`): the topics newest first, the one the Questions panel shows, their answers streaming in
//! from the chat's events, and omp's words when an answer asked here goes on or ends while the panel is put away.
//! `tests/btw.rs` holds it to the web store's own marks.

use serde_json::{json, Value};
use std::cmp::Ordering;
use std::collections::HashSet;

/// omp's words when the BTW history is put away while an answer of this chat's still comes, as Tern says them.
pub const STILL_ANSWERING: &str = "/btw is still answering in the background · /btw to reopen it";
/// omp's words when such an answer ends while the BTW history is put away.
pub const ANSWER_READY: &str = "/btw answer ready · /btw to read it";

pub struct Btw {
    /// The topics, newest first; None until they are read.
    records: Option<Vec<Value>>,
    /// The topic the panel shows; None for the newest.
    selected: Option<String>,
    /// Whether the panel shows this chat's side questions now.
    shown: bool,
    /// Topics asked from this window: an answer of theirs that ends while the panel is put away is said.
    asked: HashSet<String>,
    /// omp's status lines to show, in order (`take_said`).
    said: Vec<&'static str>,
    now: Box<dyn Fn() -> i64 + Send>,
}

/// omp's `getBtwLatestTurn`: the turn a topic shows last.
fn latest(record: &Value) -> &Value {
    record["followUps"].as_array().and_then(|turns| turns.last()).unwrap_or(record)
}

fn turn_count(record: &Value) -> usize {
    1 + record["followUps"].as_array().map_or(0, Vec::len)
}

fn running(record: &Value) -> bool {
    latest(record)["status"] == "running"
}

/// Newest first, as omp's history sorts them; the same time by id.
fn by_newest(a: &Value, b: &Value) -> Ordering {
    let created = |record: &Value| record["createdAt"].as_f64().unwrap_or(0.0);
    let id = |record: &Value| record["id"].as_str().unwrap_or_default().to_owned();
    created(b).partial_cmp(&created(a)).unwrap_or(Ordering::Equal).then_with(|| id(a).cmp(&id(b)))
}

impl Btw {
    pub fn new(now: impl Fn() -> i64 + Send + 'static) -> Self {
        Self { records: None, selected: None, shown: false, asked: HashSet::new(), said: Vec::new(), now: Box::new(now) }
    }

    /// Takes omp's `/btw` events (`btw_delta`, `btw_record`) and a move to another session; false for anything else.
    pub fn apply(&mut self, payload: &Value) -> bool {
        if payload["kind"] == "moved" {
            self.reset();
            return true;
        }
        if payload["kind"] != "event" {
            return false;
        }
        let event = &payload["event"];
        match event["type"].as_str().unwrap_or_default() {
            "btw_delta" => {
                self.append(event["recordId"].as_str().unwrap_or_default(), event["delta"].as_str().unwrap_or_default());
                true
            }
            "btw_record" => {
                self.put(&event["record"]);
                true
            }
            _ => false,
        }
    }

    /// The side questions as omp read them (`get_btw_history`): they replace what was kept.
    pub fn set_records(&mut self, records: &[Value]) {
        let mut records = records.to_vec();
        records.sort_by(by_newest);
        self.records = Some(records);
    }

    /// A topic as omp sent it: it started or ended. An answer asked here that ends while the panel is put away is said.
    pub fn put(&mut self, record: &Value) {
        let mut records = self.records.take().unwrap_or_default();
        let known = records.iter().position(|kept| kept["id"] == record["id"]);
        let was_running = known.is_some_and(|at| running(&records[at]));
        match known {
            Some(at) => records[at] = record.clone(),
            None => {
                records.insert(0, record.clone());
                records.sort_by(by_newest);
            }
        }
        self.records = Some(records);
        let id = record["id"].as_str().unwrap_or_default();
        if was_running && latest(record)["status"] == "complete" && !self.shown && self.asked.contains(id) {
            self.said.push(ANSWER_READY);
        }
    }

    /// A topic this window asked (omp's answer to `btw`). omp sends its `btw_record` before that answer, and pieces of
    /// the answer may have come already, so the record is kept from here only when its events have not brought this
    /// turn.
    pub fn asked(&mut self, record: &Value) {
        let id = record["id"].as_str().unwrap_or_default().to_owned();
        self.asked.insert(id);
        let kept = self.records.as_ref().and_then(|records| records.iter().find(|known| known["id"] == record["id"]));
        if kept.is_some_and(|kept| turn_count(kept) >= turn_count(record)) {
            return;
        }
        self.put(record);
    }

    /// The panel shows topic `id`.
    pub fn select(&mut self, id: &str) {
        self.selected = Some(id.to_owned());
    }

    /// The panel shows this chat's side questions, or no longer does: an answer asked here that still comes goes on,
    /// and omp's words say so.
    pub fn set_shown(&mut self, shown: bool) {
        if self.shown == shown {
            return;
        }
        self.shown = shown;
        if shown {
            return;
        }
        let still = self
            .records
            .iter()
            .flatten()
            .any(|record| self.asked.contains(record["id"].as_str().unwrap_or_default()) && running(record));
        if still {
            self.said.push(STILL_ANSWERING);
        }
    }

    /// The chat moved to another session (a new chat, a branch, a fork): its side questions are that session's.
    pub fn reset(&mut self) {
        self.records = None;
        self.selected = None;
        self.asked.clear();
    }

    /// omp's status lines to show since the last call, in order.
    pub fn take_said(&mut self) -> Vec<&'static str> {
        std::mem::take(&mut self.said)
    }

    /// What the Questions panel shows: `{records: [...] | null, selected: id | null}`.
    pub fn view(&self) -> Value {
        json!({ "records": self.records, "selected": self.selected })
    }

    fn append(&mut self, id: &str, delta: &str) {
        let now = (self.now)();
        let Some(record) = self.records.as_mut().and_then(|records| records.iter_mut().find(|record| record["id"] == id))
        else {
            return;
        };
        if !running(record) {
            return;
        }
        let follow_up = record["followUps"].as_array().is_some_and(|turns| !turns.is_empty());
        let turn = if follow_up {
            record["followUps"].as_array_mut().and_then(|turns| turns.last_mut()).expect("a follow-up")
        } else {
            record
        };
        let answer = format!("{}{delta}", turn["answer"].as_str().unwrap_or_default());
        turn["answer"] = json!(answer);
        turn["updatedAt"] = json!(now);
    }
}
