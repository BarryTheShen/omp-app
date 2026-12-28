//! Where a window stands: one place at a time in its middle (a chat, a new chat, the dashboard, an agent's page, one of a chat's
//! helpers), and the way
//! back and forward through the places before it, as a browser's. Kept per server on this computer (`FILE`), so a start opens
//! where the last one ended.

use crate::drafts::new_chat_key;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The kept places of a server: `places-<host and port>.json`, or `places.json` before a server is known.
pub fn file(server: &str) -> String {
    format!("places{}.json", of_server(server))
}

/// What the versions before 0.2.1000 kept: workspaces, each with windows. Read once (`Places::from_workspaces`) and never
/// written, so that a version before still starts from it.
pub fn workspaces_file(server: &str) -> String {
    format!("panes{}.json", of_server(server))
}

fn of_server(server: &str) -> String {
    let name = |char: char| if char.is_ascii_alphanumeric() || char == '.' || char == '-' { char } else { '_' };
    let host: String = server.split("://").nth(1).unwrap_or_default().chars().map(name).collect();
    if host.is_empty() { host } else { format!("-{host}") }
}

/// How far back (and forward) the places are kept.
pub const STEPS: usize = 50;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Chat,
    New,
    Dashboard,
    Agent,
    /// One of a chat's helpers (omp's subagents).
    Helper,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Place {
    pub kind: Kind,
    /// A chat's id, an agent's or a helper's. A new chat has none until its first message goes: then the name it goes by until the server has given
    /// it an id (`omp_core::unsent`).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub id: String,
    /// A chat's file: a chat asked for by its id alone can fail to open. A helper's transcript, whose name says less than
    /// its id: a helper of its own has only the last part of it.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub file: String,
    /// The chat whose helper it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub of: Option<Whose>,
}

/// The chat of a helper, as its own place has it.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Whose {
    pub id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub file: String,
}

/// The same place, whether its file is known or not.
impl PartialEq for Place {
    fn eq(&self, other: &Self) -> bool {
        let of = |place: &Self| place.of.as_ref().map(|chat| chat.id.clone());
        self.kind == other.kind && self.id == other.id && of(self) == of(other)
    }
}

impl Place {
    pub fn chat(id: &str, file: &str) -> Self {
        Place { kind: Kind::Chat, id: id.to_owned(), file: file.to_owned(), of: None }
    }

    pub fn new_chat() -> Self {
        Place { kind: Kind::New, id: String::new(), file: String::new(), of: None }
    }

    pub fn dashboard() -> Self {
        Place { kind: Kind::Dashboard, id: String::new(), file: String::new(), of: None }
    }

    pub fn agent(id: &str) -> Self {
        Place { kind: Kind::Agent, id: id.to_owned(), file: String::new(), of: None }
    }

    /// The helper `id` of a chat, with its transcript.
    pub fn helper(id: &str, file: &str, chat: &str, chat_file: &str) -> Self {
        let of = Some(Whose { id: chat.to_owned(), file: chat_file.to_owned() });
        Place { kind: Kind::Helper, id: id.to_owned(), file: file.to_owned(), of }
    }

    /// The chat that is open at this place: itself, or the one whose helper it is.
    pub fn open_chat(&self) -> Option<Place> {
        match self.kind {
            Kind::Chat => Some(self.clone()),
            Kind::Helper => self.of.as_ref().map(|chat| Place::chat(&chat.id, &chat.file)),
            _ => None,
        }
    }

    /// Something to go to: its chat, agent or helper is named.
    fn is_whole(&self) -> bool {
        match self.kind {
            Kind::Chat | Kind::Agent => !self.id.is_empty(),
            Kind::Helper => !self.id.is_empty() && self.of.as_ref().is_some_and(|chat| !chat.id.is_empty()),
            Kind::New | Kind::Dashboard => true,
        }
    }

    /// A new chat whose first message goes, under `name` until the chat has an id.
    pub fn starting(name: &str) -> Self {
        Place { id: name.to_owned(), ..Place::new_chat() }
    }

    /// It is a chat of the list in a moment, and nothing to go to before.
    fn is_starting(&self) -> bool {
        self.kind == Kind::New && !self.id.is_empty()
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Places {
    now: Place,
    /// The place before it is the last.
    back: Vec<Place>,
    /// The one gone back from last is the last.
    forward: Vec<Place>,
    /// The side panel beside it, by its name on the rail; empty while it is put away.
    pub panel: String,
    /// The boxes of new chats that were begun in other windows (`from_workspaces`): each New chat with an empty box takes
    /// the first of them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub begun: Vec<String>,
}

impl Default for Places {
    fn default() -> Self {
        Places::at(Place::new_chat())
    }
}

impl Places {
    fn at(now: Place) -> Self {
        Places { now, back: Vec::new(), forward: Vec::new(), panel: String::new(), begun: Vec::new() }
    }

    /// The kept places; a place of a kind this version does not know is left out.
    pub fn from_json(kept: &Value) -> Self {
        let place = |kept: &Value| serde_json::from_value::<Place>(kept.clone()).ok().filter(Place::is_whole);
        let all = |key: &str| kept[key].as_array().into_iter().flatten().filter_map(place).collect();
        let mut places = Places {
            now: place(&kept["now"]).unwrap_or_else(Place::new_chat),
            back: all("back"),
            forward: all("forward"),
            panel: kept["panel"].as_str().unwrap_or_default().to_owned(),
            begun: kept["begun"].as_array().into_iter().flatten().filter_map(|key| key.as_str().map(str::to_owned)).collect(),
        };
        // Its message is sent apart from the window by now: it is one of the places before.
        if places.now.is_starting() {
            places.go(Place::new_chat());
        }
        places
    }

    pub fn now(&self) -> &Place {
        &self.now
    }

    /// Goes to a place, as a link does in a browser: the one left is a step back, and there is nothing forward any more.
    pub fn go(&mut self, place: Place) {
        if place == self.now {
            if !place.file.is_empty() {
                self.now.file = place.file;
            }
            return;
        }
        self.back.push(std::mem::replace(&mut self.now, place));
        if self.back.len() > STEPS {
            self.back.remove(0);
        }
        self.forward.clear();
    }

    /// The place before this one; whether there was one.
    pub fn go_back(&mut self) -> bool {
        step(&mut self.now, &mut self.back, &mut self.forward)
    }

    /// The place gone back from; whether there was one.
    pub fn go_forward(&mut self) -> bool {
        step(&mut self.now, &mut self.forward, &mut self.back)
    }

    /// From a helper to its chat: the step back when that is where it was opened from, else on to it. Whether it was at one.
    pub fn leave_helper(&mut self) -> bool {
        let Some(chat) = self.now.open_chat().filter(|_| self.now.kind == Kind::Helper) else { return false };
        if self.back.last() == Some(&chat) {
            self.go_back()
        } else {
            self.go(chat);
            true
        }
    }

    /// The place `was` is `is` from now on: a new chat whose first message goes (`starting`), one that has its id, a chat
    /// whose file is known. Whether it was in any place.
    pub fn becomes(&mut self, was: &Place, is: &Place) -> bool {
        let mut any = false;
        for place in [&mut self.now].into_iter().chain(self.back.iter_mut().rev()).chain(&mut self.forward).filter(|place| *place == was) {
            place.clone_from(is);
            any = true;
            // Of new chats nothing was sent in only the one shown is this one.
            if *was == Place::new_chat() {
                break;
            }
        }
        // The helpers of it are the chat's under its new name.
        if let (Kind::Chat, Kind::Chat) = (was.kind, is.kind) {
            let places = [&mut self.now].into_iter().chain(&mut self.back).chain(&mut self.forward);
            for chat in places.filter_map(|place| place.of.as_mut()).filter(|chat| chat.id == was.id) {
                chat.id.clone_from(&is.id);
                chat.file.clone_from(&is.file);
                any = true;
            }
        }
        any
    }

    /// A chat or an agent was deleted: no step leads to it, or to one of the chat's helpers. A window that showed the chat
    /// shows a new one; one at the agent's page goes back to the place before.
    pub fn forget(&mut self, gone: &Place) {
        let goes = |place: &Place| place == gone || place.open_chat().as_ref() == Some(gone);
        self.back.retain(|place| !goes(place));
        self.forward.retain(|place| !goes(place));
        if goes(&self.now) {
            if gone.kind == Kind::Agent && self.go_back() {
                self.forward.retain(|place| !goes(place));
            } else {
                self.now = Place::new_chat();
            }
        }
        // What stood on both sides of it is one step, not two.
        self.back.dedup();
        self.forward.dedup();
        while self.back.last() == Some(&self.now) {
            self.back.pop();
        }
        while self.forward.last() == Some(&self.now) {
            self.forward.pop();
        }
    }

    /// The agents there are: no step leads to the page of another. Whether one did. The page shown says itself that its agent
    /// is gone.
    pub fn agents_are(&mut self, there: impl Fn(&str) -> bool) -> bool {
        let steps = self.back.iter().chain(&self.forward);
        let gone: Vec<Place> = steps.filter(|place| place.kind == Kind::Agent && **place != self.now && !there(&place.id)).cloned().collect();
        for place in &gone {
            self.forget(place);
        }
        !gone.is_empty()
    }

    /// What the window in front showed in a version with workspaces; the chats of the others are the way back, the last
    /// used the nearest. The new chats of all windows are named by their boxes (`begun`), the one in front first.
    pub fn from_workspaces(kept: &Value) -> Self {
        let mut tabs: Vec<&Value> = kept["tabs"].as_array().into_iter().flatten().collect();
        // The one in front last, before it the last used.
        tabs.sort_by_key(|tab| (tab["id"] == kept["active"], tab["usedAt"].as_u64()));
        let Some((front, others)) = tabs.split_last() else { return Places::default() };
        let mut places = Places::default();
        let mut begun = Vec::new();
        for tab in others {
            for (_, window) in windows(&tab["layout"]) {
                match window {
                    Window::Is(place) => places.back.push(place),
                    Window::Begun(key) => begun.push(key),
                    Window::File => {}
                }
            }
        }
        let mut shown = windows(&front["layout"]);
        let focused = shown.iter().position(|(id, _)| front["layout"]["focused"] == *id).unwrap_or(0);
        // Of a window with a file the chat beside it.
        let at = match shown.get(focused) {
            Some((_, Window::File)) => shown.iter().position(|(_, window)| matches!(window, Window::Is(_))).unwrap_or(focused),
            _ => focused,
        };
        if at < shown.len() {
            match shown.remove(at).1 {
                Window::Is(place) => places.now = place,
                Window::Begun(key) => begun.insert(0, key),
                Window::File => {}
            }
        }
        for (_, window) in shown {
            match window {
                Window::Is(place) => places.back.push(place),
                Window::Begun(key) => begun.push(key),
                Window::File => {}
            }
        }
        // One window showed each chat; the dashboard may have stood in one of them.
        let now = places.now.clone();
        places.back.retain(|place| *place != now);
        let over = places.back.len().saturating_sub(STEPS);
        places.back.drain(..over);
        places.panel = front["panel"].as_str().unwrap_or_default().to_owned();
        places.begun = begun;
        places
    }

    pub fn can_go_back(&self) -> bool {
        self.back.iter().any(|place| !place.is_starting())
    }

    pub fn can_go_forward(&self) -> bool {
        self.forward.iter().any(|place| !place.is_starting())
    }
}

/// To the last of `from`, the place left on `to`. A new chat that has no id yet is passed over: it stays a step, for when
/// it has one.
fn step(now: &mut Place, from: &mut Vec<Place>, to: &mut Vec<Place>) -> bool {
    let Some(at) = from.iter().rposition(|place| !place.is_starting()) else { return false };
    let passed = from.split_off(at + 1);
    let next = from.pop().unwrap_or_else(Place::new_chat);
    to.push(std::mem::replace(now, next));
    to.extend(passed.into_iter().rev());
    true
}

/// What stood in a window of a version with workspaces.
enum Window {
    Is(Place),
    /// A new chat without an id: the box its words are kept under.
    Begun(String),
    File,
}

/// The windows of a workspace, from the left and the top, each with its id.
fn windows(layout: &Value) -> Vec<(String, Window)> {
    fn walk(node: &Value, layout: &Value, out: &mut Vec<(String, Window)>) {
        for child in node["children"].as_array().into_iter().flatten() {
            walk(&child[0], layout, out);
        }
        let Some(id) = node["id"].as_str() else { return };
        let window = if layout["dashboard"] == id {
            Window::Is(Place::dashboard())
        } else if !layout["files"][id].is_null() {
            Window::File
        } else if let Some(chat) = node["chat"]["thread_id"].as_str() {
            Window::Is(Place::chat(chat, node["chat"]["session_file"].as_str().unwrap_or_default()))
        } else {
            Window::Begun(new_chat_key(id))
        };
        out.push((id.to_owned(), window));
    }
    let mut out = Vec::new();
    walk(&layout["root"], layout, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn chat(id: &str) -> Place {
        Place::chat(id, "")
    }
    fn through(ids: &[&str]) -> Places {
        let mut places = Places::default();
        for id in ids {
            places.go(chat(id));
        }
        places
    }
    fn way(places: &mut Places) -> Vec<String> {
        let mut way = vec![];
        while places.go_back() {
            way.push(format!("{:?} {}", places.now().kind, places.now().id).trim().to_owned());
        }
        way
    }

    #[test]
    fn back_and_forward_go_through_the_places_and_a_new_way_ends_the_forward_one() {
        let mut places = through(&["a", "b"]);
        places.go(Place::dashboard());
        assert!(places.go_back() && places.go_back());
        assert_eq!(places.now(), &chat("a"));
        assert!(places.go_forward());
        assert_eq!(places.now(), &chat("b"));
        assert!(places.can_go_forward());
        places.go(chat("c"));
        assert!(!places.can_go_forward() && !places.go_forward());
        assert_eq!(way(&mut places), ["Chat b", "Chat a", "New"]);
        assert!(!places.can_go_back());
    }

    #[test]
    fn the_place_it_is_at_is_no_step_and_learns_its_file() {
        let mut places = through(&["a"]);
        places.go(Place::chat("a", "/s/a.jsonl"));
        assert_eq!(places.now().file, "/s/a.jsonl");
        places.go(chat("a"));
        assert_eq!(places.now().file, "/s/a.jsonl");
        assert_eq!(way(&mut places), ["New"]);
    }

    #[test]
    fn fifty_steps_are_kept() {
        let ids: Vec<String> = (0..70).map(|at| at.to_string()).collect();
        let mut places = through(&ids.iter().map(String::as_str).collect::<Vec<_>>());
        let way = way(&mut places);
        assert_eq!((way.len(), way.last().unwrap().as_str()), (STEPS, "Chat 19"));
    }

    #[test]
    fn a_deleted_chat_is_passed_over_and_one_in_front_gives_way_to_a_new_chat() {
        let mut places = through(&["a", "gone", "a", "b", "gone"]);
        places.forget(&chat("gone"));
        assert_eq!(places.now(), &Place::new_chat());
        assert_eq!(way(&mut places), ["Chat b", "Chat a", "New"]);
        // What stood behind it is what is shown already: no step that changes nothing.
        let mut places = through(&["a", "gone", "a"]);
        places.forget(&chat("gone"));
        assert_eq!(way(&mut places), ["New"]);
    }

    #[test]
    fn a_deleted_agent_is_passed_over_and_its_page_gives_way_to_the_place_before() {
        let mut places = through(&["a"]);
        places.go(Place::agent("scout"));
        places.go(chat("b"));
        places.go(Place::agent("scout"));
        places.forget(&Place::agent("scout"));
        assert_eq!((places.now(), places.can_go_forward()), (&chat("b"), false));
        assert_eq!(way(&mut places), ["Chat a", "New"]);
        // A chat of the same id is another place.
        let mut places = through(&["scout", "b"]);
        places.forget(&Place::agent("scout"));
        assert_eq!(way(&mut places), ["Chat scout", "New"]);
        // Nothing before it.
        let mut places = Places::at(Place::agent("scout"));
        places.forget(&Place::agent("scout"));
        assert_eq!(places.now(), &Place::new_chat());
    }

    #[test]
    fn no_step_leads_to_an_agent_that_another_device_deleted() {
        let mut places = through(&["a"]);
        places.go(Place::agent("gone"));
        places.go(Place::agent("scout"));
        places.go(chat("b"));
        assert!(places.agents_are(|id| id == "scout"));
        assert!(!places.agents_are(|id| id == "scout"));
        assert_eq!(way(&mut places), ["Agent scout", "Chat a", "New"]);
        // The page shown stays, and says that it is gone.
        places.go(Place::agent("gone"));
        assert!(!places.agents_are(|_| false));
        assert_eq!(places.now(), &Place::agent("gone"));
    }

    #[test]
    fn a_new_chat_left_before_it_had_an_id_is_that_chat_once_it_has() {
        let mut places = through(&["a"]);
        places.go(Place::new_chat());
        assert!(places.becomes(&Place::new_chat(), &Place::starting("name")));
        places.go(chat("b"));
        // Nothing to go to yet: passed over, and still there.
        assert!(places.go_back());
        assert_eq!(places.now(), &chat("a"));
        assert!(places.becomes(&Place::starting("name"), &Place::chat("new", "/s/new.jsonl")));
        assert!(places.go_forward());
        assert_eq!((places.now().id.as_str(), places.now().file.as_str()), ("new", "/s/new.jsonl"));
        assert!(!places.becomes(&Place::starting("name"), &chat("new")));
    }

    #[test]
    fn of_the_new_chats_only_the_last_one_shown_becomes_a_chat() {
        let mut places = through(&["a"]);
        places.go(Place::new_chat());
        places.go(Place::dashboard());
        assert!(places.becomes(&Place::new_chat(), &chat("b")));
        assert_eq!(places.now(), &Place::dashboard());
        assert_eq!(way(&mut places), ["Chat b", "Chat a", "New"]);
    }

    #[test]
    fn a_helper_leads_back_to_its_chat_and_goes_with_it() {
        let helper = |id: &str, chat: &str| Place::helper(id, &format!("/s/{chat}/{id}.jsonl"), chat, "");
        let mut places = through(&["a"]);
        places.go(helper("Scan", "a"));
        assert_eq!(places.now().open_chat(), Some(chat("a")));
        // Two chats name their helpers alike.
        assert_ne!(helper("Scan", "a"), helper("Scan", "b"));
        assert!(places.leave_helper() && !places.leave_helper());
        assert_eq!((places.now(), places.can_go_forward()), (&chat("a"), true));
        // Opened from elsewhere: on to its chat, and back to it.
        places.go(chat("b"));
        places.go(helper("Scan", "a"));
        assert!(places.leave_helper());
        assert_eq!(places.now(), &chat("a"));
        assert!(places.go_back());
        assert_eq!(places.now(), &helper("Scan", "a"));
        // The chat has a new id: its helper is that chat's.
        assert!(places.becomes(&chat("a"), &Place::chat("c", "/s/c.jsonl")));
        assert_eq!(places.now().open_chat(), Some(chat("c")));
        assert_eq!(Places::from_json(&serde_json::to_value(&places).unwrap()), places);
        places.forget(&chat("c"));
        assert_eq!((places.now(), places.can_go_forward()), (&Place::new_chat(), false));
        assert_eq!(way(&mut places), ["Chat b", "New"]);
    }

    #[test]
    fn it_is_there_again_after_a_start() {
        let mut places = through(&["a", "b"]);
        places.go(Place::chat("c", "/s/c.jsonl"));
        places.go_back();
        places.panel = "workbench".into();
        places.begun = vec!["new-chat:pane-2".into()];
        let kept = serde_json::to_value(&places).unwrap();
        assert_eq!(Places::from_json(&kept), places);
        // One a later version knows, and one that was on its way as the app ended.
        let kept = json!({ "now": { "kind": "new", "id": "name" }, "back": [{ "kind": "map", "id": "x" }, { "kind": "agent" }, { "kind": "helper", "id": "Scan" }, { "kind": "agent", "id": "scout" }, { "kind": "chat", "id": "a" }] });
        let mut places = Places::from_json(&kept);
        assert_eq!(places.now(), &Place::new_chat());
        assert!(places.becomes(&Place::starting("name"), &chat("n")));
        assert_eq!(way(&mut places), ["Chat n", "Chat a", "Agent scout"]);
        assert_eq!(Places::from_json(&Value::Null), Places::default());
    }

    fn leaf(id: &str, thread: Option<&str>) -> Value {
        json!({ "type": "leaf", "id": id, "chat": thread.map(|id| json!({ "thread_id": id, "session_file": format!("/s/{id}.jsonl") })) })
    }
    fn tab(id: &str, used: u64, root: Value, focused: &str) -> Value {
        json!({ "id": id, "title": null, "layout": { "root": root, "focused": focused }, "usedAt": used })
    }

    #[test]
    fn the_window_in_front_of_a_version_with_workspaces_is_the_place() {
        let split = json!({ "type": "split", "axis": "Row", "children": [[leaf("pane-1", Some("left")), 0.5], [leaf("pane-2", Some("right")), 0.5]] });
        let mut front = tab("workspace-2", 5, split, "pane-2");
        front["panel"] = json!("files");
        let kept = json!({ "active": "workspace-2", "tabs": [
            tab("workspace-1", 9, leaf("pane-4", Some("late")), "pane-4"),
            front,
            tab("workspace-3", 7, leaf("pane-5", Some("early")), "pane-5"),
            tab("workspace-4", 8, leaf("pane-6", None), "pane-6"),
        ] });
        let mut places = Places::from_workspaces(&kept);
        assert_eq!((places.now().id.as_str(), places.now().file.as_str(), places.panel.as_str()), ("right", "/s/right.jsonl", "files"));
        assert_eq!(places.begun, ["new-chat:pane-6"]);
        assert_eq!(way(&mut places), ["Chat left", "Chat late", "Chat early"]);
    }

    #[test]
    fn a_new_chat_the_dashboard_or_a_file_in_front() {
        let of = |tab: Value| Places::from_workspaces(&json!({ "active": tab["id"], "tabs": [tab] }));
        let two = json!({ "type": "split", "axis": "Row", "children": [[leaf("pane-1", None), 0.5], [leaf("pane-2", None), 0.5]] });
        let places = of(tab("w", 1, two, "pane-2"));
        assert_eq!((places.now().kind, places.begun.as_slice()), (Kind::New, ["new-chat:pane-2".to_owned(), "new-chat:pane-1".to_owned()].as_slice()));
        let mut dashboard = tab("w", 1, leaf("pane-1", None), "pane-1");
        dashboard["layout"]["dashboard"] = json!("pane-1");
        assert_eq!(of(dashboard).now(), &Place::dashboard());
        let beside = json!({ "type": "split", "axis": "Row", "children": [[leaf("pane-1", Some("a")), 0.5], [leaf("pane-2", None), 0.5]] });
        let mut file = tab("w", 1, beside, "pane-2");
        file["layout"]["files"] = json!({ "pane-2": { "folder": "/f", "path": "a.md" } });
        let places = of(file);
        assert_eq!((places.now(), places.begun.len()), (&chat("a"), 0));
        assert_eq!(Places::from_workspaces(&Value::Null), Places::default());
    }

    #[test]
    fn each_server_has_its_own_file() {
        assert_eq!(file("https://desk.example:8443"), "places-desk.example_8443.json");
        assert_eq!(workspaces_file("https://desk.example:8443"), "panes-desk.example_8443.json");
        assert_eq!(file(""), "places.json");
    }
}
