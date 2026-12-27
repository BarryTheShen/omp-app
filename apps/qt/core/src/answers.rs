//! What the server last answered to the questions a page asks as it opens, kept on this computer: the page shows that at
//! once, also after a restart and on a slow or dead link, and the server's answer takes its place. The web and the iPhone
//! app keep the same (`apps/ui/src/lastSeen.ts`).

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

/// The questions whose answers are kept (`<port>.<method>`; for what a chat asks omp, omp's method).
const KEPT: &[&str] = &[
    "A0.agents.read",
    "A0.app.appUpdates",
    "A0.app.ompUpdates",
    "A0.app.serverInfo",
    "A0.app.usableModels",
    "A0.broadcasts.list",
    "A0.browser.status",
    "A0.chatSearch.state",
    "A0.chatSession.runningModels",
    "A0.chatSession.usageActivity",
    "A0.chatSession.usageBudgets",
    "A0.chatSession.usageQueue",
    "A0.chatSession.usageRuleScopes",
    "A0.chatSession.usageRules",
    "A0.chatSession.usageShares",
    "A0.deviceAccess.history",
    "A0.deviceAccess.list",
    "A0.devices.list",
    "A0.moments.recent",
    "A0.moments.summary",
    "A0.push.bark",
    "A0.push.devices",
    "A0.questions.list",
    "A0.runningChats.list",
    "A0.shares.list",
    "A0.shares.settings",
    "A0.stats.chat",
    "A0.stats.summary",
    "A0.tasks.list",
    "A0.threads.list",
    "A0.threads.read",
    "A0.threads.waiting",
    "A0.todos.history",
    "A0.todos.list",
    "A0.todos.mirror",
    "A0.yourYes.read",
    "A1.configStore.list",
    "A1.configStore.read",
    "A1.gitState.read",
    "A1.mcpCommands.servers",
    "A1.secretStore.list",
    "A1.sessionFileStore.listFolders",
    "A1.speechToText.list",
    "A1.speechToText.settings",
    "A1.usageLimitStore.history",
    "A1.usageLimitStore.pace",
    "A1.usageLimitStore.read",
    "A1.workspaceFiles.list",
    "get_available_commands",
    "get_available_thinking_levels",
    "get_btw_history",
    "get_login_providers",
    "get_model_hub",
    "get_provider_accounts",
    "get_search_engines",
];
/// Kept for this run only: a server's settings may hold its key in an argument or its address.
const THIS_RUN: &[&str] = &["A1.mcpConfig.servers"];

/// The most answers kept on the computer (the least recently kept go first), and the largest one.
const KEPT_FILES: usize = 300;
const LARGEST: usize = 1024 * 1024;

pub struct Answers {
    dir: Option<PathBuf>,
    /// The shape they are kept in: one kept in another shape is not read.
    by: String,
    memory: Mutex<HashMap<String, Arc<str>>>,
}

/// A question as it is kept under: where, what, and with which arguments (a chat's id is one of them only where the
/// answer is that chat's). `None`: its answer is not kept.
pub fn question(server: &str, port: &str, method: &str, args: &Value) -> Option<String> {
    let asked = (port == "A0.chatSession" && method == "request").then(|| args["method"].as_str()).flatten();
    let name = asked.map_or_else(|| format!("{port}.{method}"), str::to_owned);
    if !KEPT.contains(&name.as_str()) && !THIS_RUN.contains(&name.as_str()) {
        return None;
    }
    let mut args = args.clone();
    // omp answers these for its sign-ins and settings, whichever chat asks.
    if asked.is_some_and(|asked| asked != "get_btw_history") {
        args.as_object_mut()?.remove("threadId");
    }
    Some(format!("{server}\n{name}\n{args}"))
}

/// What the server's answer to a call is kept under: the call's own question; for an agent that was saved, the reading of
/// its page, which it answers with too.
pub fn kept_under(server: &str, port: &str, method: &str, args: &Value) -> Option<String> {
    if (port, method) == ("A0.agents", "save") {
        return question(server, port, "read", &json!({ "id": args["agent"]["id"] }));
    }
    question(server, port, method, args)
}

impl Answers {
    pub fn in_dir(dir: Option<PathBuf>, by: &str) -> Self {
        let answers = Self { dir, by: by.to_owned(), memory: Mutex::new(HashMap::new()) };
        answers.let_old_ones_go();
        answers
    }

    /// The last answer to `question` (or what a page kept under a name of its own).
    pub fn last(&self, question: &str) -> Option<Arc<str>> {
        if let Some(answer) = self.memory.lock().unwrap().get(question) {
            return Some(Arc::clone(answer));
        }
        let kept = crate::kept::read(&self.file(question)?);
        // Two questions may share a file's name.
        if kept["by"] != self.by || kept["question"] != question {
            return None;
        }
        let answer: Arc<str> = kept["answer"].as_str()?.into();
        self.memory.lock().unwrap().insert(question.to_owned(), Arc::clone(&answer));
        Some(answer)
    }

    /// Keeps `answer`; the file is written only when it says something new.
    pub fn keep(&self, question: &str, answer: &str) {
        if self.last(question).is_some_and(|last| *last == *answer) {
            return;
        }
        self.memory.lock().unwrap().insert(question.to_owned(), answer.into());
        if answer.len() > LARGEST || THIS_RUN.iter().any(|name| question.contains(&format!("\n{name}\n"))) {
            return;
        }
        if let Some(file) = self.file(question) {
            crate::kept::write(&file, &json!({ "by": self.by, "question": question, "answer": answer }));
        }
    }

    fn file(&self, question: &str) -> Option<PathBuf> {
        use std::hash::{Hash, Hasher};
        let mut name = std::hash::DefaultHasher::new();
        question.hash(&mut name);
        Some(self.dir.as_ref()?.join(format!("{:016x}.json", name.finish())))
    }

    fn let_old_ones_go(&self) {
        let Some(files) = self.dir.as_ref().and_then(|dir| std::fs::read_dir(dir).ok()) else { return };
        let mut files: Vec<_> = files
            .flatten()
            .filter_map(|file| Some((file.metadata().ok()?.modified().ok()?, file.path())))
            .collect();
        files.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
        for (_, path) in files.into_iter().skip(KEPT_FILES) {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omp-answers-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn a_page_opened_after_a_restart_shows_what_it_showed_last() {
        let dir = dir("restart");
        let asked = question("https://a", "A0.tasks", "list", &json!({})).unwrap();
        Answers::in_dir(Some(dir.clone()), "1").keep(&asked, r#"{"tasks":[1]}"#);
        let again = Answers::in_dir(Some(dir.clone()), "1");
        assert_eq!(again.last(&asked).as_deref(), Some(r#"{"tasks":[1]}"#));
        assert!(Answers::in_dir(Some(dir.clone()), "2").last(&asked).is_none());
        // Another server's, or another question's, is not it.
        let other = question("https://b", "A0.tasks", "list", &json!({})).unwrap();
        assert!(again.last(&other).is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn only_a_pages_questions_are_kept_and_a_sign_in_for_every_chat() {
        assert!(question("s", "A0.tasks", "add", &json!({ "text": "x" })).is_none());
        let providers = |thread: &str| {
            let args = json!({ "threadId": thread, "method": "get_login_providers", "params": {} });
            question("s", "A0.chatSession", "request", &args)
        };
        assert_eq!(providers("one"), providers("two"));
        assert!(providers("one").is_some());
        let prompt = json!({ "threadId": "one", "method": "prompt", "params": { "text": "x" } });
        assert!(question("s", "A0.chatSession", "request", &prompt).is_none());
        let aside = |thread: &str| {
            let args = json!({ "threadId": thread, "method": "get_btw_history", "params": {} });
            question("s", "A0.chatSession", "request", &args)
        };
        assert_ne!(aside("one"), aside("two"));
    }

    #[test]
    fn an_agent_saved_is_kept_as_its_page() {
        let agent = json!({ "agent": { "id": "keeper", "name": "Keeper" }, "revision": 3 });
        let read = question("s", "A0.agents", "read", &json!({ "id": "keeper" }));
        assert!(read.is_some());
        assert_eq!(kept_under("s", "A0.agents", "save", &agent), read);
        // Asked itself, a save has no kept answer.
        assert!(question("s", "A0.agents", "save", &agent).is_none());
    }

    #[test]
    fn what_may_hold_a_key_is_not_written_down() {
        let dir = dir("keys");
        let answers = Answers::in_dir(Some(dir.clone()), "1");
        let asked = question("s", "A1.mcpConfig", "servers", &json!({ "folder": "/work" })).unwrap();
        answers.keep(&asked, r#"{"servers":["KEY-1"]}"#);
        assert!(answers.last(&asked).is_some());
        assert!(std::fs::read_dir(&dir).map_or(true, |files| files.count() == 0));
        let _ = std::fs::remove_dir_all(dir);
    }
}
