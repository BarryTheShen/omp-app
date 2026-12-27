//! The app's recording of its own last minute (the web's `packages/client/src/recorder.ts`), so a moment its person
//! notices (a wait, a lag spike, a rough scroll) is told with what happened around it: the calls and their answers, the
//! news, the pings beside the link, what was drawn and for how long that held the window, and what the person did. Names,
//! times and sizes only: never anything typed or shown.
//!
//! The moments wait here too, with how long the app was used, until the server is told (`Recorder::take`): from them come
//! the hourly report and the dashboard's Speed.

use std::collections::{BTreeMap, VecDeque};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};

/// A busy minute: a reply that streams notes several a second.
const MOST_KEPT: usize = 1_200;
/// The same step again this soon is one step done so many times.
const AGAIN_WITHIN: Duration = Duration::from_millis(400);
/// A moment's recording starts this long before it: what led to it.
const BEFORE: Duration = Duration::from_secs(3);
/// The steps one moment carries at most, and all of a report's together (`MOST_MOMENT_STEPS`, `MOST_STEPS_A_REPORT`).
const MOST_STEPS: usize = 48;
const MOST_STEPS_A_REPORT: usize = 400;
/// The most moments the server takes at once, and the most told of one minute.
const MOST_EVENTS: usize = 60;
/// The most kept while there is no link.
const EVENTS_KEPT: usize = 300;
/// A call out this long is told as waited for.
const WAITING_TOLD: Duration = Duration::from_millis(300);
/// The computer slept when the clock that goes on in sleep gained this much on the one that stands still.
const SLEPT_OVER: Duration = Duration::from_secs(2);
/// The device's name in the server's reports.
pub const DEVICE: &str = "omp-desktop";
/// The calls that carry the reports themselves: they are no part of what the app did.
const REPORTS: [&str; 5] =
    ["A0.app.reportTimes", "A0.app.reportEvents", "A0.app.reportClientLog", "A0.app.reportClientError", "A0.app.reportShown"];

/// What a step says beside its name and time (the contracts' `MomentStep`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct More {
    /// How long it held the window.
    pub ms: Option<f64>,
    /// How long it was waited for.
    pub took: Option<f64>,
    pub kb: Option<f64>,
    pub n: Option<u64>,
    /// An answer's call: the server knows how long it worked on it.
    pub call: Option<String>,
}

impl More {
    pub fn held(ms: f64) -> More {
        More { ms: Some(ms), ..More::default() }
    }
}

#[derive(Clone, Debug)]
struct Step {
    at: Instant,
    /// When it was over: its hold's end, its answer's arrival.
    end: Instant,
    what: String,
    times: u32,
    more: More,
}

fn after(at: Instant, ms: f64) -> Instant {
    at + Duration::from_secs_f64(ms.max(0.0) / 1000.0)
}

/// From `from` to `at` in ms, negative before it.
fn ms_from(from: Instant, at: Instant) -> f64 {
    if at >= from {
        (at - from).as_secs_f64() * 1000.0
    } else {
        -(from - at).as_secs_f64() * 1000.0
    }
}

fn sum(a: Option<f64>, b: Option<f64>) -> Option<f64> {
    (a.is_some() || b.is_some()).then(|| a.unwrap_or(0.0) + b.unwrap_or(0.0))
}

impl Step {
    /// Whether this is `last` done again: an answer never is, as each has its own call and wait.
    fn repeats(&self, last: &Step) -> bool {
        self.what == last.what
            && self.more.took.is_none()
            && last.more.took.is_none()
            && self.at.saturating_duration_since(last.end) <= AGAIN_WITHIN
    }

    fn join(&mut self, next: &Step) {
        self.end = self.end.max(next.end);
        self.times += next.times;
        self.more.ms = sum(self.more.ms, next.more.ms);
        self.more.kb = sum(self.more.kb, next.more.kb);
        // Rows are counted at once, not over again: the most of any one time.
        self.more.n = self.more.n.max(next.more.n);
    }

    /// What tells most stays when a recording is too long: what the person did and what became of the link, the pings
    /// beside it, then what held the window or was waited for.
    fn weight(&self) -> f64 {
        if (self.more.ms.is_none() && self.more.took.is_none())
            || self.what.starts_with("ping")
            || self.what.starts_with("waiting for ping")
        {
            f64::MAX
        } else {
            10.0 * self.more.ms.unwrap_or(0.0) + self.more.took.unwrap_or(0.0)
        }
    }

    fn told(&self, from: Instant) -> Value {
        let mut step = Map::new();
        step.insert("at".into(), json!(ms_from(from, self.at).round() as i64));
        step.insert("what".into(), json!(self.what));
        if let Some(ms) = self.more.ms {
            step.insert("ms".into(), json!(ms.round() as u64));
        }
        if let Some(took) = self.more.took {
            step.insert("took".into(), json!(took.round() as u64));
        }
        if let Some(kb) = self.more.kb {
            step.insert("kb".into(), json!((kb * 10.0).round() / 10.0));
        }
        if let Some(n) = self.more.n {
            step.insert("n".into(), json!(n));
        }
        if self.times > 1 {
            step.insert("times".into(), json!(self.times));
        }
        if let Some(call) = &self.more.call {
            step.insert("call".into(), json!(call));
        }
        Value::Object(step)
    }
}

/// Whether a moment is past its line, so a person could have noticed it (the contracts' `pastLine` and `NOTICED`): those
/// go with their recording.
fn past_line(event: &Value) -> bool {
    let number = |name: &str| event[name].as_f64().unwrap_or(0.0);
    match event["type"].as_str().unwrap_or("") {
        "hitch" => number("ms") >= 200.0,
        "wait" => number("ms") > 1_000.0,
        "typing" => number("worstMs") > 150.0,
        "scroll" => {
            let frames = number("frames");
            frames > 0.0 && (number("worstMs") > 100.0 || number("slowFrames") / frames > 0.25)
        }
        _ => true,
    }
}

struct Out {
    what: String,
    at: Instant,
    call: Option<String>,
}

/// What the server is told: the moments, and how long the app was used since the last time.
#[derive(Debug, Default, PartialEq)]
pub struct Report {
    pub events: Vec<Value>,
    pub use_ms: u64,
}

#[derive(Default)]
struct Recorder {
    kept: VecDeque<Step>,
    chat: Option<String>,
    /// What was asked and is not answered yet.
    out: BTreeMap<u64, Out>,
    next_out: u64,
    events: Vec<Value>,
    use_ms: f64,
    used_last: Option<Instant>,
    /// A moment the server should hear of now (a freeze, a crash).
    urgent: bool,
    minute: Option<Instant>,
    this_minute: usize,
    /// How long the computer had slept when last looked, and when it woke since.
    slept: Option<Duration>,
    woke: VecDeque<Instant>,
}

impl Recorder {
    fn note(&mut self, what: &str, more: More, at: Instant) {
        let end = after(at, more.ms.or(more.took).unwrap_or(0.0));
        let step = Step { at, end, what: what.chars().take(120).collect(), times: 1, more };
        match self.kept.back_mut() {
            Some(last) if step.repeats(last) => last.join(&step),
            _ => self.kept.push_back(step),
        }
        if self.kept.len() > MOST_KEPT {
            self.kept.pop_front();
        }
    }

    /// The recording from a few seconds before `from` to `until`, its times from `from`.
    fn steps_around(&self, from: Instant, until: Instant) -> Vec<Value> {
        let mut near: Vec<Step> = Vec::new();
        for step in &self.kept {
            if step.end + BEFORE < from || step.at > until {
                continue;
            }
            match near.last_mut() {
                Some(last) if step.repeats(last) => last.join(step),
                _ => near.push(step.clone()),
            }
        }
        for out in self.out.values() {
            let waited = until.saturating_duration_since(out.at);
            if waited < WAITING_TOLD {
                continue;
            }
            near.push(Step {
                at: out.at,
                end: until,
                what: format!("waiting for {}", out.what),
                times: 1,
                more: More { took: Some(waited.as_secs_f64() * 1000.0), call: out.call.clone(), ..More::default() },
            });
        }
        if near.len() > MOST_STEPS {
            near.sort_by(|a, b| b.weight().total_cmp(&a.weight()));
            near.truncate(MOST_STEPS);
        }
        near.sort_by_key(|step| step.at);
        near.iter().map(|step| step.told(from)).collect()
    }

    /// Looks whether the computer slept since the last look (`slept`: how long it has in all).
    fn look_for_sleep(&mut self, slept: Duration, now: Instant) {
        if self.slept.is_some_and(|before| slept.saturating_sub(before) > SLEPT_OVER) {
            self.woke.push_back(now);
            if self.woke.len() > 8 {
                self.woke.pop_front();
            }
        }
        self.slept = Some(slept);
    }

    /// A moment that began at `from`; one that spanned a sleep of the computer is none.
    fn event(&mut self, mut event: Map<String, Value>, from: Instant, now: Instant, wall: SystemTime) {
        let kind = event.get("type").and_then(Value::as_str).unwrap_or("").to_owned();
        if matches!(kind.as_str(), "hitch" | "freeze" | "wait") && self.woke.iter().any(|woke| *woke > from) {
            return;
        }
        if self.minute.is_none_or(|since| now.duration_since(since) >= Duration::from_secs(60)) {
            self.minute = Some(now);
            self.this_minute = 0;
        }
        if self.this_minute >= MOST_EVENTS || self.events.len() >= EVENTS_KEPT {
            return;
        }
        self.this_minute += 1;
        let began = wall.checked_sub(now.saturating_duration_since(from)).unwrap_or(wall);
        let at = began.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        event.insert("at".into(), json!(at));
        if let Some(chat) = &self.chat {
            event.entry("chat").or_insert_with(|| json!(chat));
        }
        let mut event = Value::Object(event);
        if past_line(&event) {
            event["steps"] = Value::Array(self.steps_around(from, now));
        }
        self.urgent |= kind == "freeze" || kind == "crash";
        self.events.push(event);
    }

    fn take(&mut self) -> Report {
        self.urgent = false;
        let some = self.events.len().min(MOST_EVENTS);
        let mut steps = 0;
        let events = self
            .events
            .drain(..some)
            .map(|mut event| {
                let own = event["steps"].as_array().map_or(0, Vec::len);
                if steps + own > MOST_STEPS_A_REPORT {
                    event.as_object_mut().unwrap().remove("steps");
                } else {
                    steps += own;
                }
                event
            })
            .collect();
        Report { events, use_ms: std::mem::take(&mut self.use_ms).round() as u64 }
    }

    fn put_back(&mut self, report: Report) {
        self.events.splice(0..0, report.events);
        self.events.truncate(EVENTS_KEPT);
        self.use_ms += report.use_ms as f64;
    }
}

static RECORDER: LazyLock<Mutex<Recorder>> = LazyLock::new(Mutex::default);

fn with<T>(act: impl FnOnce(&mut Recorder) -> T) -> T {
    act(&mut RECORDER.lock().unwrap_or_else(|broken| broken.into_inner()))
}

/// How long this computer has slept since it started.
fn slept_so_far() -> Duration {
    let read = |clock| {
        let mut time = libc::timespec { tv_sec: 0, tv_nsec: 0 };
        // SAFETY: the kernel writes the time to `time`, which outlives the call.
        unsafe { libc::clock_gettime(clock, &mut time) };
        Duration::new(time.tv_sec.max(0) as u64, time.tv_nsec.max(0) as u32)
    };
    read(libc::CLOCK_BOOTTIME).saturating_sub(read(libc::CLOCK_MONOTONIC))
}

/// Notes what the app just did: `began` is when, `more.ms` how long it held the window.
pub fn note(what: &str, more: More, began: Instant) {
    with(|recorder| recorder.note(what, more, began));
}

/// A step that has just happened.
pub fn noted(what: &str) {
    note(what, More::default(), Instant::now());
}

/// The chat on the screen from now on: each moment told says so. Empty: none.
pub fn place(chat: &str) {
    let chat = (!chat.is_empty()).then(|| chat.chars().take(64).collect());
    with(|recorder| recorder.chat = chat);
}

/// A moment (the contracts' `DeviceEvent`: its `type` and what it says) that began at `from`.
pub fn event(event: Map<String, Value>, from: Instant) {
    let slept = slept_so_far();
    with(|recorder| {
        let now = Instant::now();
        recorder.look_for_sleep(slept, now);
        recorder.event(event, from, now, SystemTime::now());
    });
}

/// The person used the app for `ms` more.
pub fn used(ms: f64) {
    let slept = slept_so_far();
    with(|recorder| {
        let now = Instant::now();
        recorder.look_for_sleep(slept, now);
        recorder.use_ms += ms.max(0.0);
        recorder.used_last = Some(now);
    });
}

/// Whether the person is at the app now.
pub fn in_use() -> bool {
    with(|recorder| recorder.used_last.is_some_and(|last| last.elapsed() < Duration::from_secs(2)))
}

/// Whether something should be told now rather than with the minute's report.
pub fn urgent() -> bool {
    with(|recorder| recorder.urgent)
}

pub fn take() -> Report {
    with(Recorder::take)
}

/// A report the link lost: told with the next one.
pub fn put_back(report: Report) {
    with(|recorder| recorder.put_back(report));
}

/// Something asked of the server and not answered yet: a moment meanwhile says what it waits for.
pub struct Asked {
    key: u64,
    what: String,
    at: Instant,
    call: Option<String>,
}

/// `what` was asked just now, as `call` (its frame's id).
pub fn asked(what: String, call: Option<String>) -> Asked {
    let at = Instant::now();
    let key = with(|recorder| {
        recorder.next_out += 1;
        let key = recorder.next_out;
        if !REPORTS.contains(&what.as_str()) {
            recorder.out.insert(key, Out { what: what.clone(), at, call: call.clone() });
        }
        key
    });
    Asked { key, what, at, call }
}

impl Asked {
    /// Its answer came, `chars` long: the step names it `answer …`.
    pub fn answered(self, chars: usize) {
        if REPORTS.contains(&self.what.as_str()) {
            return;
        }
        let more = More {
            took: Some(self.at.elapsed().as_secs_f64() * 1000.0),
            kb: Some(chars as f64 / 1024.0),
            call: self.call.clone(),
            ..More::default()
        };
        note(&format!("answer {}", self.what), more, self.at);
    }

    /// What came of it is a step of that name (`ping`, `ping lost`).
    pub fn ended(self, what: &str) {
        let took = self.at.elapsed().as_secs_f64() * 1000.0;
        note(what, More { took: Some(took), ..More::default() }, self.at);
    }
}

impl Drop for Asked {
    fn drop(&mut self) {
        with(|recorder| recorder.out.remove(&self.key));
    }
}

/// How long each call without its answer has waited.
pub fn waits() -> Vec<Duration> {
    with(|recorder| recorder.out.values().filter(|out| out.call.is_some()).map(|out| out.at.elapsed()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event_of(value: Value) -> Map<String, Value> {
        value.as_object().unwrap().clone()
    }
    const SECOND: Duration = Duration::from_secs(1);
    const MS: Duration = Duration::from_millis(1);

    #[test]
    fn a_wait_is_told_with_what_the_app_did_around_it() {
        let start = Instant::now();
        let mut recorder = Recorder { chat: Some("chat-1".into()), ..Recorder::default() };
        recorder.note("click Usage", More::default(), start + 9 * SECOND);
        recorder.note("long before", More::default(), start);
        // The same step within 0.4 s is one step, several times.
        for index in 0..3u32 {
            recorder.note("drew chat", More::held(20.0), start + 10 * SECOND + index * 100 * MS);
        }
        recorder.note(
            "answer A0.usage.limits",
            More { took: Some(1_500.4), kb: Some(12.34), call: Some("7".into()), ..More::default() },
            start + 10 * SECOND,
        );
        recorder.out.insert(1, Out { what: "A0.threads.list".into(), at: start + 11 * SECOND, call: Some("8".into()) });
        recorder.out.insert(2, Out { what: "just asked".into(), at: start + 11 * SECOND + 900 * MS, call: None });
        let wait = event_of(json!({ "type": "wait", "name": "usage: your accounts", "ms": 2_000 }));
        recorder.event(wait, start + 10 * SECOND, start + 12 * SECOND, UNIX_EPOCH + 100 * SECOND);
        let report = recorder.take();
        assert_eq!(
            report.events,
            [json!({
                "type": "wait", "name": "usage: your accounts", "ms": 2_000, "at": 98_000, "chat": "chat-1",
                "steps": [
                    { "at": -1_000, "what": "click Usage" },
                    { "at": 0, "what": "drew chat", "ms": 60, "times": 3 },
                    { "at": 0, "what": "answer A0.usage.limits", "took": 1_500, "kb": 12.3, "call": "7" },
                    { "at": 1_000, "what": "waiting for A0.threads.list", "took": 1_000, "call": "8" },
                ],
            })]
        );
        assert_eq!(recorder.take(), Report::default());
    }

    #[test]
    fn a_moment_nobody_could_notice_carries_no_recording_and_a_sleep_is_no_wait() {
        let start = Instant::now();
        let mut recorder = Recorder::default();
        recorder.note("scrolls", More::default(), start);
        let scroll = json!({ "type": "scroll", "ms": 900, "frames": 50, "worstMs": 20, "slowFrames": 0 });
        recorder.event(event_of(scroll), start, start + SECOND, UNIX_EPOCH + 10 * SECOND);
        assert_eq!(recorder.take().events[0].get("steps"), None);
        // The lid was shut meanwhile.
        recorder.look_for_sleep(Duration::ZERO, start);
        recorder.look_for_sleep(60 * SECOND, start + 5 * SECOND);
        let wait = event_of(json!({ "type": "wait", "name": "chats: list", "ms": 6_000 }));
        recorder.event(wait.clone(), start, start + 6 * SECOND, UNIX_EPOCH + 70 * SECOND);
        assert!(recorder.take().events.is_empty());
        recorder.event(wait, start + 6 * SECOND, start + 12 * SECOND, UNIX_EPOCH + 76 * SECOND);
        assert_eq!(recorder.take().events.len(), 1);
    }

    #[test]
    fn a_long_recording_keeps_what_the_person_did_and_what_took_longest() {
        let start = Instant::now();
        let mut recorder = Recorder::default();
        recorder.note("click Send", More::default(), start);
        for index in 0..100u32 {
            recorder.note(&format!("drew part {index}"), More::held(f64::from(index)), start + index * MS);
        }
        recorder.note("ping", More { took: Some(5.0), ..More::default() }, start + 101 * MS);
        let steps = recorder.steps_around(start, start + SECOND);
        assert_eq!(steps.len(), MOST_STEPS);
        let names: Vec<&str> = steps.iter().map(|step| step["what"].as_str().unwrap()).collect();
        assert_eq!([names[0], names[1], names[MOST_STEPS - 1]], ["click Send", "drew part 54", "ping"]);
    }

    #[test]
    fn a_minute_has_its_most_and_a_lost_report_goes_with_the_next() {
        let start = Instant::now();
        let mut recorder = Recorder::default();
        for _ in 0..70 {
            let hitch = event_of(json!({ "type": "hitch", "ms": 250 }));
            recorder.event(hitch, start, start + SECOND, UNIX_EPOCH + SECOND);
        }
        assert!(!recorder.urgent);
        recorder.use_ms = 1_200.6;
        let report = recorder.take();
        assert_eq!((report.events.len(), report.use_ms), (60, 1_201));
        recorder.put_back(report);
        let freeze = event_of(json!({ "type": "freeze", "ms": 2_500 }));
        recorder.event(freeze, start + 60 * SECOND, start + 61 * SECOND, UNIX_EPOCH + 61 * SECOND);
        assert!(recorder.urgent);
        let first = recorder.take();
        assert_eq!((first.events.len(), first.use_ms), (60, 1_201));
        assert_eq!(recorder.take().events[0]["type"], "freeze");
    }
}
