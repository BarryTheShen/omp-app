//! Which of the chat's side panels follow its status hub stream (`A0.status/changed/chat:<id>`). The Usage and Jobs
//! panels share one stream: it carries every section of the chat, and a second subscription to it would take the first
//! one's events away.

use serde_json::{json, Value};

/// A side panel that shows a section of the chat's status.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Panel {
    Usage,
    Jobs,
}

/// What a panel shows of its section, as the hub's answer or a push has it.
#[derive(Debug, PartialEq)]
pub enum Section {
    Is(Value),
    /// What it showed last: the chat's omp is not running (yet), and its numbers come once it does. Asked for, the
    /// server could only answer that no such chat is open.
    Stays,
    /// The hub could not read it and left it out: ask for it.
    Ask,
}

impl Panel {
    /// The section it shows.
    pub fn name(self) -> &'static str {
        match self {
            Panel::Usage => "stats",
            Panel::Jobs => "jobs",
        }
    }

    pub fn shows(self, value: Option<&Value>) -> Section {
        match (self, value) {
            (_, None) => Section::Ask,
            (Panel::Usage, Some(Value::Null)) => Section::Stays,
            (Panel::Usage, Some(usage)) => Section::Is(json!({ "usage": usage })),
            (Panel::Jobs, Some(jobs)) => {
                // A chat whose omp is not running has none.
                let jobs = if jobs.is_null() { json!({ "running": [], "recent": [] }) } else { jobs.clone() };
                Section::Is(json!({ "jobs": jobs, "problem": null, "older": false }))
            }
        }
    }
}

/// What to do on the link once a panel asked to follow: let `leave` go, then follow as number `turn`.
#[derive(Debug, PartialEq, Eq)]
pub struct Start {
    pub leave: Option<String>,
    pub turn: u64,
}

#[derive(Default)]
pub struct ChatHub {
    stream: Option<String>,
    /// Each follow takes a new number: one that ended clears only its own.
    turn: u64,
    /// Which opening of a chat the follow belongs to: the same chat opened again needs a new one, as an earlier
    /// opening's values are dropped.
    opening: u64,
    usage: bool,
    jobs: bool,
}

impl ChatHub {
    fn wanted(&mut self, panel: Panel) -> &mut bool {
        match panel {
            Panel::Usage => &mut self.usage,
            Panel::Jobs => &mut self.jobs,
        }
    }

    /// `panel` shows and wants `stream`. None when it follows it already; a panel joining starts a new follow, whose
    /// first read gives it its section.
    pub fn follow(&mut self, panel: Panel, stream: &str, opening: u64) -> Option<Start> {
        let joined = std::mem::replace(self.wanted(panel), true);
        if joined && self.stream.as_deref() == Some(stream) && self.opening == opening {
            return None;
        }
        self.opening = opening;
        self.turn += 1;
        Some(Start { leave: self.stream.replace(stream.to_owned()), turn: self.turn })
    }

    /// `panel` closed: the stream to let go, once no panel wants it.
    pub fn stop(&mut self, panel: Panel) -> Option<String> {
        *self.wanted(panel) = false;
        if self.usage || self.jobs { None } else { self.stream.take() }
    }

    pub fn wants(&self, panel: Panel) -> bool {
        match panel {
            Panel::Usage => self.usage,
            Panel::Jobs => self.jobs,
        }
    }

    /// The follow numbered `turn` ended (the link closed): the panel's next ask starts another.
    pub fn ended(&mut self, turn: u64) {
        if self.turn == turn {
            self.stream = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chat_whose_omp_does_not_run_yet_is_not_asked_for_its_numbers() {
        assert_eq!(Panel::Usage.shows(Some(&Value::Null)), Section::Stays);
        assert_eq!(Panel::Usage.shows(Some(&json!({ "stats": 1 }))), Section::Is(json!({ "usage": { "stats": 1 } })));
        let none = json!({ "jobs": { "running": [], "recent": [] }, "problem": null, "older": false });
        assert_eq!(Panel::Jobs.shows(Some(&Value::Null)), Section::Is(none));
        // Only a section the hub left out is asked for.
        assert_eq!((Panel::Usage.shows(None), Panel::Jobs.shows(None)), (Section::Ask, Section::Ask));
    }

    #[test]
    fn asking_again_changes_nothing_while_the_follow_runs() {
        let mut hub = ChatHub::default();
        assert_eq!(hub.follow(Panel::Jobs, "a", 1), Some(Start { leave: None, turn: 1 }));
        assert_eq!(hub.follow(Panel::Jobs, "a", 1), None);
    }

    #[test]
    fn the_same_chat_opened_again_is_followed_again() {
        let mut hub = ChatHub::default();
        hub.follow(Panel::Usage, "a", 1);
        assert_eq!(hub.follow(Panel::Usage, "a", 2), Some(Start { leave: Some("a".into()), turn: 2 }));
    }

    #[test]
    fn one_panel_closing_after_the_other_opened_keeps_the_stream() {
        let mut hub = ChatHub::default();
        hub.follow(Panel::Usage, "a", 1);
        assert!(hub.follow(Panel::Jobs, "a", 1).is_some());
        assert_eq!(hub.stop(Panel::Usage), None);
        assert_eq!(hub.follow(Panel::Jobs, "a", 1), None);
        assert_eq!(hub.stop(Panel::Jobs), Some("a".into()));
    }

    #[test]
    fn a_closed_link_is_followed_again_but_not_by_a_late_end() {
        let mut hub = ChatHub::default();
        hub.follow(Panel::Jobs, "a", 1);
        hub.ended(1);
        assert_eq!(hub.follow(Panel::Jobs, "a", 1), Some(Start { leave: None, turn: 2 }));
        hub.ended(1);
        assert_eq!(hub.follow(Panel::Jobs, "a", 1), None);
    }
}
