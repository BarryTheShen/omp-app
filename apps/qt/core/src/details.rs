//! What the side panels show of a chat, as the web store keeps it (`todos`, `goal`, `agents` in
//! `apps/ui/src/chat/store.ts`): omp's todo list phase by phase, the chat's goal, and its subagents, each as omp reports
//! it, kept current by the chat's events. `tests/details.rs` holds it to the web store's own marks.

use serde_json::{json, Map, Value};
use std::collections::HashSet;

pub struct Details {
    todos: Vec<Value>,
    goal: Option<Value>,
    /// The subagents in the order they started; `view` lists them as `in_order` has them.
    agents: Vec<Value>,
    /// How many ended ones are not among them, as only the newest were read; None before any were.
    unread: Option<usize>,
    /// The subagents the chat's events told of since the list of them was asked for; None while it is not on its way.
    heard: Option<HashSet<String>>,
    now: Box<dyn Fn() -> i64 + Send>,
}

impl Details {
    pub fn new(now: impl Fn() -> i64 + Send + 'static) -> Self {
        Self { todos: Vec::new(), goal: None, agents: Vec::new(), unread: None, heard: None, now: Box::new(now) }
    }

    /// `get_state`'s todo list, when it gives one.
    pub fn read_state(&mut self, state: &Value) {
        if let Some(phases) = state.get("todoPhases").and_then(Value::as_array) {
            self.todos = phases.clone();
        }
    }

    /// The goal as omp's `goal` operation answered it (its `goal`): null without one.
    pub fn set_goal(&mut self, goal: &Value) {
        self.goal = (!goal.is_null()).then(|| goal.clone());
    }

    /// The list of subagents is asked for (`set_agents`), beside the chat's events.
    pub fn asking_agents(&mut self) {
        self.heard = Some(HashSet::new());
    }

    /// The ended subagents that were not read, if any.
    pub fn unread(&self) -> usize {
        self.unread.unwrap_or_default()
    }

    /// omp's roster (`get_subagents`) after the ended agents its roster forgot (`ended_agents`), of which `unread` more
    /// were not read, as the web's `setAgents`. What the events told of one since it was asked for stands.
    pub fn set_agents(&mut self, live: &[Value], ended: &[Value], unread: usize) {
        let ids: HashSet<&str> = live.iter().filter_map(|agent| agent["id"].as_str()).collect();
        let ended = ended.iter().filter(|agent| !agent["id"].as_str().is_some_and(|id| ids.contains(id)));
        let read = by_start(ended.chain(live).collect());
        self.unread = Some(unread);
        let heard = self.heard.take().unwrap_or_default();
        let newer: Vec<Value> = std::mem::take(&mut self.agents).into_iter()
            .filter(|agent| agent["id"].as_str().is_some_and(|id| heard.contains(id)))
            .collect();
        for agent in read {
            self.put(agent.clone());
        }
        for agent in newer {
            let mut whole = self.known(agent["id"].as_str());
            whole.extend(agent.as_object().cloned().unwrap_or_default());
            self.put(Value::Object(whole));
        }
    }

    /// Applies one payload of the chat's event stream; true when what the panels show changed.
    pub fn apply(&mut self, payload: &Value) -> bool {
        if payload["kind"] != "event" {
            return false;
        }
        let event = &payload["event"];
        match event["type"].as_str().unwrap_or_default() {
            // omp's todo tool answers every change with the whole list.
            "tool_execution_end" => {
                if event["toolName"] != "todo" || event["isError"] == true {
                    return false;
                }
                match event["result"]["details"]["phases"].as_array() {
                    Some(phases) => {
                        self.todos = phases.clone();
                        true
                    }
                    None => false,
                }
            }
            "goal_updated" => {
                self.set_goal(&event["goal"]);
                true
            }
            "subagent_lifecycle" => {
                let payload = &event["payload"];
                let mut agent = self.known(payload["id"].as_str());
                for key in ["id", "index", "agent", "agentSource"] {
                    set(&mut agent, key, payload.get(key));
                }
                for key in ["description", "sessionFile", "parentToolCallId"] {
                    if let Some(value) = payload.get(key) {
                        agent.insert(key.into(), value.clone());
                    }
                }
                let status = match payload["status"].as_str() {
                    Some("started") => Some("running"),
                    Some(other @ ("completed" | "failed" | "aborted")) => Some(other),
                    _ => None,
                };
                set(&mut agent, "status", status.map(Value::from).as_ref());
                agent.insert("lastUpdate".into(), json!((self.now)()));
                self.hear(&agent);
                self.put(Value::Object(agent));
                true
            }
            "subagent_progress" => {
                let payload = &event["payload"];
                let progress = &payload["progress"];
                let mut agent = self.known(progress["id"].as_str());
                set(&mut agent, "id", progress.get("id"));
                for key in ["index", "agent", "agentSource", "task"] {
                    set(&mut agent, key, payload.get(key));
                }
                if let Some(value) = payload.get("assignment") {
                    agent.insert("assignment".into(), value.clone());
                }
                if let Some(value) = progress.get("description") {
                    agent.insert("description".into(), value.clone());
                }
                for key in ["sessionFile", "parentToolCallId"] {
                    if let Some(value) = payload.get(key) {
                        agent.insert(key.into(), value.clone());
                    }
                }
                set(&mut agent, "status", progress.get("status"));
                agent.insert("progress".into(), progress.clone());
                agent.insert("lastUpdate".into(), json!((self.now)()));
                self.hear(&agent);
                self.put(Value::Object(agent));
                true
            }
            _ => false,
        }
    }

    /// What the panels draw: `{ todos, goal, agents, agentsUnread }`.
    pub fn view(&self) -> Value {
        json!({ "todos": self.todos, "goal": self.goal, "agents": in_order(&self.agents), "agentsUnread": self.unread })
    }

    fn hear(&mut self, agent: &Map<String, Value>) {
        if let (Some(heard), Some(id)) = (&mut self.heard, agent["id"].as_str()) {
            heard.insert(id.to_owned());
        }
    }

    fn known(&self, id: Option<&str>) -> Map<String, Value> {
        self.agents
            .iter()
            .find(|agent| id.is_some() && agent["id"].as_str() == id)
            .and_then(|agent| agent.as_object().cloned())
            .unwrap_or_default()
    }

    /// One agent, in the place of the one with its id (as a `Map`'s `set`), else after the others.
    fn put(&mut self, agent: Value) {
        match self.agents.iter_mut().find(|known| known["id"] == agent["id"]) {
            Some(known) => *known = agent,
            None => self.agents.push(agent),
        }
    }
}

fn runs(agent: &Value) -> bool {
    agent["status"] == "running" || agent["status"] == "pending"
}

fn last_heard(agent: &Value) -> i64 {
    agent["lastUpdate"].as_f64().unwrap_or_default() as i64
}

/// When it started: as its transcript says, else as near as omp's last report on it does.
fn started(agent: &Value) -> i64 {
    let reported = || last_heard(agent) - agent["progress"]["durationMs"].as_f64().unwrap_or_default() as i64;
    agent["startedAt"].as_i64().unwrap_or_else(reported)
}

/// Starts no further apart than this are one moment (the web's `TOGETHER_MS`).
const TOGETHER_MS: i64 = 1_000;

/// Agents just read, in the order they started, as the web's `byStart`: those that started together stand as their call
/// lists them, or by name.
fn by_start(mut agents: Vec<&Value>) -> Vec<&Value> {
    agents.sort_by_key(|agent| started(agent));
    let name = |agent: &Value| numbered(agent["id"].as_str().unwrap_or_default());
    for moment in agents.chunk_by_mut(|before, after| started(after) - started(before) <= TOGETHER_MS) {
        moment.sort_by_cached_key(|agent| (agent["index"].as_i64().unwrap_or_default(), name(agent)));
    }
    agents
}

/// An id as `localeCompare` orders it with `numeric`: its runs of digits by their size ("Reader2" before "Reader10"), its
/// letters without case.
fn numbered(id: &str) -> Vec<(u64, String)> {
    let mut parts: Vec<(u64, String)> = Vec::new();
    let lower = id.to_lowercase();
    let mut rest = lower.as_str();
    while let Some(first) = rest.chars().next() {
        let digits = first.is_ascii_digit();
        let end = rest.find(|char: char| char.is_ascii_digit() != digits).unwrap_or(rest.len());
        let (part, after) = rest.split_at(end);
        // Numbers before letters.
        parts.push(if digits { (part.parse().unwrap_or(u64::MAX - 1), String::new()) } else { (u64::MAX, part.to_owned()) });
        rest = after;
    }
    parts
}

/// The agents as the list shows them, as the web's `agentsInOrder`: those that run on top, the ended ones under them, in
/// both the latest first. `known` holds them in the order they started: by its last report, which one that runs gives all
/// the time, the list would never stand still.
fn in_order(known: &[Value]) -> Vec<&Value> {
    let (mut agents, mut ended): (Vec<&Value>, Vec<&Value>) = known.iter().rev().partition(|agent| runs(agent));
    ended.sort_by_key(|agent| std::cmp::Reverse(last_heard(agent)));
    agents.append(&mut ended);
    agents
}

/// A key the web sets whether or not its value is there: an absent value leaves no key (as `JSON.stringify` drops one
/// set to `undefined`).
fn set(agent: &mut Map<String, Value>, key: &str, value: Option<&Value>) {
    match value {
        Some(value) => {
            agent.insert(key.into(), value.clone());
        }
        None => {
            agent.remove(key);
        }
    }
}

/// The subagents whose transcripts beside the chat's file record an end (`SessionFileStore.listSubagents`'s
/// `transcripts`), as the web's `endedAgent`: their state, file, name and times.
pub fn ended_agents(transcripts: &Value) -> Vec<Value> {
    let Some(transcripts) = transcripts.as_array() else { return Vec::new() };
    transcripts
        .iter()
        .filter_map(|transcript| {
            let status = match &transcript["recordedStatus"] {
                Value::Null => transcript["status"].as_str()?,
                recorded => recorded.as_str()?,
            };
            if status == "unknown" {
                return None;
            }
            let ended = iso_ms(transcript["endedAt"].as_str()?)?;
            let mut agent = json!({
                "id": transcript["agentId"],
                "index": 0,
                "agent": transcript["agent"].as_str().unwrap_or_default(),
                // A transcript does not record where its agent type came from; nothing shows it.
                "agentSource": "bundled",
                "status": if status == "stopped" { "aborted" } else { status },
                "lastUpdate": ended,
            });
            for key in ["sessionFile", "description"] {
                if let Some(value) = transcript.get(key) {
                    agent[key] = value.clone();
                }
            }
            if let Some(started) = transcript["startedAt"].as_str().and_then(iso_ms) {
                agent["startedAt"] = json!(started);
            }
            Some(agent)
        })
        .collect()
}

/// Milliseconds since 1970 of an ISO 8601 time with its offset (`2026-12-04T11:15:09.061Z`, `…+01:00`), as
/// `Date.parse` reads the server's times; None for anything else.
pub fn iso_ms(text: &str) -> Option<i64> {
    let bytes = text.as_bytes();
    let number = |from: usize, to: usize| -> Option<i64> {
        let part = text.get(from..to)?;
        part.bytes().all(|b| b.is_ascii_digit()).then(|| part.parse().ok()).flatten()
    };
    if bytes.len() < 20 || bytes[4] != b'-' || bytes[7] != b'-' || bytes[10] != b'T' || bytes[13] != b':' || bytes[16] != b':' {
        return None;
    }
    let (year, month, day) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
    let (hour, minute, second) = (number(11, 13)?, number(14, 16)?, number(17, 19)?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    let mut at = 19;
    let mut millis = 0;
    if bytes[at] == b'.' {
        let start = at + 1;
        at = start;
        while at < bytes.len() && bytes[at].is_ascii_digit() {
            at += 1;
        }
        let digits = text.get(start..at)?;
        if digits.is_empty() {
            return None;
        }
        millis = format!("{digits:0<3}").get(..3)?.parse().ok()?;
    }
    let offset = match text.get(at..)? {
        "Z" => 0,
        zone if zone.len() == 6 && (zone.starts_with('+') || zone.starts_with('-')) && &zone[3..4] == ":" => {
            let minutes = number(at + 1, at + 3)? * 60 + number(at + 4, at + 6)?;
            if zone.starts_with('+') { minutes } else { -minutes }
        }
        _ => return None,
    };
    // Days from the civil date (Howard Hinnant's `days_from_civil`).
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 24 + hour) * 60 + minute - offset) * 60_000 + second * 1000 + millis)
}
