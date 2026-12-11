use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub enum Axis {
    Row,
    Column,
}
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub enum Direction {
    Left,
    Right,
    Up,
    Down,
}
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct PaneChat {
    pub thread_id: String,
    pub session_file: Option<String>,
}
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Node {
    Leaf {
        id: String,
        chat: Option<PaneChat>,
    },
    Split {
        axis: Axis,
        children: Vec<(Node, f64)>,
    },
}
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Layout {
    pub root: Node,
    pub focused: String,
    /// The panes that show a file instead of a chat (the file viewer's Open as tab), by pane id.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub files: std::collections::BTreeMap<String, PaneFile>,
    /// The pane that shows the dashboard instead of a chat (the web's `DASHBOARD_PANE`), if one does.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dashboard: Option<String>,
}
/// A file of a chat's folder that a pane shows.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct PaneFile {
    pub folder: String,
    pub path: String,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
static NEXT_ID: AtomicU64 = AtomicU64::new(1);
fn new_id() -> String {
    format!("pane-{}", NEXT_ID.fetch_add(1, Ordering::Relaxed))
}

impl Default for Layout {
    fn default() -> Self {
        Self::blank()
    }
}
impl Layout {
    pub fn blank() -> Self {
        let id = new_id();
        Self {
            root: Node::Leaf {
                id: id.clone(),
                chat: None,
            },
            focused: id,
            files: Default::default(),
            dashboard: None,
        }
    }
    pub fn split(&self, focused: &str, direction: Direction) -> (Self, String) {
        let id = new_id();
        let mut out = self.clone();
        let axis = match direction {
            Direction::Left | Direction::Right => Axis::Row,
            Direction::Up | Direction::Down => Axis::Column,
        };
        let before = matches!(direction, Direction::Left | Direction::Up);
        if !insert_split(&mut out.root, focused, &id, axis, before) {
            return (self.clone(), String::new());
        }
        out.focused = id.clone();
        (out, id)
    }
    pub fn close(&self, id: &str) -> Self {
        let mut out = self.clone();
        if !contains(&out.root, id) {
            return self.clone();
        }
        if leaf_count(&out.root) <= 1 {
            return Self::blank();
        }
        remove_leaf(&mut out.root, id);
        normalize(&mut out.root);
        out.files.remove(id);
        if out.dashboard.as_deref() == Some(id) {
            out.dashboard = None;
        }
        if !contains(&out.root, &out.focused) {
            out.focused = first_id(&out.root).unwrap_or_default();
        }
        out
    }
    pub fn focus_toward(&self, direction: Direction) -> Self {
        let rects = self.rects();
        let Some(from) = rects
            .iter()
            .find(|(id, _)| id == &self.focused)
            .map(|(_, r)| *r)
        else {
            return self.clone();
        };
        let center = (from.x + from.width / 2.0, from.y + from.height / 2.0);
        let candidate = rects
            .iter()
            .filter(|(id, _)| id != &self.focused)
            .filter_map(|(id, r)| {
                let c = (r.x + r.width / 2.0, r.y + r.height / 2.0);
                let (primary, secondary) = match direction {
                    Direction::Left if c.0 < center.0 => (center.0 - c.0, (center.1 - c.1).abs()),
                    Direction::Right if c.0 > center.0 => (c.0 - center.0, (center.1 - c.1).abs()),
                    Direction::Up if c.1 < center.1 => (center.1 - c.1, (center.0 - c.0).abs()),
                    Direction::Down if c.1 > center.1 => (c.1 - center.1, (center.0 - c.0).abs()),
                    _ => return None,
                };
                Some((primary + secondary * 2.0, id))
            })
            .min_by(|a, b| a.0.total_cmp(&b.0));
        let mut out = self.clone();
        if let Some((_, id)) = candidate {
            out.focused = id.clone();
        }
        out
    }
    pub fn cycle(&self, step: i8) -> Self {
        let ids = self.panes();
        if ids.is_empty() {
            return self.clone();
        }
        let at = ids.iter().position(|id| id == &self.focused).unwrap_or(0) as isize;
        let mut out = self.clone();
        out.focused = ids[(at + step as isize).rem_euclid(ids.len() as isize) as usize].clone();
        out
    }
    pub fn resize(&self, id: &str, direction: Direction, step: f64) -> Self {
        let axis = match direction {
            Direction::Left | Direction::Right => Axis::Row,
            Direction::Up | Direction::Down => Axis::Column,
        };
        let grow = matches!(direction, Direction::Right | Direction::Up);
        let mut out = self.clone();
        resize_node(&mut out.root, id, axis, if grow { step } else { -step });
        out
    }
    pub fn equalize(&self) -> Self {
        let mut out = self.clone();
        equalize_node(&mut out.root);
        out
    }
    pub fn swap_with_next(&self) -> Option<Self> {
        let ids = self.panes();
        let at = ids.iter().position(|id| id == &self.focused)?;
        if ids.len() < 2 {
            return None;
        }
        let next = &ids[(at + 1) % ids.len()];
        let mut out = self.clone();
        swap_leaf(&mut out.root, &self.focused.clone(), next);
        Some(out)
    }
    pub fn is_blank(&self) -> bool {
        self.dashboard.is_none() && matches!(&self.root, Node::Leaf { chat: None, .. })
    }
    /// A layout of one pane showing the dashboard: the workspace the Dashboard button opens.
    pub fn dashboard() -> Self {
        let mut out = Self::blank();
        out.dashboard = Some(out.focused.clone());
        out
    }
    pub fn set_chat(&self, id: &str, chat: Option<PaneChat>) -> Self {
        let mut out = self.clone();
        set_chat_node(&mut out.root, id, chat);
        out
    }
    pub fn panes(&self) -> Vec<String> {
        let mut v = Vec::new();
        collect_ids(&self.root, &mut v);
        v
    }
    pub fn rects(&self) -> Vec<(String, Rect)> {
        let mut v = Vec::new();
        collect_rects(
            &self.root,
            Rect {
                x: 0.0,
                y: 0.0,
                width: 1.0,
                height: 1.0,
            },
            &mut v,
        );
        v
    }
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).expect("layout serialization is infallible")
    }
    pub fn from_json(raw: &str) -> Self {
        let layout = serde_json::from_str::<Self>(raw)
            .ok()
            .filter(valid_layout)
            .unwrap_or_default();
        // New panes after a restore take ids past the kept ones.
        for id in layout.panes() {
            if let Some(n) = id.strip_prefix("pane-").and_then(|n| n.parse::<u64>().ok()) {
                NEXT_ID.fetch_max(n + 1, Ordering::Relaxed);
            }
        }
        layout
    }
    /// Focuses the pane (a click on it); an unknown id changes nothing.
    pub fn focus(&self, id: &str) -> Self {
        let mut out = self.clone();
        if out.panes().iter().any(|pane| pane == id) {
            out.focused = id.to_owned();
        }
        out
    }
    /// The dividers between neighbouring panes, for dragging: each split's boundaries with where they are on the
    /// unit square (`at` along the split's axis) and the line they span.
    pub fn handles(&self) -> Vec<Handle> {
        let mut out = Vec::new();
        collect_handles(&self.root, Rect { x: 0.0, y: 0.0, width: 1.0, height: 1.0 }, &mut Vec::new(), &mut out);
        out
    }
    /// A divider dragged to `to` (a unit-square coordinate along its split's axis): only its two neighbours change,
    /// each kept at least a tenth of the split.
    pub fn drag(&self, path: &[usize], index: usize, to: f64) -> Self {
        let mut out = self.clone();
        let Some(handle) = self.handles().into_iter().find(|h| h.path == path && h.index == index) else { return out };
        let Some(Node::Split { children, .. }) = node_at_mut(&mut out.root, path) else { return out };
        if index + 1 >= children.len() {
            return out;
        }
        let total: f64 = children.iter().map(|(_, s)| *s).sum();
        if total <= 0.0 {
            return out;
        }
        for (_, share) in children.iter_mut() {
            *share /= total;
        }
        let (start, length) = (handle.start, handle.length);
        let before: f64 = children[..index].iter().map(|(_, s)| *s).sum();
        let combined = children[index].1 + children[index + 1].1;
        let wanted = ((to - start) / length - before).clamp(0.1_f64.min(combined / 2.0), (combined - 0.1).max(combined / 2.0));
        children[index].1 = wanted;
        children[index + 1].1 = combined - wanted;
        out
    }
    /// A new pane beside the focused one (right) showing a file: the file viewer's Open as tab. Gives its id.
    pub fn open_file_beside(&self, file: PaneFile) -> (Self, String) {
        let focused = self.focused.clone();
        let (mut out, id) = self.split(&focused, Direction::Right);
        out.files.insert(id.clone(), file);
        (out, id)
    }
    /// The chat a pane shows, if any.
    pub fn chat_of(&self, id: &str) -> Option<PaneChat> {
        fn find(n: &Node, id: &str) -> Option<Option<PaneChat>> {
            match n {
                Node::Leaf { id: own, chat } if own == id => Some(chat.clone()),
                Node::Leaf { .. } => None,
                Node::Split { children, .. } => children.iter().find_map(|(c, _)| find(c, id)),
            }
        }
        find(&self.root, id).flatten()
    }
    /// The layout as QML draws it: `{focused, panes: [{id, x, y, width, height, threadId, sessionFile}]}`, the panes
    /// in reading order, each rect on a unit square.
    pub fn view(&self) -> serde_json::Value {
        let panes: Vec<serde_json::Value> = self
            .rects()
            .into_iter()
            .map(|(id, r)| {
                // The dashboard's pane shows no chat, whatever one it was left holding (the window's chat was kept in
                // it before, and opened hidden under the dashboard).
                let chat = if self.dashboard.as_deref() == Some(id.as_str()) { None } else { self.chat_of(&id) };
                let file = self.files.get(&id);
                serde_json::json!({
                    "fileFolder": file.map(|f| f.folder.clone()),
                    "filePath": file.map(|f| f.path.clone()),
                    "dashboard": self.dashboard.as_deref() == Some(id.as_str()),
                    "id": id,
                    "x": r.x, "y": r.y, "width": r.width, "height": r.height,
                    "threadId": chat.as_ref().map(|c| c.thread_id.clone()),
                    "sessionFile": chat.and_then(|c| c.session_file),
                })
            })
            .collect();
        let handles: Vec<serde_json::Value> = self
            .handles()
            .into_iter()
            .map(|h| {
                serde_json::json!({
                    "path": h.path, "index": h.index, "row": h.axis == Axis::Row,
                    "at": h.at, "from": h.from, "to": h.to,
                })
            })
            .collect();
        serde_json::json!({ "focused": self.focused, "panes": panes, "handles": handles })
    }
}
fn valid_layout(l: &Layout) -> bool {
    !l.panes().is_empty()
        && contains(&l.root, &l.focused)
        && l.rects().iter().all(|(_, r)| {
            r.width.is_finite() && r.height.is_finite() && r.width > 0.0 && r.height > 0.0
        })
}
fn insert_split(n: &mut Node, target: &str, id: &str, axis: Axis, before: bool) -> bool {
    match n {
        Node::Leaf { id: own, chat } if own == target => {
            let old = Node::Leaf {
                id: own.clone(),
                chat: chat.clone(),
            };
            let fresh = Node::Leaf {
                id: id.into(),
                chat: None,
            };
            let children = if before {
                vec![(fresh, 0.5), (old, 0.5)]
            } else {
                vec![(old, 0.5), (fresh, 0.5)]
            };
            *n = Node::Split { axis, children };
            true
        }
        Node::Split { children, .. } => children
            .iter_mut()
            .any(|(child, _)| insert_split(child, target, id, axis, before)),
        _ => false,
    }
}
fn remove_leaf(n: &mut Node, id: &str) -> bool {
    if let Node::Split { children, .. } = n {
        let found = children
            .iter()
            .position(|(c, _)| matches!(c,Node::Leaf{id:leaf,..} if leaf==id));
        if let Some(i) = found {
            children.remove(i);
            let total: f64 = children.iter().map(|(_, s)| *s).sum();
            if total > 0.0 {
                for (_, s) in children.iter_mut() {
                    *s /= total;
                }
            }
            return true;
        }
        for (c, _) in children.iter_mut() {
            if remove_leaf(c, id) {
                return true;
            }
        }
    }
    false
}
fn normalize(n: &mut Node) {
    if let Node::Split { children, .. } = n {
        for (c, _) in children.iter_mut() {
            normalize(c)
        }
        if children.len() == 1 {
            *n = children.remove(0).0;
        }
    }
}
fn leaf_count(n: &Node) -> usize {
    match n {
        Node::Leaf { .. } => 1,
        Node::Split { children, .. } => children.iter().map(|(c, _)| leaf_count(c)).sum(),
    }
}
fn contains(n: &Node, id: &str) -> bool {
    match n {
        Node::Leaf { id: own, .. } => own == id,
        Node::Split { children, .. } => children.iter().any(|(c, _)| contains(c, id)),
    }
}
fn first_id(n: &Node) -> Option<String> {
    match n {
        Node::Leaf { id, .. } => Some(id.clone()),
        Node::Split { children, .. } => children.first().and_then(|(c, _)| first_id(c)),
    }
}
fn collect_ids(n: &Node, v: &mut Vec<String>) {
    match n {
        Node::Leaf { id, .. } => v.push(id.clone()),
        Node::Split { children, .. } => {
            for (c, _) in children {
                collect_ids(c, v)
            }
        }
    }
}
/// A divider between two neighbours of a split: the split's path from the root (child indexes), the boundary after
/// child `index`, the split's axis, where the divider is (`at`, along the axis) and the line it spans (`from`..`to`
/// across), and the split's own start and length along the axis.
#[derive(Clone, Debug, PartialEq)]
pub struct Handle {
    pub path: Vec<usize>,
    pub index: usize,
    pub axis: Axis,
    pub at: f64,
    pub from: f64,
    pub to: f64,
    pub start: f64,
    pub length: f64,
}
fn collect_handles(n: &Node, r: Rect, path: &mut Vec<usize>, v: &mut Vec<Handle>) {
    let Node::Split { axis, children } = n else { return };
    let total: f64 = children.iter().map(|(_, s)| *s).sum();
    let (start, length) = match axis {
        Axis::Row => (r.x, r.width),
        Axis::Column => (r.y, r.height),
    };
    let mut pos = 0.0;
    for (i, (c, s)) in children.iter().enumerate() {
        let share = if total > 0.0 { *s / total } else { 1.0 / children.len() as f64 };
        let next = match axis {
            Axis::Row => Rect { x: r.x + r.width * pos, y: r.y, width: r.width * share, height: r.height },
            Axis::Column => Rect { x: r.x, y: r.y + r.height * pos, width: r.width, height: r.height * share },
        };
        path.push(i);
        collect_handles(c, next, path, v);
        path.pop();
        pos += share;
        if i + 1 < children.len() {
            let (from, to) = match axis {
                Axis::Row => (r.y, r.y + r.height),
                Axis::Column => (r.x, r.x + r.width),
            };
            v.push(Handle { path: path.clone(), index: i, axis: *axis, at: start + length * pos, from, to, start, length });
        }
    }
}
fn node_at_mut<'a>(n: &'a mut Node, path: &[usize]) -> Option<&'a mut Node> {
    match path.split_first() {
        None => Some(n),
        Some((first, rest)) => match n {
            Node::Split { children, .. } => children.get_mut(*first).and_then(|(c, _)| node_at_mut(c, rest)),
            Node::Leaf { .. } => None,
        },
    }
}
fn collect_rects(n: &Node, r: Rect, v: &mut Vec<(String, Rect)>) {
    match n {
        Node::Leaf { id, .. } => v.push((id.clone(), r)),
        Node::Split { axis, children } => {
            let total: f64 = children.iter().map(|(_, s)| *s).sum();
            let mut pos = 0.0;
            for (c, s) in children {
                let share = if total > 0.0 {
                    *s / total
                } else {
                    1.0 / children.len() as f64
                };
                let next = match axis {
                    Axis::Row => Rect {
                        x: r.x + r.width * pos,
                        y: r.y,
                        width: r.width * share,
                        height: r.height,
                    },
                    Axis::Column => Rect {
                        x: r.x,
                        y: r.y + r.height * pos,
                        width: r.width,
                        height: r.height * share,
                    },
                };
                collect_rects(c, next, v);
                pos += share;
            }
        }
    }
}
fn equalize_node(n: &mut Node) {
    if let Node::Split { children, .. } = n {
        let share = 1.0 / children.len() as f64;
        for (c, s) in children {
            *s = share;
            equalize_node(c);
        }
    }
}
fn set_chat_node(n: &mut Node, id: &str, chat: Option<PaneChat>) {
    match n {
        Node::Leaf {
            id: own,
            chat: current,
        } if own == id => *current = chat,
        Node::Split { children, .. } => {
            for (c, _) in children {
                set_chat_node(c, id, chat.clone())
            }
        }
        _ => {}
    }
}
fn collect_payloads(n: &Node, v: &mut Vec<(String, Option<PaneChat>)>) {
    match n {
        Node::Leaf { id, chat } => v.push((id.clone(), chat.clone())),
        Node::Split { children, .. } => {
            for (c, _) in children {
                collect_payloads(c, v)
            }
        }
    }
}
fn swap_leaf(n: &mut Node, a: &str, b: &str) {
    let mut payloads = Vec::new();
    collect_payloads(n, &mut payloads);
    let x = payloads.iter().find(|(id, _)| id == a).cloned();
    let y = payloads.iter().find(|(id, _)| id == b).cloned();
    if let (Some(x), Some(y)) = (x, y) {
        let mut temporary = "__swap__".to_owned();
        while contains(n, &temporary) {
            temporary.push('_');
        }
        replace_payload(n, a, (temporary.clone(), None));
        replace_payload(n, b, x);
        replace_payload(n, &temporary, y);
    }
}
fn replace_payload(n: &mut Node, id: &str, payload: (String, Option<PaneChat>)) {
    match n {
        Node::Leaf { id: own, chat } if own == id => {
            *own = payload.0;
            *chat = payload.1
        }
        Node::Split { children, .. } => {
            for (c, _) in children {
                if contains(c, id) {
                    replace_payload(c, id, payload);
                    break;
                }
            }
        }
        _ => {}
    }
}
fn resize_node(n: &mut Node, id: &str, axis: Axis, delta: f64) {
    if let Node::Split {
        axis: own,
        children,
    } = n
    {
        if *own == axis {
            if let Some(i) = children.iter().position(|(c, _)| contains(c, id)) {
                let neighbor = if delta >= 0.0 {
                    if i + 1 < children.len() {
                        Some(i + 1)
                    } else {
                        i.checked_sub(1)
                    }
                } else {
                    i.checked_sub(1).or_else(|| {
                        if i + 1 < children.len() {
                            Some(i + 1)
                        } else {
                            None
                        }
                    })
                };
                if let Some(j) = neighbor {
                    let total = children[i].1 + children[j].1;
                    if total < 0.2 {
                        return;
                    }
                    let (mine, theirs) = if j > i {
                        let (l, r) = children.split_at_mut(j);
                        (&mut l[i].1, &mut r[0].1)
                    } else {
                        let (l, r) = children.split_at_mut(i);
                        (&mut r[0].1, &mut l[j].1)
                    };
                    let proposed = (*mine + delta).clamp(0.1, total - 0.1);
                    *mine = proposed;
                    *theirs = total - proposed;
                    return;
                }
            }
        }
        for (c, _) in children {
            resize_node(c, id, axis, delta)
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_divider_drags_its_two_neighbours_and_keeps_each_a_tenth() {
        let l = Layout::blank();
        let left = l.focused.clone();
        let (l, _) = l.split(&left, Direction::Right);
        let handles = l.handles();
        assert_eq!(handles.len(), 1);
        assert!((handles[0].at - 0.5).abs() < 1e-9 && handles[0].from == 0.0 && handles[0].to == 1.0);
        let dragged = l.drag(&handles[0].path, 0, 0.7);
        let rects = dragged.rects();
        assert!((rects[0].1.width - 0.7).abs() < 1e-9 && (rects[1].1.width - 0.3).abs() < 1e-9);
        let squeezed = l.drag(&handles[0].path, 0, 0.99);
        assert!((squeezed.rects()[1].1.width - 0.1).abs() < 1e-9);
        // A split inside a split: its divider spans only its own half, and drags within it.
        let right = l.panes()[1].clone();
        let (l2, _) = l.split(&right, Direction::Down);
        let inner = l2.handles().into_iter().find(|h| h.axis == Axis::Column).unwrap();
        assert!((inner.from - 0.5).abs() < 1e-9 && (inner.at - 0.5).abs() < 1e-9);
        let moved = l2.drag(&inner.path, inner.index, 0.25);
        assert!((moved.rects()[1].1.height - 0.25).abs() < 1e-9);
    }

    #[test]
    fn a_file_opens_in_a_pane_beside_and_goes_with_it() {
        let layout = Layout::blank();
        let (beside, id) = layout.open_file_beside(PaneFile { folder: "/f".into(), path: "notes.md".into() });
        let view = beside.view();
        assert_eq!(view["panes"].as_array().unwrap().len(), 2);
        assert_eq!(view["panes"][1]["filePath"], "notes.md");
        assert_eq!(view["panes"][0]["filePath"], serde_json::Value::Null);
        assert_eq!(beside.focused, id);
        let kept = Layout::from_json(&beside.to_json());
        assert_eq!(kept.files.get(&id).map(|f| f.path.as_str()), Some("notes.md"));
        assert!(beside.close(&id).files.is_empty());
    }

    #[test]
    fn a_restored_layout_gives_new_panes_fresh_ids_and_shows_its_chats() {
        let raw = r#"{"root":{"type":"split","axis":"Row","children":[[{"type":"leaf","id":"pane-90","chat":{"thread_id":"t1","session_file":"/s/t1.jsonl"}},0.5],[{"type":"leaf","id":"pane-91","chat":null},0.5]]},"focused":"pane-91"}"#;
        let layout = Layout::from_json(raw);
        let (split, id) = layout.split("pane-91", Direction::Down);
        assert!(id != "pane-90" && id != "pane-91");
        assert_eq!(split.panes().len(), 3);
        let view = layout.focus("pane-90").view();
        assert_eq!(view["focused"], "pane-90");
        assert_eq!(view["panes"][0]["threadId"], "t1");
        assert_eq!(view["panes"][1]["threadId"], serde_json::Value::Null);
        assert_eq!(view["panes"][0]["width"], 0.5);
        assert_eq!(layout.focus("nope").focused, "pane-91");
    }

    #[test]
    fn the_dashboard_pane_is_kept_and_goes_with_its_pane() {
        let layout = Layout::dashboard();
        let pane = layout.focused.clone();
        assert!(!layout.is_blank());
        let again = Layout::from_json(&layout.to_json());
        assert_eq!(again.dashboard.as_deref(), Some(pane.as_str()));
        assert_eq!(again.view()["panes"][0]["dashboard"], true);
        let (split, other) = again.split(&pane, Direction::Right);
        assert_eq!(split.view()["panes"][1]["dashboard"], false);
        assert_eq!(split.close(&pane).dashboard, None);
        assert_eq!(split.close(&other).dashboard.as_deref(), Some(pane.as_str()));
    }

    use super::*;
    fn two() -> Layout {
        let (l, _) = Layout::blank().split("", Direction::Right);
        let l = if l.panes().len() == 1 {
            let id = l.focused.clone();
            l.split(&id, Direction::Right).0
        } else {
            l
        };
        l
    }
    #[test]
    fn split_creates_blank_and_focuses_it() {
        let l = Layout::blank();
        let old = l.focused.clone();
        let (n, id) = l.split(&old, Direction::Right);
        assert_eq!(n.focused, id);
        assert_eq!(n.panes().len(), 2);
        assert_eq!(n.rects()[0].1.width, 0.5);
    }
    #[test]
    fn close_neighbor_inherits_room_and_last_closes_to_blank() {
        let l = Layout::blank();
        let (n, id) = l.split(&l.focused, Direction::Right);
        assert_eq!(n.close(&id).panes().len(), 1);
        let blank = Layout::blank();
        assert_ne!(blank.close(&blank.focused).focused, blank.focused);
    }
    #[test]
    fn focus_cycle_resize_equalize_swap_json_round_trip() {
        let l = Layout::blank();
        let (n, id) = l.split(&l.focused, Direction::Right);
        assert_eq!(n.focus_toward(Direction::Right).focused, id);
        assert_eq!(n.focus_toward(Direction::Left).focused, n.panes()[0]);
        let r = n.resize(&n.panes()[0], Direction::Right, 0.5);
        assert!(r.rects()[0].1.width >= 0.1);
        assert_eq!(r.equalize().rects()[0].1.width, 0.5);
        assert_eq!(n.cycle(-1).focused, n.panes()[0]);
        let swapped = n.swap_with_next().unwrap();
        assert_eq!(swapped.panes(), vec![id, n.panes()[0].clone()]);
        assert_eq!(Layout::from_json(&n.to_json()).panes(), n.panes());
        assert_eq!(Layout::from_json("junk").panes().len(), 1);
    }
}
