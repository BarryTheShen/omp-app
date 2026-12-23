//! Pings beside the app's own link (the web's `packages/client/src/pings.ts`), to tell a slow network from an app in its
//! own way: a call that waits while a ping beside it comes straight back waited for the server, or for data ahead of it on
//! the one link; one whose ping waits too, waited for the network. They go into the recording (`recorder.rs`): one every
//! 30 s while the app is used, and one every 2 s while a call waits.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use crate::recorder;

const EVERY: Duration = Duration::from_secs(30);
const WHILE_WAITING_EVERY: Duration = Duration::from_secs(2);
/// A call waiting this long is worth a ping; one waiting far longer waits by design (a shell command, a compaction).
const WAITED: Duration = Duration::from_millis(700);
const BY_DESIGN: Duration = Duration::from_secs(30);
/// No answer this long: lost.
const LOST: Duration = Duration::from_secs(10);
/// What the server answers with nothing, to anyone who can reach it (the contracts' `PING_PATH`).
const PATH: &str = "/ping";

/// Straight to the server, as the link goes: no proxy of the computer's.
static HTTP: LazyLock<Option<reqwest::Client>> =
    LazyLock::new(|| reqwest::Client::builder().no_proxy().timeout(LOST).build().ok());

#[derive(Default)]
pub struct Pings {
    sent: Option<Instant>,
    out: Arc<AtomicBool>,
}

impl Pings {
    /// Whether one is due at `now`, with calls out for `waits`.
    fn due(&self, now: Instant, waits: &[Duration]) -> bool {
        if self.out.load(Ordering::SeqCst) {
            return false;
        }
        let Some(sent) = self.sent else { return true };
        let since = now.saturating_duration_since(sent);
        let waiting = || waits.iter().any(|waited| (WAITED..=BY_DESIGN).contains(waited));
        since >= EVERY || (since >= WHILE_WAITING_EVERY && waiting())
    }

    /// The app is in use: a ping goes to `origin` when one is due.
    pub fn tick(&mut self, origin: &str) {
        let now = Instant::now();
        let Some(http) = HTTP.as_ref().filter(|_| origin.starts_with("http")) else { return };
        if !self.due(now, &recorder::waits()) {
            return;
        }
        self.sent = Some(now);
        self.out.store(true, Ordering::SeqCst);
        let ping = http.get(format!("{}{PATH}", origin.trim_end_matches('/'))).send();
        let (asked, out) = (recorder::asked("ping".into(), None), Arc::clone(&self.out));
        tokio::spawn(async move {
            let came = ping.await.is_ok();
            out.store(false, Ordering::SeqCst);
            asked.ended(if came { "ping" } else { "ping lost" });
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_every_half_minute_and_every_two_seconds_while_a_call_waits() {
        let start = Instant::now();
        let second = Duration::from_secs(1);
        let mut pings = Pings::default();
        assert!(pings.due(start, &[]));
        pings.sent = Some(start);
        assert!(!pings.due(start + 29 * second, &[second / 2]));
        assert!(pings.due(start + 30 * second, &[]));
        assert!(pings.due(start + 2 * second, &[second]));
        assert!(!pings.due(start + second, &[second]));
        // A command that runs for minutes is waited for by design.
        assert!(!pings.due(start + 2 * second, &[60 * second]));
        pings.out.store(true, Ordering::SeqCst);
        assert!(!pings.due(start + 60 * second, &[second]));
    }
}
