//! The desktop app's side of the server's slow-load alarm (the web's `packages/client/src/times.ts`): each call's time
//! from its frame going out to its answer, summed by kind (`<port>.<method>`, `:<omp method>` for a chat request), and
//! handed to the server (`A0.app.reportTimes`) once a minute, or with the next call after one over 5 s; and each send of
//! the person's, from the press until the server took it, a lost one with why. The server decides what is an alert.

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

/// A call slower than this is reported with the next call, not with the minute's report.
pub const REPORT_AT_ONCE_MS: u64 = 5_000;
const REPORT_EVERY: Duration = Duration::from_secs(60);

/// Why a send did not go through, in the words the alarm tells it with (the web's `SendLost`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SendLost {
    NoConnection,
    NoAnswer,
    Refused,
}

impl SendLost {
    pub fn words(self) -> &'static str {
        match self {
            SendLost::NoConnection => "no connection",
            SendLost::NoAnswer => "no answer",
            SendLost::Refused => "refused",
        }
    }
}

#[derive(Default)]
pub struct CallTimes {
    calls: BTreeMap<String, (u64, u64, u64)>,
    sends: Vec<Value>,
    due: Option<Instant>,
}

impl CallTimes {
    /// Records one call; returns the report's arguments when one is due (the collected calls are then cleared).
    pub fn record(&mut self, kind: &str, ms: u64, now: Instant) -> Option<Value> {
        let entry = self.calls.entry(kind.to_owned()).or_insert((0, 0, 0));
        entry.0 += 1;
        entry.1 += ms;
        entry.2 = entry.2.max(ms);
        self.report(ms > REPORT_AT_ONCE_MS, now)
    }

    /// Records one send of the person's (`kind`: "chat message", "workbench reply"…), `lost` when the server did not
    /// take it; returns the report's arguments when one is due.
    pub fn record_send(&mut self, kind: &str, ms: u64, lost: Option<SendLost>, now: Instant) -> Option<Value> {
        self.sends.push(match lost {
            None => json!({ "kind": kind, "ms": ms }),
            Some(why) => json!({ "kind": format!("{kind} {}", why.words()), "ms": null }),
        });
        self.report(lost.is_some() || ms > REPORT_AT_ONCE_MS, now)
    }

    fn report(&mut self, at_once: bool, now: Instant) -> Option<Value> {
        let due = *self.due.get_or_insert(now + REPORT_EVERY);
        if !at_once && now < due {
            return None;
        }
        self.due = None;
        let calls: Vec<Value> = std::mem::take(&mut self.calls)
            .into_iter()
            .take(400)
            .map(|(kind, (n, total, max))| json!({ "kind": kind, "n": n, "totalMs": total, "maxMs": max }))
            .collect();
        let sends = std::mem::take(&mut self.sends);
        Some(json!({ "device": crate::recorder::DEVICE, "calls": calls, "sends": sends }))
    }
}

/// A call's name in the reports: `A0.threads.list`, `A0.chatSession.request:get_state`.
pub fn named(port: &str, method: &str, asked: Option<&str>) -> String {
    match asked {
        Some(asked) => format!("{port}.{method}:{asked}"),
        None => format!("{port}.{method}"),
    }
}

/// A call's kind as the alarm names it; `None` for the report itself.
pub fn kind_of(port: &str, method: &str, asked: Option<&str>) -> Option<String> {
    (port != "A0.app" || method != "reportTimes").then(|| named(port, method, asked))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ordinary_calls_wait_for_the_minute_and_a_slow_one_goes_at_once() {
        let start = Instant::now();
        let mut times = CallTimes::default();
        assert_eq!(times.record("A0.threads.read", 200, start), None);
        assert_eq!(times.record("A0.threads.read", 600, start + Duration::from_secs(30)), None);
        let report = times.record("A0.todos.list", 50, start + Duration::from_secs(61)).unwrap();
        assert_eq!(
            report["calls"],
            json!([
                { "kind": "A0.threads.read", "n": 2, "totalMs": 800, "maxMs": 600 },
                { "kind": "A0.todos.list", "n": 1, "totalMs": 50, "maxMs": 50 },
            ])
        );
        assert_eq!(report["device"], "omp-desktop");
        let slow = times.record("A1.sessionFileStore.readEntryWindow", 19_853, start + Duration::from_secs(62)).unwrap();
        assert_eq!(slow["calls"][0]["maxMs"], 19_853);
        assert_eq!(kind_of("A0.app", "reportTimes", None), None);
        // A send waits for the minute as well; a lost one is told at once, with why.
        assert_eq!(times.record_send("chat message", 900, None, start + Duration::from_secs(63)), None);
        let lost = times.record_send("workbench reply", 120_000, Some(SendLost::NoAnswer), start + Duration::from_secs(64));
        assert_eq!(
            lost.unwrap()["sends"],
            json!([{ "kind": "chat message", "ms": 900 }, { "kind": "workbench reply no answer", "ms": null }])
        );
        assert_eq!(kind_of("A0.chatSession", "request", Some("get_state")).as_deref(), Some("A0.chatSession.request:get_state"));
    }
}
