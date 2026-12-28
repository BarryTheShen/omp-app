//! Why a chat could not open, in words a person can act on, and what they can do about it: the web app's
//! `apps/ui/src/chat/openFailure.ts`. A chat whose omp stopped as it started carries the server's reason (`startup`):
//! trying again would fail the same way, so the words say what is missing and where to fix it, and the action is New
//! chat; so it is for a chat the server no longer has. Any other failure is said in its own words, with Try again.

use crate::client::CallError;

/// What the person can do about a chat that could not open.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenAction {
    Reopen,
    NewChat,
}

impl OpenAction {
    /// As QML reads it.
    pub fn as_str(self) -> &'static str {
        match self {
            OpenAction::Reopen => "reopen",
            OpenAction::NewChat => "new-chat",
        }
    }
}

fn detail<'a>(error: &'a CallError, key: &str) -> Option<&'a str> {
    match error {
        CallError::App(app) => app.details.get(key).and_then(|value| value.as_str()),
        CallError::Ended(_) => None,
    }
}

fn code(error: &CallError) -> Option<&str> {
    match error {
        CallError::App(app) => Some(app.code.as_str()),
        CallError::Ended(_) => None,
    }
}

pub fn open_failure_text(error: &CallError) -> String {
    match detail(error, "startup") {
        Some("no_model") => return "Could not open this chat: its model is not set up. Sign in to a provider under \
             Settings → Providers → Sign-in, choose a model in the message box, then start a new chat."
            .into(),
        Some("no_credentials") => return "Could not open this chat: its model's sign-in does not work any more. Sign in again \
             under Settings → Providers → Sign-in, then start a new chat."
            .into(),
        Some("other") => return "Could not open this chat: its program stopped as it started. Open a terminal and run \
             “omp-app tui” to see why, then start a new chat."
            .into(),
        _ => {}
    }
    if code(error) == Some("not_found") {
        return "Could not open this chat: the app's server no longer has it.".into();
    }
    format!("Could not open this chat: {error}")
}

pub fn open_failure_action(error: &CallError) -> OpenAction {
    if detail(error, "startup").is_some() || code(error) == Some("not_found") {
        OpenAction::NewChat
    } else {
        OpenAction::Reopen
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::client::Ended;
    use crate::protocol::AppError;
    use serde_json::{json, Map, Value};

    fn failure(code: &str, message: &str, details: Value) -> CallError {
        let details: Map<String, Value> = details.as_object().cloned().unwrap_or_default();
        CallError::App(AppError { code: code.into(), message: message.into(), retryable: true, details })
    }

    fn failed(startup: Option<&str>) -> CallError {
        let details = startup.map_or(json!({}), |startup| json!({ "startup": startup }));
        failure("omp_exited", "omp stopped while it was starting. Try again.", details)
    }

    #[test]
    fn omp_stopped_for_want_of_a_model_says_where_to_set_it_up_not_to_try_again() {
        let text = open_failure_text(&failed(Some("no_model")));
        assert!(text.contains("model is not set up"));
        assert!(text.contains("Settings → Providers → Sign-in"));
        assert!(!text.contains("Try again"));
        assert!(open_failure_text(&failed(Some("no_credentials"))).contains("Settings → Providers → Sign-in"));
    }

    #[test]
    fn each_startup_reason_gets_its_own_words_and_a_failure_without_one_keeps_its_own() {
        let words: std::collections::HashSet<String> =
            ["no_model", "no_credentials", "other"].iter().map(|reason| open_failure_text(&failed(Some(reason)))).collect();
        assert_eq!(words.len(), 3);
        assert_eq!(open_failure_text(&failed(None)), "Could not open this chat: omp stopped while it was starting. Try again.");
    }

    #[test]
    fn a_chat_the_server_no_longer_has_says_so_with_new_chat_as_does_one_whose_omp_stopped_as_it_started() {
        let missing = failure("not_found", "Thread 01a1b3f2 was not found", json!({}));
        assert_eq!(open_failure_text(&missing), "Could not open this chat: the app's server no longer has it.");
        assert_eq!(open_failure_action(&missing), OpenAction::NewChat);
        assert_eq!(open_failure_action(&failed(Some("no_model"))), OpenAction::NewChat);
    }

    #[test]
    fn any_other_failure_gets_try_again() {
        let timed_out = failure("unavailable", "Connection to the app server timed out", json!({}));
        assert_eq!(open_failure_action(&timed_out), OpenAction::Reopen);
        assert_eq!(open_failure_action(&failed(None)), OpenAction::Reopen);
        let lost = CallError::Ended(Ended::Lost("closed".into()));
        assert_eq!(open_failure_action(&lost), OpenAction::Reopen);
        assert!(open_failure_text(&lost).starts_with("Could not open this chat: "));
    }
}
