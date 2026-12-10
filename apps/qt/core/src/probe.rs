//! Probe lines (thread "Desktop app: probes and logs"): this crate says what happened (a request to the server, how long
//! it took, how it failed), and the app writes it to its log (`applog.cpp`'s `omp.probe` lines) through the sink it sets
//! at start. Without a sink (tests, tools) nothing is written. Fields hold names and timings, never message text.

use std::sync::OnceLock;

use serde_json::Value;

type Sink = fn(&str, &Value);

static SINK: OnceLock<Sink> = OnceLock::new();

/// Where probe lines go: the app's log. Set once, at start.
pub fn set_sink(sink: Sink) {
    let _ = SINK.set(sink);
}

/// A probe line of `kind` with `fields` (a JSON object).
pub fn emit(kind: &str, fields: &Value) {
    if let Some(sink) = SINK.get() {
        sink(kind, fields);
    }
}

/// A request at least this slow is written down, whatever it was.
pub const SLOW_MS: u128 = 300;

/// Whether a request is one a person's action makes and is asked about later ("I opened a chat and…"): written down
/// however fast it was. Polls that run every few seconds are left out unless slow or failed.
pub fn always(port: &str, method: &str) -> bool {
    port == "A0.chatSession" && matches!(method, "open" | "request" | "rename" | "pauseAll" | "cancelContinue")
}
