//! Who follows a chat's status hub stream (`A0.status/changed/chat:<id>`): the Usage and Jobs panels of the open chat, and
//! the rows of each chat whose helpers are unfolded in the list. A stream carries every section of its chat, and a second
//! subscription to it would take the first one's events away: those who want the same share one.

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// What shows a section of a chat's status.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Panel {
    Usage,
    Jobs,
    /// The chat's helpers (omp's subagents), in the chat list.
    Helpers,
}

pub const PANELS: [Panel; 3] = [Panel::Usage, Panel::Jobs, Panel::Helpers];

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
            Panel::Helpers => "subagents",
        }
    }

    pub fn shows(self, value: Option<&Value>) -> Section {
        match (self, value) {
            (_, None) => Section::Ask,
            (Panel::Usage, Some(Value::Null)) => Section::Stays,
            (Panel::Usage, Some(usage)) => Section::Is(json!({ "usage": usage })),
            // Null while the chat has no omp.
            (Panel::Helpers, Some(helpers)) => Section::Is(helpers.clone()),
            (Panel::Jobs, Some(jobs)) => {
                // A chat whose omp is not running has none.
                let jobs = if jobs.is_null() { json!({ "running": [], "recent": [] }) } else { jobs.clone() };
                Section::Is(json!({ "jobs": jobs, "problem": null, "older": false }))
            }
        }
    }
}

/// What to do on the link once one more asked to follow: let each of `leave` go, then follow as number `turn`.
#[derive(Debug, PartialEq, Eq)]
pub struct Start {
    pub leave: Vec<String>,
    pub turn: u64,
}

#[derive(Default)]
pub struct ChatHub {
    /// The streams followed now, each with its follow's number: one that ended clears only its own.
    follows: HashMap<String, u64>,
    turn: u64,
    /// The open chat's stream, and which opening of a chat the panels' follow belongs to: the same chat opened again needs a
    /// new one, as an earlier opening's values are dropped.
    open: Option<(String, u64)>,
    usage: bool,
    jobs: bool,
    /// The streams of the chats whose helpers show in the list.
    helpers: HashSet<String>,
}

impl ChatHub {
    fn start(&mut self, stream: &str, mut leave: Vec<String>) -> Start {
        self.turn += 1;
        if self.follows.insert(stream.to_owned(), self.turn).is_some() {
            leave.push(stream.to_owned());
        }
        Start { leave, turn: self.turn }
    }

    /// The stream to let go, once nobody wants it.
    fn left(&mut self, stream: String) -> Option<String> {
        let wanted = PANELS.iter().any(|&panel| self.wants(panel, &stream));
        (!wanted && self.follows.remove(&stream).is_some()).then_some(stream)
    }

    /// `panel` shows and wants the open chat's `stream`. None when it follows it already; one more that joins starts a new
    /// follow, whose first read gives it its section.
    pub fn follow(&mut self, panel: Panel, stream: &str, opening: u64) -> Option<Start> {
        if panel == Panel::Helpers {
            let joined = !self.helpers.insert(stream.to_owned());
            return (!joined || !self.follows.contains_key(stream)).then(|| self.start(stream, Vec::new()));
        }
        let joined = self.wants(panel, stream);
        match panel {
            Panel::Usage => self.usage = true,
            _ => self.jobs = true,
        }
        let open = (stream.to_owned(), opening);
        if joined && self.open.as_ref() == Some(&open) && self.follows.contains_key(stream) {
            return None;
        }
        let before = self.open.replace(open).filter(|(before, _)| before != stream);
        let leave = before.and_then(|(before, _)| self.left(before)).into_iter().collect();
        Some(self.start(stream, leave))
    }

    /// `panel` of the open chat closed: the stream to let go, if any.
    pub fn stop(&mut self, panel: Panel) -> Option<String> {
        match panel {
            Panel::Usage => self.usage = false,
            _ => self.jobs = false,
        }
        if self.usage || self.jobs {
            return None;
        }
        let (stream, _) = self.open.take()?;
        self.left(stream)
    }

    /// Only these streams' chats show their helpers: the streams to let go.
    pub fn only_helpers_of(&mut self, streams: &[String]) -> Vec<String> {
        let folded: Vec<String> = self.helpers.iter().filter(|stream| !streams.contains(stream)).cloned().collect();
        folded.into_iter().filter_map(|stream| {
            self.helpers.remove(&stream);
            self.left(stream)
        }).collect()
    }

    pub fn wants(&self, panel: Panel, stream: &str) -> bool {
        let open = self.open.as_ref().is_some_and(|(open, _)| open == stream);
        match panel {
            Panel::Usage => self.usage && open,
            Panel::Jobs => self.jobs && open,
            Panel::Helpers => self.helpers.contains(stream),
        }
    }

    /// The follow numbered `turn` ended (the link closed): the next ask starts another.
    pub fn ended(&mut self, turn: u64) {
        self.follows.retain(|_, each| *each != turn);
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
        assert_eq!(hub.follow(Panel::Jobs, "a", 1), Some(Start { leave: vec![], turn: 1 }));
        assert_eq!(hub.follow(Panel::Jobs, "a", 1), None);
    }

    #[test]
    fn the_same_chat_opened_again_is_followed_again() {
        let mut hub = ChatHub::default();
        hub.follow(Panel::Usage, "a", 1);
        assert_eq!(hub.follow(Panel::Usage, "a", 2), Some(Start { leave: vec!["a".into()], turn: 2 }));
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
        assert_eq!(hub.follow(Panel::Jobs, "a", 1), Some(Start { leave: vec![], turn: 2 }));
        hub.ended(1);
        assert_eq!(hub.follow(Panel::Jobs, "a", 1), None);
    }

    #[test]
    fn the_open_chats_panels_and_its_helpers_in_the_list_share_its_stream() {
        let mut hub = ChatHub::default();
        assert!(hub.follow(Panel::Helpers, "a", 0).is_some());
        assert_eq!(hub.follow(Panel::Helpers, "a", 0), None);
        // The panel's first read brings the helpers too.
        assert_eq!(hub.follow(Panel::Usage, "a", 1), Some(Start { leave: vec!["a".into()], turn: 2 }));
        assert!(hub.wants(Panel::Helpers, "a") && hub.wants(Panel::Usage, "a") && !hub.wants(Panel::Jobs, "a"));
        // Another chat opens: the first one's rows are followed on.
        assert_eq!(hub.follow(Panel::Usage, "b", 2), Some(Start { leave: vec![], turn: 3 }));
        assert!(!hub.wants(Panel::Usage, "a"));
        assert_eq!(hub.follow(Panel::Helpers, "a", 0), None);
        // Folded: its stream goes, and that of the open chat stays.
        hub.follow(Panel::Helpers, "b", 0);
        assert_eq!(hub.only_helpers_of(&["b".into()]), ["a"]);
        assert_eq!(hub.only_helpers_of(&[]), Vec::<String>::new());
        assert_eq!(hub.stop(Panel::Usage), Some("b".into()));
    }

    #[test]
    fn the_rows_of_two_chats_are_followed_side_by_side_and_again_after_a_lost_link() {
        let mut hub = ChatHub::default();
        hub.follow(Panel::Helpers, "a", 0);
        hub.follow(Panel::Helpers, "b", 0);
        hub.ended(1);
        assert!(hub.follow(Panel::Helpers, "a", 0).is_some());
        assert_eq!(hub.follow(Panel::Helpers, "b", 0), None);
    }
}
