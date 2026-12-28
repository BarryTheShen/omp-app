//! What a chat's run settled with, from its live events, as the web app's inbox reads it
//! (`apps/ui/src/inbox/attention.ts`, omp 18.12.6 `#settledRunStatus`): a turn done, a turn stopped with an error (omp's
//! reason), or the chat's omp gone (it quit on its own, or could not start). The desktop notifications are raised from
//! it (`completion.notify`, `error.notify`).

use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Attention {
    Done,
    Error(String),
    Crashed(String),
    Unstarted(String),
}

/// omp's rule for a run that settled: done when the turn's last reply ended normally, an error when it stopped with one,
/// and nothing when it was aborted or there is no reply.
fn outcome_of(messages: &Value) -> Option<Attention> {
    let last = messages.as_array()?.iter().rev().find(|message| message["role"] == "assistant")?;
    match last["stopReason"].as_str() {
        Some("error") => Some(Attention::Error(last["errorMessage"].as_str().unwrap_or("").to_owned())),
        Some("aborted") => None,
        _ => Some(Attention::Done),
    }
}

/// Follows one chat's live events: a final `agent_end` is judged at once; while omp retries, an end says nothing; an end
/// with more to come (`isTerminal: false`) is said when the session settles, unless a new run starts first. A chat's
/// omp that exits on its own, or fails to start, is said at once; one the server stops is not.
#[derive(Default)]
pub struct AttentionTracker {
    retrying: bool,
    pending: Option<Attention>,
}

impl AttentionTracker {
    /// Whether the chat's run ends with this event, however it does: one the person stopped too, of which `take` says
    /// nothing. Asked before `take`.
    pub fn ends(&self, payload: &Value) -> bool {
        let event = &payload["event"];
        match (payload["kind"].as_str(), event["type"].as_str()) {
            (Some("process"), _) => matches!(payload["status"].as_str(), Some("exited" | "error")),
            (Some("event"), Some("agent_end")) => !self.retrying && event["isTerminal"] != false,
            (Some("event"), Some("session_settled")) => true,
            _ => false,
        }
    }

    /// One live event's payload (`{kind: "event" | "process", …}`); what the run settled with, or None.
    pub fn take(&mut self, payload: &Value) -> Option<Attention> {
        if payload["kind"] == "process" {
            let status = payload["status"].as_str()?;
            if status != "exited" && status != "error" {
                return None;
            }
            self.pending = None;
            self.retrying = false;
            let reason = payload["error"]["message"].as_str().unwrap_or("").to_owned();
            return Some(if status == "exited" { Attention::Crashed(reason) } else { Attention::Unstarted(reason) });
        }
        if payload["kind"] != "event" {
            return None;
        }
        let event = &payload["event"];
        match event["type"].as_str()? {
            "agent_start" => {
                self.pending = None;
                None
            }
            "auto_retry_start" => {
                self.retrying = true;
                None
            }
            "auto_retry_end" => {
                self.retrying = false;
                None
            }
            "agent_end" => {
                let outcome = if self.retrying { None } else { outcome_of(&event["messages"]) };
                if event["isTerminal"] == false {
                    self.pending = outcome;
                    return None;
                }
                self.pending = None;
                outcome
            }
            "session_settled" => self.pending.take(),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    //! The web tracker's cases (`attention.test.ts`), one for one.
    use super::*;
    use serde_json::json;

    fn event(value: Value) -> Value {
        json!({ "kind": "event", "event": value })
    }
    fn process(status: &str, message: Option<&str>) -> Value {
        match message {
            Some(message) => json!({ "kind": "process", "status": status, "error": { "code": "internal", "message": message } }),
            None => json!({ "kind": "process", "status": status }),
        }
    }
    fn reply(stop: &str, error: Option<&str>) -> Value {
        match error {
            Some(error) => json!({ "role": "assistant", "content": [], "stopReason": stop, "errorMessage": error }),
            None => json!({ "role": "assistant", "content": [], "stopReason": stop }),
        }
    }
    fn end(messages: Vec<Value>, terminal: Option<bool>) -> Value {
        match terminal {
            Some(terminal) => event(json!({ "type": "agent_end", "messages": messages, "isTerminal": terminal })),
            None => event(json!({ "type": "agent_end", "messages": messages })),
        }
    }
    fn user() -> Value {
        json!({ "role": "user", "content": "hi" })
    }

    #[test]
    fn a_final_end_is_done_or_an_error_with_omps_reason() {
        let mut tracker = AttentionTracker::default();
        assert_eq!(tracker.take(&end(vec![user(), reply("stop", None)], None)), Some(Attention::Done));
        assert_eq!(
            tracker.take(&end(vec![reply("toolUse", None), reply("error", Some("Invalid API key"))], None)),
            Some(Attention::Error("Invalid API key".into()))
        );
    }

    #[test]
    fn an_aborted_turn_or_one_without_a_reply_settles_with_nothing() {
        let mut tracker = AttentionTracker::default();
        assert_eq!(tracker.take(&end(vec![reply("aborted", None)], None)), None);
        assert_eq!(tracker.take(&end(vec![user()], None)), None);
        assert_eq!(tracker.take(&end(vec![reply("stop", None), reply("aborted", None)], None)), None);
    }

    #[test]
    fn while_omp_retries_an_end_says_nothing() {
        let mut tracker = AttentionTracker::default();
        tracker.take(&event(json!({ "type": "auto_retry_start", "attempt": 1, "maxAttempts": 3 })));
        assert_eq!(tracker.take(&end(vec![reply("error", Some("overloaded"))], None)), None);
        tracker.take(&event(json!({ "type": "auto_retry_end", "success": true, "attempt": 1 })));
        assert_eq!(tracker.take(&end(vec![reply("stop", None)], None)), Some(Attention::Done));
    }

    #[test]
    fn a_run_ends_with_its_last_event_also_when_nothing_is_said_of_it() {
        let mut tracker = AttentionTracker::default();
        assert!(tracker.ends(&end(vec![reply("aborted", None)], None)));
        assert!(!tracker.ends(&end(vec![reply("stop", None)], Some(false))));
        assert!(tracker.ends(&event(json!({ "type": "session_settled" }))));
        assert!(tracker.ends(&process("exited", None)));
        assert!(!tracker.ends(&process("ready", None)));
        tracker.take(&event(json!({ "type": "auto_retry_start", "attempt": 1, "maxAttempts": 3 })));
        assert!(!tracker.ends(&end(vec![reply("error", Some("overloaded"))], None)));
    }

    #[test]
    fn an_end_with_more_to_come_is_said_when_the_session_settles() {
        let mut tracker = AttentionTracker::default();
        let settled = || event(json!({ "type": "session_settled" }));
        assert_eq!(tracker.take(&end(vec![reply("stop", None)], Some(false))), None);
        assert_eq!(tracker.take(&settled()), Some(Attention::Done));
        assert_eq!(tracker.take(&settled()), None);

        assert_eq!(tracker.take(&end(vec![reply("stop", None)], Some(false))), None);
        tracker.take(&event(json!({ "type": "agent_start" })));
        assert_eq!(tracker.take(&settled()), None);
        assert_eq!(tracker.take(&end(vec![reply("error", Some("boom"))], None)), Some(Attention::Error("boom".into())));
        assert_eq!(tracker.take(&settled()), None);
    }

    #[test]
    fn omp_that_quits_or_cannot_start_is_said_one_the_server_stops_is_not() {
        let mut tracker = AttentionTracker::default();
        assert_eq!(
            tracker.take(&process("exited", Some("omp exited with code 1"))),
            Some(Attention::Crashed("omp exited with code 1".into()))
        );
        assert_eq!(
            tracker.take(&process("error", Some("omp was not found"))),
            Some(Attention::Unstarted("omp was not found".into()))
        );
        assert_eq!(tracker.take(&process("stopped", None)), None);
        assert_eq!(tracker.take(&process("running", None)), None);
    }
}
