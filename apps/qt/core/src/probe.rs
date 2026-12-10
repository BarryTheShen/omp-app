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

/// Whether a request is one a person's action makes and is asked about later ("I opened a chat and sent…"): written
/// down however fast it was. A chat's `request` counts only for what a person does (send, steer, stop, compact, a new
/// chat, a model or thinking change): opening a chat asks for its state, model menu and commands, a dozen lines of no
/// interest unless slow or failed.
pub fn always(port: &str, method: &str, asked: Option<&str>) -> bool {
    port == "A0.chatSession"
        && match method {
            "open" | "rename" | "pauseAll" | "cancelContinue" => true,
            "request" => matches!(
                asked,
                Some(
                    "prompt" | "steer" | "follow_up" | "abort" | "abort_and_prompt" | "compact" | "new_session"
                        | "set_model" | "set_thinking_level" | "cycle_thinking_level" | "bash"
                )
            ),
            _ => false,
        }
}
