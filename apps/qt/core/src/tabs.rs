use crate::panes::Layout;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
pub const MAX_CLOSED: usize = 10;
/// Which browser-style storage lifetime the web selects for workspace tabs.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LayoutStorage {
    Persistent,
    Window,
}
/// Non-main desktop windows keep tabs only for that window; browser and main-window tabs persist.
pub fn layout_storage(in_desktop_window: bool, search: &str) -> LayoutStorage {
    let label = url::form_urlencoded::parse(search.trim_start_matches('?').as_bytes())
        .find(|(key, _)| key == "window")
        .map(|(_, value)| value.into_owned());
    let another = label
        .as_deref()
        .is_some_and(|label| !label.is_empty() && label != "main");
    if in_desktop_window && another {
        LayoutStorage::Window
    } else {
        LayoutStorage::Persistent
    }
}
static NEXT_TAB: AtomicU64 = AtomicU64::new(1);
fn id() -> String {
    format!("workspace-{}", NEXT_TAB.fetch_add(1, Ordering::Relaxed))
}
fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTab {
    pub id: String,
    pub title: Option<String>,
    #[serde(default)]
    pub first_title: Option<String>,
    #[serde(default)]
    pub first_pane: Option<String>,
    pub layout: Option<Layout>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub preview: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub pinned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub used_at: Option<u64>,
    /// The side panel shown beside its windows, by its name on the rail; none while it is put away. The web's is a
    /// window of its workspace, so each workspace has its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub panel: Option<String>,
}
impl WorkspaceTab {
    pub fn blank() -> Self {
        Self {
            id: id(),
            title: None,
            first_title: None,
            first_pane: None,
            layout: None,
            preview: false,
            pinned: false,
            used_at: None,
            panel: None,
        }
    }
    pub fn is_blank(&self) -> bool {
        self.title.is_none() && self.layout.as_ref().is_none_or(Layout::is_blank)
    }
}
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct ClosedTab {
    pub tab: WorkspaceTab,
    pub index: usize,
}
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct WorkspaceTabs {
    pub tabs: Vec<WorkspaceTab>,
    pub active: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub closed: Vec<ClosedTab>,
    /// The workspace each one was opened in front of: closing it goes back there, until you go to another one yourself
    /// (the web's `owners`; not kept over a restart).
    #[serde(skip)]
    pub owners: std::collections::BTreeMap<String, String>,
    /// The workspace chats were last opened behind, and the last one opened so: the next lines up after it, as a
    /// browser's tabs opened from one page (the web's `behindChain`).
    #[serde(skip)]
    pub behind: Option<(String, String)>,
}
impl Default for WorkspaceTabs {
    fn default() -> Self {
        Self::initial()
    }
}
impl WorkspaceTabs {
    pub fn initial() -> Self {
        let tab = WorkspaceTab::blank();
        Self {
            tabs: vec![tab.clone()],
            active: tab.id,
            closed: vec![],
            owners: Default::default(),
            behind: None,
        }
    }
    pub fn load(raw: &str) -> Self {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(raw) else {
            return Self::initial();
        };
        let Some(items) = value.get("tabs").and_then(serde_json::Value::as_array) else {
            return Self::initial();
        };
        let tabs = items
            .iter()
            .filter_map(|item| serde_json::from_value::<WorkspaceTab>(item.clone()).ok())
            .collect::<Vec<_>>();
        if tabs.is_empty() {
            return Self::initial();
        }
        let active = value
            .get("active")
            .and_then(serde_json::Value::as_str)
            .filter(|active| tabs.iter().any(|tab| tab.id == *active))
            .unwrap_or(&tabs[0].id)
            .to_owned();
        let mut closed = value
            .get("closed")
            .and_then(serde_json::Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|entry| {
                let index = entry.get("index")?.as_u64()? as usize;
                let tab = serde_json::from_value::<WorkspaceTab>(entry.get("tab")?.clone()).ok()?;
                (!tabs.iter().any(|open| open.id == tab.id)).then_some(ClosedTab { tab, index })
            })
            .collect::<Vec<_>>();
        if closed.len() > MAX_CLOSED {
            closed.drain(..closed.len() - MAX_CLOSED);
        }
        // New workspaces after a restore take ids past the kept ones, a closed one's too: it may be opened again.
        for tab in tabs.iter().chain(closed.iter().map(|closed| &closed.tab)) {
            if let Some(n) = tab.id.strip_prefix("workspace-").and_then(|n| n.parse::<u64>().ok()) {
                NEXT_TAB.fetch_max(n + 1, Ordering::Relaxed);
            }
        }
        Self {
            tabs,
            active,
            closed,
            owners: Default::default(),
            behind: None,
        }
    }
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).expect("tabs serialization is infallible")
    }
    pub fn insert(&self, tab: WorkspaceTab, after: &str, activate: bool) -> Self {
        let mut s = self.clone();
        let at = s
            .tabs
            .iter()
            .position(|t| t.id == after)
            .or_else(|| s.tabs.iter().position(|t| t.id == s.active))
            .unwrap_or(0);
        s.tabs.insert(at + 1, tab.clone());
        if activate {
            s.owners.insert(tab.id.clone(), self.active.clone());
            s.active = tab.id;
        }
        s
    }
    /// Closes a window the person asked to close (its ×, Ctrl+Shift+W; the web's `closeWindowAsked`). A workspace's only
    /// window takes its workspace with it, as a browser tab goes with its page, and Reopen brings it back with that
    /// window; the only workspace stays, blank. A window with nothing in it (`blank`) that is its workspace's only one
    /// stays too.
    pub fn close_window(&self, pane: &str, blank: bool) -> Self {
        let Some((id, layout)) = self.tabs.iter().find_map(|tab| {
            let layout = tab.layout.as_ref()?;
            layout.panes().iter().any(|each| each == pane).then_some((&tab.id, layout))
        }) else {
            return self.clone();
        };
        if layout.panes().len() > 1 {
            return self.save_layout(id, layout.close(pane));
        }
        if blank && layout.is_blank() {
            return self.clone();
        }
        if self.tabs.len() > 1 { self.close(id, None) } else { self.save_layout(id, layout.close(pane)) }
    }
    pub fn close(&self, key: &str, owner: Option<&str>) -> Self {
        let Some(index) = self.tabs.iter().position(|tab| tab.id == key) else {
            return self.clone();
        };
        let mut s = self.clone();
        let opened_from = s.owners.remove(key);
        let owner = owner.or(opened_from.as_deref());
        let tab = s.tabs.remove(index);
        if !tab.is_blank() {
            s.closed.push(ClosedTab { tab, index });
            if s.closed.len() > MAX_CLOSED {
                s.closed.remove(0);
            }
        }
        if s.tabs.is_empty() {
            let blank = WorkspaceTab::blank();
            s.tabs.push(blank.clone());
            s.active = blank.id;
        } else if self.active == key {
            s.active = owner
                .filter(|owner| s.tabs.iter().any(|tab| tab.id == *owner))
                .map(str::to_owned)
                .unwrap_or_else(|| s.tabs[index.min(s.tabs.len() - 1)].id.clone());
        }
        s
    }
    pub fn reopen(&self) -> Self {
        let Some(entry) = self.closed.last().cloned() else {
            return self.clone();
        };
        let mut s = self.clone();
        s.closed.pop();
        let mut tab = entry.tab;
        tab.preview = false;
        if s.tabs.len() == 1 && s.tabs[0].is_blank() {
            s.tabs[0] = tab.clone()
        } else {
            s.tabs.insert(entry.index.min(s.tabs.len()), tab.clone())
        }
        s.active = tab.id;
        s
    }
    pub fn go(&self, index: Option<usize>) -> Self {
        let tab = match index {
            Some(i) => self.tabs.get(i),
            None => self.tabs.last(),
        };
        let Some(tab) = tab else { return self.clone() };
        let mut s = self.clone();
        s.owners.clear();
        s.active = tab.id.clone();
        s
    }
    pub fn step(&self, step: i8) -> Self {
        if self.tabs.is_empty() {
            return self.clone();
        }
        let index = self
            .tabs
            .iter()
            .position(|tab| tab.id == self.active)
            .unwrap_or(0) as isize;
        let mut s = self.clone();
        s.owners.clear();
        s.active = self.tabs[(index + step as isize).rem_euclid(self.tabs.len() as isize) as usize]
            .id
            .clone();
        s
    }
    pub fn move_active(&self, step: isize) -> Self {
        let Some(from) = self.tabs.iter().position(|tab| tab.id == self.active) else {
            return self.clone();
        };
        let to = from as isize + step;
        if to < 0 || to >= self.tabs.len() as isize {
            return self.clone();
        }
        let mut s = self.clone();
        let tab = s.tabs.remove(from);
        s.tabs.insert(to as usize, tab);
        s
    }
    pub fn move_to(&self, key: &str, to: usize) -> Self {
        let Some(from) = self.tabs.iter().position(|tab| tab.id == key) else {
            return self.clone();
        };
        if to >= self.tabs.len() || to == from {
            return self.clone();
        }
        let mut s = self.clone();
        let tab = s.tabs.remove(from);
        s.tabs.insert(to, tab);
        s
    }
    pub fn activate(&self, key: &str) -> Self {
        if !self.tabs.iter().any(|tab| tab.id == key) {
            return self.clone();
        }
        let mut s = self.clone();
        s.owners.clear();
        s.active = key.into();
        s
    }
    pub fn name_after_chat(&self, key: &str, title: &str, pane: &str) -> Self {
        let Some(tab) = self.tabs.iter().find(|tab| tab.id == key) else {
            return self.clone();
        };
        let mine = tab.first_pane.as_deref().is_none_or(|first| first == pane);
        if tab.first_title.is_some()
            && (!mine
                || (tab.first_title.as_deref() == Some(title)
                    && tab.first_pane.as_deref() == Some(pane)))
        {
            return self.clone();
        }
        let mut s = self.clone();
        if let Some(tab) = s.tabs.iter_mut().find(|tab| tab.id == key) {
            tab.first_title = Some(title.into());
            tab.first_pane = Some(pane.into())
        }
        s
    }
    pub fn rename(&self, key: &str, title: &str) -> Self {
        let mut s = self.clone();
        if let Some(tab) = s.tabs.iter_mut().find(|tab| tab.id == key) {
            let name = title.trim();
            tab.title = if name.is_empty() {
                None
            } else {
                Some(name.into())
            };
            if !name.is_empty() {
                tab.preview = false
            }
        }
        s
    }
    pub fn save_layout(&self, key: &str, layout: Layout) -> Self {
        let multiple = layout.panes().len() > 1;
        let mut s = self.clone();
        if let Some(tab) = s.tabs.iter_mut().find(|tab| tab.id == key) {
            tab.layout = Some(layout);
            if multiple {
                tab.preview = false
            }
        }
        s
    }
    pub fn keep(&self, key: &str) -> Self {
        let mut s = self.clone();
        if let Some(tab) = s.tabs.iter_mut().find(|tab| tab.id == key) {
            tab.preview = false
        }
        s
    }
    /// The side panel of workspace `key` is `panel` now. One opened keeps a preview workspace, as a second window does.
    pub fn show_panel(&self, key: &str, panel: Option<&str>) -> Self {
        let mut s = if panel.is_some() { self.keep(key) } else { self.clone() };
        if let Some(tab) = s.tabs.iter_mut().find(|tab| tab.id == key) {
            tab.panel = panel.map(str::to_owned)
        }
        s
    }
    pub fn pin(&self, key: &str, pinned: bool) -> Self {
        let mut s = self.keep(key);
        if let Some(tab) = s.tabs.iter_mut().find(|tab| tab.id == key) {
            tab.pinned = pinned
        }
        s
    }
    pub fn preview(&self) -> Option<&WorkspaceTab> {
        self.tabs.iter().find(|tab| tab.preview)
    }
    pub fn touch(&self, ids: &[String], now: u64) -> Self {
        let changed = self
            .tabs
            .iter()
            .any(|tab| ids.contains(&tab.id) || tab.used_at.is_none());
        if !changed {
            return self.clone();
        }
        let mut s = self.clone();
        for tab in &mut s.tabs {
            if ids.contains(&tab.id) || tab.used_at.is_none() {
                tab.used_at = Some(now)
            }
        }
        s
    }
    pub fn idle(&self, now: u64, limit: u64, busy: impl Fn(&str) -> bool) -> Vec<String> {
        self.tabs
            .iter()
            .filter(|tab| {
                tab.id != self.active
                    && !tab.pinned
                    && tab
                        .used_at
                        .is_some_and(|used| now.saturating_sub(used) > limit)
                    && !busy(&tab.id)
            })
            .map(|tab| tab.id.clone())
            .collect()
    }
    /// The active workspace's first window shows the dashboard, which takes the place of the window's own chat.
    pub fn dashboard_in_front(&self) -> bool {
        self.tabs
            .iter()
            .find(|tab| tab.id == self.active)
            .and_then(|tab| tab.layout.as_ref())
            .is_some_and(|layout| layout.dashboard.is_some() && layout.dashboard.as_ref() == layout.panes().first())
    }
    /// The workspace and the window that show a chat: never the dashboard's pane nor a file's, whatever chat they were
    /// left holding.
    pub fn shown_at(&self, thread_id: &str) -> Option<(String, String)> {
        self.tabs.iter().find_map(|tab| {
            let layout = tab.layout.as_ref()?;
            let pane = layout.panes().into_iter().find(|pane| {
                layout.dashboard.as_ref() != Some(pane)
                    && !layout.files.contains_key(pane)
                    && layout.chat_of(pane).is_some_and(|each| each.thread_id == thread_id)
            })?;
            Some((tab.id.clone(), pane))
        })
    }
    /// A chat opened where the dashboard would hide it, or one a window shows already (the web's `openChat`): the
    /// window that shows it comes to the front with its workspace; otherwise it gets a workspace of its own, right
    /// after the active one.
    pub fn show_chat(&self, chat: crate::panes::PaneChat) -> Self {
        let shown = self.shown_at(&chat.thread_id).and_then(|(id, pane)| {
            let layout = self.tabs.iter().find(|tab| tab.id == id)?.layout.as_ref()?.focus(&pane);
            Some((id, layout))
        });
        if let Some((id, layout)) = shown {
            return self.activate(&id).save_layout(&id, layout);
        }
        self.insert(Self::tab_of(chat), &self.active, true)
    }

    /// The window `pane`, in whichever workspace, shows `chat` from now on, unless it has one.
    pub fn give_chat(&self, pane: &str, chat: crate::panes::PaneChat) -> Self {
        let found = self.tabs.iter().find_map(|tab| {
            let layout = tab.layout.as_ref()?;
            layout.panes().iter().any(|each| each == pane).then_some((&tab.id, layout))
        });
        match found {
            Some((id, layout)) if layout.chat_of(pane).is_none() => self.save_layout(id, layout.set_chat(pane, Some(chat))),
            _ => self.clone(),
        }
    }

    /// A workspace whose one window shows `chat`.
    fn tab_of(chat: crate::panes::PaneChat) -> WorkspaceTab {
        let mut tab = WorkspaceTab::blank();
        let layout = Layout::blank();
        let pane = layout.focused.clone();
        tab.layout = Some(layout.set_chat(&pane, Some(chat)));
        tab
    }

    /// A chat of the list opened in front (the web's `openInWorkspace`): in a workspace of its own, right after the active
    /// one, as a preview (VS Code's preview tab). It takes the place of the preview open, which goes (kept for Reopen),
    /// until it is kept (`keep`).
    pub fn open_preview(&self, chat: crate::panes::PaneChat) -> Self {
        let mut tab = Self::tab_of(chat);
        tab.preview = true;
        let id = tab.id.clone();
        let old = self.preview().map(|old| old.id.clone());
        let mut s = self.insert(tab, &self.active, true);
        s.behind = None;
        let Some(old) = old else { return s };
        // Closing the new one goes back where the old one would.
        if self.active == old {
            match self.owners.get(&old) {
                Some(back) => s.owners.insert(id, back.clone()),
                None => s.owners.remove(&id),
            };
        }
        s.close(&old, None)
    }

    /// A chat opened behind the active workspace (Ctrl+click, the middle button): it stays in front.
    pub fn open_behind(&self, chat: crate::panes::PaneChat) -> Self {
        let tab = Self::tab_of(chat);
        let after = match &self.behind {
            Some((from, last)) if *from == self.active => last.clone(),
            _ => self.active.clone(),
        };
        let mut s = self.insert(tab.clone(), &after, false);
        s.behind = Some((self.active.clone(), tab.id));
        s
    }
}
#[cfg(test)]
mod tests {
    #[test]
    fn a_new_workspace_after_a_restore_takes_a_fresh_id() {
        let kept = r#"{"tabs":[{"id":"workspace-40","title":null,"layout":null}],"active":"workspace-40"}"#;
        let tabs = WorkspaceTabs::load(kept);
        let added = tabs.insert(WorkspaceTab::blank(), "workspace-40", true);
        assert_eq!(added.tabs.len(), 2);
        assert_ne!(added.tabs[1].id, "workspace-40");
        assert_eq!(added.active, added.tabs[1].id);
        // Nor does it take the id of one closed before the restart, which may be opened again.
        let kept = r#"{"tabs":[{"id":"workspace-40","title":null,"layout":null}],"active":"workspace-40",
            "closed":[{"index":1,"tab":{"id":"workspace-9000","title":null,"layout":null}}]}"#;
        let added = WorkspaceTabs::load(kept).insert(WorkspaceTab::blank(), "workspace-40", true);
        assert_ne!(added.tabs[1].id, "workspace-9000");
        let number = added.tabs[1].id.trim_start_matches("workspace-").parse::<u64>().unwrap();
        assert!(number > 9000, "{number}");
    }

    use super::*;
    fn three() -> WorkspaceTabs {
        WorkspaceTabs {
            tabs: ["a", "b", "c"]
                .into_iter()
                .map(|id| WorkspaceTab {
                    id: id.into(),
                    ..WorkspaceTab::blank()
                })
                .collect(),
            active: "b".into(),
            closed: vec![],
            owners: Default::default(),
            behind: None,
        }
    }
    #[test]
    fn each_workspace_has_its_own_side_panel_kept_with_it() {
        let mut tabs = three();
        tabs.tabs[1].preview = true;
        let shown = tabs.show_panel("b", Some("workbench"));
        assert_eq!(shown.tabs.iter().map(|tab| tab.panel.as_deref()).collect::<Vec<_>>(), [None, Some("workbench"), None]);
        assert!(!shown.tabs[1].preview, "what was opened in it is kept: the next chat gets a workspace of its own");
        assert_eq!(WorkspaceTabs::load(&shown.to_json()).tabs[1].panel.as_deref(), Some("workbench"));
        assert_eq!(shown.show_panel("b", None).tabs[1].panel, None);
        assert!(tabs.show_panel("b", None).tabs[1].preview);
    }

    fn held(id: &str) -> WorkspaceTab {
        let mut tab = WorkspaceTab::blank();
        tab.id = id.into();
        let layout = Layout::blank();
        let pane = layout.focused.clone();
        tab.layout = Some(layout.set_chat(
            &pane,
            Some(crate::panes::PaneChat {
                thread_id: id.into(),
                session_file: None,
            }),
        ));
        tab
    }
    fn ids(s: &WorkspaceTabs) -> Vec<String> {
        s.tabs.iter().map(|tab| tab.id.clone()).collect()
    }
    #[test]
    fn a_new_tab_goes_right_after_the_active_one_and_becomes_active() {
        let tab = WorkspaceTab::blank();
        let s = three().insert(tab.clone(), "b", true);
        assert_eq!(
            ids(&s),
            vec![
                "a".to_string(),
                "b".to_string(),
                tab.id.clone(),
                "c".to_string()
            ]
        );
        assert_eq!(s.active, tab.id)
    }
    #[test]
    fn closing_the_active_tab_activates_its_right_neighbour_or_its_left_one_at_the_end() {
        assert_eq!(three().close("b", None).active, "c");
        assert_eq!(three().activate("c").close("c", None).active, "b");
    }
    #[test]
    fn closing_a_tab_goes_back_to_the_one_it_was_opened_from() {
        assert_eq!(three().close("b", Some("a")).active, "a");
        assert_eq!(three().close("b", Some("gone")).active, "c");
    }
    #[test]
    fn a_workspace_opened_in_front_goes_back_to_the_one_it_was_opened_from_until_you_go_elsewhere() {
        let opened = three().insert(held("new"), "b", true);
        assert_eq!(ids(&opened), vec!["a", "b", "new", "c"]);
        assert_eq!(opened.close("new", None).active, "b");
        assert_eq!(opened.activate("a").activate("new").close("new", None).active, "c");
        assert_eq!(opened.step(1).step(-1).close("new", None).active, "c");
    }
    #[test]
    fn a_workspaces_only_window_closes_its_workspace_too_and_the_only_workspace_stays_blank() {
        let mut two = three();
        two.tabs = vec![held("a"), held("b")];
        two.active = "b".into();
        let pane = |s: &WorkspaceTabs, id: &str| {
            s.tabs.iter().find(|tab| tab.id == id).unwrap().layout.as_ref().unwrap().focused.clone()
        };
        let one = two.close_window(&pane(&two, "b"), false);
        assert_eq!((ids(&one), one.active.as_str()), (vec!["a".to_owned()], "a"));
        assert_eq!(ids(&one.reopen()), vec!["a", "b"], "Reopen brings it back with its chat");
        let blank = one.close_window(&pane(&one, "a"), false);
        assert_eq!(ids(&blank), vec!["a"]);
        assert!(blank.tabs[0].layout.as_ref().unwrap().is_blank());
        // A window among several goes alone.
        let layout = two.tabs[1].layout.as_ref().unwrap();
        let (split, added) = layout.split(&layout.focused, crate::panes::Direction::Right);
        let split = two.save_layout("b", split).close_window(&added, true);
        assert_eq!(ids(&split), vec!["a", "b"]);
        assert_eq!(split.tabs[1].layout.as_ref().unwrap().panes().len(), 1);
    }
    #[test]
    fn a_blank_window_alone_in_its_workspace_stays_and_one_with_a_new_chat_goes() {
        let layout = Layout::blank();
        let pane = layout.focused.clone();
        let opened = three().insert(WorkspaceTab::blank(), "b", true);
        let key = opened.active.clone();
        let opened = opened.save_layout(&key, layout);
        assert_eq!(opened.close_window(&pane, true), opened);
        assert_eq!(opened.close_window(&pane, false).active, "b");
    }
    #[test]
    fn closing_the_last_tab_leaves_one_empty_tab() {
        let s = WorkspaceTabs::initial();
        let n = s.close(&s.active, None);
        assert_eq!(n.tabs.len(), 1);
        assert!(n.tabs[0].is_blank());
    }
    #[test]
    fn a_chat_opened_under_the_dashboard_goes_to_its_window_or_a_workspace_of_its_own() {
        let mut s = three();
        // The dashboard's pane left holding a chat (the window's chat was kept in it) does not count as showing it.
        let dashboard = Layout::dashboard();
        let pane = dashboard.focused.clone();
        s.tabs[1].layout = Some(dashboard.set_chat(&pane, Some(crate::panes::PaneChat { thread_id: "c".into(), session_file: None })));
        s.tabs[2] = held("c");
        assert!(s.dashboard_in_front());
        assert!(!s.activate("c").dashboard_in_front());
        let chat = |id: &str| crate::panes::PaneChat { thread_id: id.into(), session_file: None };
        // Shown in workspace c already: c comes to the front, nothing is added.
        let to_shown = s.show_chat(chat("c"));
        assert_eq!(to_shown.active, "c");
        assert_eq!(to_shown.tabs.len(), 3);
        // Shown nowhere: a workspace of its own right after the dashboard's, showing it, and the dashboard's stays.
        let to_new = s.show_chat(chat("x"));
        assert_eq!(to_new.tabs.len(), 4);
        assert_eq!(to_new.active, to_new.tabs[2].id);
        let layout = to_new.tabs[2].layout.as_ref().unwrap();
        assert_eq!(layout.chat_of(&layout.focused).unwrap().thread_id, "x");
        assert!(!to_new.dashboard_in_front());
        assert!(to_new.tabs[1].layout.as_ref().unwrap().dashboard.is_some());
    }
    #[test]
    fn next_and_previous_wrap_around_moving_stops_at_the_ends() {
        assert_eq!(three().activate("c").step(1).active, "a");
        assert_eq!(three().activate("a").step(-1).active, "c");
        assert_eq!(ids(&three().move_active(1)), vec!["a", "c", "b"]);
    }
    #[test]
    fn a_blank_name_goes_back_to_the_chat_title() {
        assert_eq!(
            three().rename("b", " Parser ").tabs[1].title.as_deref(),
            Some("Parser")
        );
        assert_eq!(three().rename("b", " ").tabs[1].title, None)
    }
    #[test]
    fn kept_tabs_come_back_anything_unreadable_starts_empty() {
        let s = three();
        assert_eq!(WorkspaceTabs::load(&s.to_json()), s);
        assert_eq!(WorkspaceTabs::load("garbage").tabs.len(), 1);
        assert_eq!(
            WorkspaceTabs::load(
                r#"{"tabs":[{"id":"x","title":"X","layout":null}],"active":"gone"}"#
            )
            .active,
            "x"
        );
    }
    #[test]
    fn a_workspace_dragged_right_or_left_lands_at_its_drop_index() {
        assert_eq!(ids(&three().move_to("a", 2)), vec!["b", "c", "a"]);
        assert_eq!(ids(&three().move_to("c", 0)), vec!["c", "a", "b"]);
    }
    #[test]
    fn a_workspace_takes_its_first_chat_title_and_follows_only_that_chat() {
        let s = three().name_after_chat("a", "First", "p");
        assert_eq!(s.name_after_chat("a", "Other", "q"), s);
        assert_eq!(
            s.name_after_chat("a", "Later", "p").tabs[0]
                .first_title
                .as_deref(),
            Some("Later")
        );
    }
    #[test]
    fn workspaces_kept_before_first_chat_title_come_back_as_they_were() {
        assert_eq!(WorkspaceTabs::load(&three().to_json()), three())
    }
    #[test]
    fn a_closed_workspace_comes_back_at_its_place_and_last_closed_first() {
        let s = WorkspaceTabs {
            tabs: vec![held("a"), held("b"), held("c")],
            active: "b".into(),
            closed: vec![],
            owners: Default::default(),
            behind: None,
        }
        .close("b", None)
        .close("a", None);
        assert_eq!(ids(&s.reopen()), vec!["a", "c"]);
        assert_eq!(ids(&s.reopen().reopen()), vec!["a", "b", "c"]);
    }
    #[test]
    fn blank_workspace_is_not_kept_and_only_last_ten_are() {
        let mut tabs = (0..12).map(|n| held(&format!("t{n}"))).collect::<Vec<_>>();
        tabs.push(WorkspaceTab::blank());
        let mut s = WorkspaceTabs {
            tabs,
            active: "workspace-1".into(),
            closed: vec![],
            owners: Default::default(),
            behind: None,
        };
        for n in 0..12 {
            s = s.close(&format!("t{n}"), None);
        }
        assert_eq!(s.closed.len(), MAX_CLOSED);
    }
    #[test]
    fn renamed_or_split_workspace_is_kept_when_closed() {
        let mut s = three();
        s.tabs[0].title = Some("Plans".into());
        assert_eq!(s.close("a", None).closed.len(), 1);
    }
    #[test]
    fn last_workspace_reopens_in_place_of_blank() {
        let s = WorkspaceTabs {
            tabs: vec![held("held")],
            active: "held".into(),
            closed: vec![],
            owners: Default::default(),
            behind: None,
        }
        .close("held", None);
        assert_eq!(s.reopen().tabs[0].id, "held");
    }
    #[test]
    fn closed_workspaces_are_kept_with_tabs() {
        let s = WorkspaceTabs {
            tabs: vec![held("a"), held("b")],
            active: "a".into(),
            closed: vec![],
            owners: Default::default(),
            behind: None,
        }
        .close("b", None);
        assert_eq!(WorkspaceTabs::load(&s.to_json()), s)
    }
    #[test]
    fn workspace_opened_behind_goes_after_given_tab() {
        let mut tab = WorkspaceTab::blank();
        tab.id = "x".into();
        assert_eq!(
            ids(&three().insert(tab, "b", false)),
            vec!["a", "b", "x", "c"]
        );
    }
    #[test]
    fn ctrl_number_goes_to_tab_and_past_end_does_nothing() {
        assert_eq!(three().go(Some(0)).active, "a");
        assert_eq!(three().go(None).active, "c");
        assert_eq!(three().go(Some(5)), three());
    }
    #[test]
    fn preview_is_kept_by_name_second_pane_or_pin_and_empty_name_keeps_it_preview() {
        let mut s = three();
        s.tabs[1].preview = true;
        assert_eq!(s.preview().unwrap().id, "b");
        assert!(s.rename("b", "Plans").preview().is_none());
        assert_eq!(s.rename("b", " ").preview().unwrap().id, "b");
        let one = Layout::blank();
        assert_eq!(s.save_layout("b", one.clone()).preview().unwrap().id, "b");
        let (split, _) = one.split(&one.focused, crate::panes::Direction::Right);
        assert!(s.save_layout("b", split).preview().is_none());
        assert!(s.pin("b", true).preview().is_none());
        assert!(!s.pin("b", false).tabs[1].pinned);
    }
    #[test]
    fn a_chat_opened_in_front_takes_the_place_of_the_preview_and_closing_it_goes_back() {
        let chat = |id: &str| crate::panes::PaneChat { thread_id: id.into(), session_file: None };
        let shown = |s: &WorkspaceTabs| -> Vec<Option<String>> {
            s.tabs.iter().map(|tab| tab.layout.as_ref().and_then(|layout| layout.chat_of(&layout.focused)).map(|chat| chat.thread_id)).collect()
        };
        let first = WorkspaceTabs::initial();
        let home = first.active.clone();
        let one = first.open_preview(chat("one"));
        assert_eq!(shown(&one), [None, Some("one".into())]);
        assert!(one.preview().is_some_and(|tab| tab.id == one.active));
        let two = one.open_preview(chat("two"));
        assert_eq!(shown(&two), [None, Some("two".into())], "the next one takes its place");
        assert_eq!(two.closed.len(), 1, "and the old one can be opened again");
        assert_eq!(two.close(&two.active, None).active, home);
        // Kept, it stays, and the next one opens beside it.
        let kept = two.keep(&two.active).open_preview(chat("three"));
        assert_eq!(shown(&kept), [None, Some("two".into()), Some("three".into())]);
    }

    #[test]
    fn a_window_left_on_a_new_chat_gets_it_once_it_has_an_id() {
        let chat = |id: &str| crate::panes::PaneChat { thread_id: id.into(), session_file: None };
        let first = WorkspaceTabs::initial();
        let first = first.save_layout(&first.active, Layout::blank());
        let left = first.tabs[0].layout.as_ref().unwrap().focused.clone();
        let two = first.open_preview(chat("two"));
        let given = two.give_chat(&left, chat("one"));
        assert_eq!(given.shown_at("one").map(|(id, _)| id), Some(first.active.clone()));
        assert_eq!(given.active, two.active);
        assert_eq!(given.give_chat(&left, chat("three")), given, "it has one");
        assert_eq!(two.give_chat("gone", chat("one")), two);
    }

    #[test]
    fn chats_opened_behind_line_up_after_the_active_workspace() {
        let chat = |id: &str| crate::panes::PaneChat { thread_id: id.into(), session_file: None };
        let first = WorkspaceTabs::initial();
        let two = first.open_behind(chat("one")).open_behind(chat("two"));
        assert_eq!(two.active, first.active);
        assert_eq!(two.shown_at("one").map(|(id, _)| id), Some(two.tabs[1].id.clone()));
        assert_eq!(two.shown_at("two").map(|(id, _)| id), Some(two.tabs[2].id.clone()));
        assert!(two.preview().is_none());
    }

    #[test]
    fn a_closed_preview_reopens_kept() {
        let mut tab = held("p");
        tab.preview = true;
        let s = WorkspaceTabs {
            tabs: vec![held("a"), tab],
            active: "p".into(),
            closed: vec![],
            owners: Default::default(),
            behind: None,
        }
        .close("p", None);
        let reopened = s.reopen();
        assert_eq!(ids(&reopened), vec!["a", "p"]);
        assert!(reopened.preview().is_none());
    }
    #[test]
    fn stamping_and_idle_tabs_follow_the_web_rules() {
        let mut s = three();
        s.tabs[0].used_at = Some(5);
        let mut stamped = s.touch(&[], 100);
        assert_eq!(stamped.tabs[1].used_at, Some(100));
        assert_eq!(stamped.touch(&[], 200), stamped);
        let now = 1000;
        stamped.tabs[0].used_at = Some(0);
        stamped.tabs[1].pinned = true;
        assert_eq!(stamped.idle(now, 12, |id| id == "c"), vec!["a"]);
    }
    #[test]
    fn idle_workspaces_close_only_after_the_full_limit() {
        let mut tabs = three();
        tabs.tabs[0].used_at = Some(988);
        tabs.tabs[2].used_at = Some(987);
        assert_eq!(tabs.idle(1000, 12, |_| false), vec!["c"]);
    }
    #[test]
    fn the_main_desktop_window_uses_persistent_storage_and_other_windows_use_their_own() {
        assert_eq!(layout_storage(true, ""), LayoutStorage::Persistent);
        assert_eq!(
            layout_storage(true, "?window=main"),
            LayoutStorage::Persistent
        );
        assert_eq!(layout_storage(true, "?window="), LayoutStorage::Persistent);
        assert_eq!(
            layout_storage(true, "?window=window-2"),
            LayoutStorage::Window
        );
        assert_eq!(
            layout_storage(true, "?folder=%2Ftmp&window=window-12"),
            LayoutStorage::Window
        );
    }
    #[test]
    fn browser_tabs_ignore_the_window_query_for_storage() {
        assert_eq!(layout_storage(false, ""), LayoutStorage::Persistent);
        assert_eq!(
            layout_storage(false, "?window=window-2"),
            LayoutStorage::Persistent
        );
    }
    #[test]
    fn invalid_closed_entries_are_discarded_while_valid_tabs_load() {
        let raw = format!(
            r#"{{"tabs":[{{"id":"x","title":null,"layout":null}}],"active":"x","closed":[{{"tab":{{"id":3}},"index":0}},{{"tab":{{"id":"z","title":null,"layout":null}},"index":-1}}]}}"#
        );
        assert!(WorkspaceTabs::load(&raw).closed.is_empty());
    }
}
