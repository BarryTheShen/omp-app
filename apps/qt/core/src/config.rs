//! omp's settings as the Settings page reads and writes them (`A1.configStore`): the entries in force for one scope
//! (every folder's, or one folder's), kept current by the store's changes, and the arguments of a write, which is a
//! compare-and-swap on the scope's revision (as the web page's `useConfig.ts`).

use serde_json::{json, Map, Value};

/// The port keeping omp's settings files.
pub const CONFIG_STORE: &str = "A1.configStore";

/// The stream of the scope's changes: every folder's (`global`) or one folder's.
pub fn changes_stream(folder: Option<&str>) -> String {
    format!("{CONFIG_STORE}/changed/{}", folder.unwrap_or("global"))
}

/// The settings in force for one scope, as the page shows them.
#[derive(Debug, Clone, PartialEq)]
pub struct ConfigView {
    /// The folder whose own file is the scope; none for every folder's.
    pub folder: Option<String>,
    /// The scope's revision every write is compared against; none before the first read.
    pub revision: Option<String>,
    pub entries: Map<String, Value>,
    pub loaded: bool,
    /// Why the settings could not be read.
    pub problem: Option<String>,
}

impl ConfigView {
    pub fn new(folder: Option<String>) -> Self {
        Self { folder, revision: None, entries: Map::new(), loaded: false, problem: None }
    }

    /// A read of the scope (`list`): its entries and revision replace what was there.
    pub fn listed(&mut self, result: &Value) {
        self.revision = result["revision"].as_str().map(str::to_owned);
        self.entries = entries_by_key(&result["entries"]);
        self.loaded = true;
        self.problem = None;
    }

    /// A read that failed: the page says why.
    pub fn failed(&mut self, message: &str) {
        self.loaded = true;
        self.problem = Some(message.to_owned());
    }

    /// Another page's change, or a hand edit of the file (`changed`), or this page's own write's result: the entry
    /// and the scope's revision it brought.
    pub fn changed(&mut self, change: &Value) {
        let (Some(key), Some(revision)) = (change["key"].as_str(), change["revision"].as_str()) else { return };
        self.revision = Some(revision.to_owned());
        self.entries.insert(key.to_owned(), change["entry"].clone());
    }

    /// The scope as a read of it would answer now (`listed`), to be kept for the page's next opening.
    pub fn answer(&self) -> Value {
        json!({ "revision": self.revision, "entries": self.entries.values().collect::<Vec<_>>() })
    }

    /// What the page reads: `{folder, loaded, problem, entries}`, the entries by key.
    pub fn json(&self) -> Value {
        json!({ "folder": self.folder, "loaded": self.loaded, "problem": self.problem, "entries": self.entries })
    }
}

fn entries_by_key(entries: &Value) -> Map<String, Value> {
    let mut by_key = Map::new();
    for entry in entries.as_array().into_iter().flatten() {
        if let Some(key) = entry["key"].as_str() {
            by_key.insert(key.to_owned(), entry.clone());
        }
    }
    by_key
}

/// What a write sets: a value, a secret's set or unset, or the setting taken out of the scope's file.
#[derive(Debug, Clone, PartialEq)]
pub enum ConfigWrite {
    /// `{secret: false, value}` or `{secret: true, action: "set"|"unset", value?}`, as the page built it.
    Value(Value),
    Unset,
}

impl ConfigWrite {
    /// The page's write as it sends it: `"unset"`, or the value's JSON.
    pub fn from_page(text: &str) -> Option<Self> {
        if text == "unset" {
            return Some(Self::Unset);
        }
        serde_json::from_str::<Value>(text).ok().filter(Value::is_object).map(Self::Value)
    }

    /// The store's method for it.
    pub fn method(&self) -> &'static str {
        match self {
            Self::Value(_) => "write",
            Self::Unset => "unset",
        }
    }

    /// The write's arguments for the scope: every folder's file (`global`, no folder) or the folder's own (`project`).
    pub fn args(&self, key: &str, view: &ConfigView) -> Value {
        let layer = if view.folder.is_some() { "project" } else { "global" };
        let mut args = json!({ "key": key, "layer": layer, "folder": view.folder, "expectedRevision": view.revision });
        if let Self::Value(value) = self {
            args["value"] = value.clone();
        }
        args
    }
}

/// A write that met a file changed first (by another page or a hand edit): the page reads it again and writes once
/// more, over the file as it is now.
pub fn is_conflict(code: &str) -> bool {
    code == "conflict"
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listed(folder: Option<&str>) -> ConfigView {
        let mut view = ConfigView::new(folder.map(str::to_owned));
        view.listed(&json!({
            "revision": "r1",
            "entries": [
                { "key": "retry.maxRetries", "secret": false, "value": 3, "source": "global", "overrides": [] },
                { "key": "providers.key", "secret": true, "isSet": true, "source": "global", "overrides": [] },
            ],
        }));
        view
    }

    #[test]
    fn a_read_gives_the_entries_by_key_and_the_revision() {
        let view = listed(None);
        assert_eq!(view.revision.as_deref(), Some("r1"));
        assert!(view.loaded);
        assert_eq!(view.json()["entries"]["retry.maxRetries"]["value"], 3);
        assert_eq!(view.json()["entries"]["providers.key"]["isSet"], true);
        assert_eq!(view.json()["folder"], Value::Null);
    }

    #[test]
    fn a_change_replaces_its_entry_and_moves_the_revision() {
        let mut view = listed(None);
        let entry = json!({ "key": "retry.maxRetries", "secret": false, "value": 5, "source": "global", "overrides": [] });
        view.changed(&json!({ "key": "retry.maxRetries", "layer": "global", "folder": null, "revision": "r2", "entry": entry }));
        assert_eq!(view.revision.as_deref(), Some("r2"));
        assert_eq!(view.entries["retry.maxRetries"]["value"], 5);
        // A change without its key or revision is not one.
        view.changed(&json!({ "entry": {} }));
        assert_eq!(view.revision.as_deref(), Some("r2"));
        // Kept, it opens the page as it is now.
        let mut next = ConfigView::new(None);
        next.listed(&view.answer());
        assert_eq!(next, view);
    }

    #[test]
    fn a_write_goes_to_the_scopes_file_against_its_revision() {
        let every = listed(None);
        let write = ConfigWrite::from_page(r#"{"secret":false,"value":4}"#).unwrap();
        assert_eq!(write.method(), "write");
        assert_eq!(
            write.args("retry.maxRetries", &every),
            json!({ "key": "retry.maxRetries", "layer": "global", "folder": null, "expectedRevision": "r1", "value": { "secret": false, "value": 4 } }),
        );
        let here = listed(Some("/work/app"));
        let unset = ConfigWrite::from_page("unset").unwrap();
        assert_eq!(unset.method(), "unset");
        assert_eq!(
            unset.args("retry.maxRetries", &here),
            json!({ "key": "retry.maxRetries", "layer": "project", "folder": "/work/app", "expectedRevision": "r1" }),
        );
        // Before the first read there is no revision: the store takes the file as absent.
        assert_eq!(write.args("k", &ConfigView::new(None))["expectedRevision"], Value::Null);
        assert_eq!(ConfigWrite::from_page("4"), None);
        assert_eq!(ConfigWrite::from_page("{"), None);
    }

    #[test]
    fn a_failed_read_says_why() {
        let mut view = ConfigView::new(None);
        view.failed("The server is not reachable.");
        assert_eq!(view.json()["problem"], "The server is not reachable.");
        assert!(view.loaded);
        assert!(is_conflict("conflict"));
        assert!(!is_conflict("not_found"));
        assert_eq!(changes_stream(None), "A1.configStore/changed/global");
        assert_eq!(changes_stream(Some("/work/app")), "A1.configStore/changed//work/app");
    }
}
