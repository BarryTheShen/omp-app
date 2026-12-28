//! Which calls the app makes again by itself when the link was lost before their answer: what only reads, and what sets
//! something to a given value, as asking twice leaves the server as asking once does. The list is the web's
//! (`packages/contracts/src/ports/again.ts`); `tools/again.test.ts` holds the two together.

use serde_json::Value;

const AGAIN: &[&str] = &[
    "A0.agents.list",
    "A0.agents.read",
    "A0.agents.save",
    "A0.agents.remove",
    "A0.agents.give",
    "A0.agents.stopJob",
    "A0.agents.setAtWork",
    "A0.app.serverInfo",
    "A0.app.capabilities",
    "A0.app.health",
    "A0.app.debugReport",
    "A0.app.usableModels",
    "A0.app.ompUpdates",
    "A0.app.setOmpUpdates",
    "A0.app.appUpdates",
    "A0.app.appUpdateProgress",
    "A0.broadcasts.list",
    "A0.broadcasts.send",
    "A0.broadcasts.takeBack",
    "A0.browser.status",
    "A0.browser.setTarget",
    "A0.browser.show",
    "A0.chatSearch.state",
    "A0.chatSearch.setSettings",
    "A0.chatSearch.test",
    "A0.chatSearch.search",
    "A0.chatSession.rename",
    "A0.chatSession.openRequests",
    "A0.chatSession.uiState",
    "A0.chatSession.setSubagentSubscription",
    "A0.chatSession.setEventOptions",
    "A0.chatSession.pauseAll",
    "A0.chatSession.updateHold",
    "A0.chatSession.setUpdateHold",
    "A0.chatSession.chatHosts",
    "A0.chatSession.cancelContinue",
    "A0.chatSession.closeNotice",
    "A0.chatSession.setUsagePause",
    "A0.chatSession.usageRules",
    "A0.chatSession.setUsageRule",
    "A0.chatSession.removeUsageRule",
    "A0.chatSession.usageQueue",
    "A0.chatSession.orderUsageQueue",
    "A0.chatSession.usageActivity",
    "A0.chatSession.usageShares",
    "A0.chatSession.usageBudgets",
    "A0.chatSession.setUsageBudget",
    "A0.chatSession.usageRuleScopes",
    "A0.chatSession.setUsageRuleScope",
    "A0.chatSession.pauseProvider",
    "A0.chatSession.runningModels",
    "A0.chatSession.firstPrompts",
    "A0.chatSession.answer",
    "A0.deviceAccess.list",
    "A0.moments.recent",
    "A0.moments.summary",
    "A0.deviceAccess.history",
    "A0.deviceAccess.off",
    "A0.devices.list",
    "A0.devices.versions",
    "A0.devices.askedFrom",
    "A0.devices.rename",
    "A0.devices.allow",
    "A0.devices.deny",
    "A0.devices.shownCode",
    "A0.devices.answerCode",
    "A0.devices.hideCode",
    "A0.devices.vouched",
    "A0.devices.vouchFor",
    "A0.push.key",
    "A0.push.devices",
    "A0.push.subscribe",
    "A0.push.unsubscribe",
    "A0.push.bark",
    "A0.push.setBark",
    "A0.push.removeBark",
    "A0.questions.list",
    "A0.runningChats.list",
    "A0.runningChats.stop",
    "A0.shares.list",
    "A0.shares.open",
    "A0.shares.settings",
    "A0.shares.setSettings",
    "A0.shares.stop",
    "A0.stats.summary",
    "A0.stats.chat",
    "A0.status.read",
    "A0.tasks.list",
    "A0.tasks.update",
    "A0.tasks.move",
    "A0.tasks.remove",
    "A0.pictures.part",
    "A0.threads.list",
    "A0.threads.read",
    "A0.threads.glance",
    "A0.threads.readOpen",
    "A0.threads.image",
    "A0.threads.waiting",
    "A0.threads.putAway",
    "A0.threads.quotes",
    "A0.threads.setQuestionType",
    "A0.threads.stopQuestionClock",
    "A0.threads.answer",
    "A0.threads.setState",
    "A0.threads.setKind",
    "A0.threads.setTitle",
    "A0.threads.setTags",
    "A0.threads.search",
    "A0.threads.setOwner",
    "A0.threads.share",
    "A0.threads.seen",
    "A0.threads.setPinned",
    "A0.threads.setMainChat",
    "A0.todos.list",
    "A0.todos.update",
    "A0.todos.remove",
    "A0.todos.history",
    "A0.todos.mirror",
    "A0.todos.setMirror",
    "A0.watches.list",
    "A0.watches.stop",
    "A0.yourYes.read",
    "A0.yourYes.save",
    "A1.appLookStore.read",
    "A1.appLookStore.set",
    "A1.attachmentStore.get",
    "A1.attachmentStore.list",
    "A1.checkpointStore.list",
    "A1.checkpointStore.diff",
    "A1.checkpointStore.planRestore",
    "A1.configStore.read",
    "A1.configStore.list",
    "A1.configStore.write",
    "A1.configStore.unset",
    "A1.draftStore.get",
    "A1.extensionCatalog.list",
    "A1.extensionCatalog.reload",
    "A1.fileSearch.search",
    "A1.gitState.read",
    "A1.githubRefs.search",
    "A1.githubRefs.currentPullRequest",
    "A1.hostMetadata.read",
    "A1.mcpCommands.servers",
    "A1.mcpCommands.prompts",
    "A1.mcpCommands.resources",
    "A1.mcpCommands.help",
    "A1.mcpConfig.servers",
    "A1.mcpConfig.setEnabled",
    "A1.memoryStore.list",
    "A1.memoryStore.get",
    "A1.modelPreferenceStore.read",
    "A1.modelPreferenceStore.set",
    "A1.ompCommandGateway.tools",
    "A1.ompCommandGateway.backgroundJobStops",
    "A1.pasteFileStore.save",
    "A1.pasteFileStore.saveFile",
    "A1.pasteFileStore.folder",
    "A1.planDocumentStore.load",
    "A1.providerAccountStore.listProviders",
    "A1.providerAccountStore.listAccounts",
    "A1.providerAccountStore.pin",
    "A1.providerError.parse",
    "A1.ruleStore.list",
    "A1.ruleStore.read",
    "A1.secretStore.list",
    "A1.secretStore.reveal",
    "A1.sessionFileStore.listSessions",
    "A1.sessionFileStore.listFolders",
    "A1.sessionFileStore.readSession",
    "A1.sessionFileStore.readSessionRow",
    "A1.sessionFileStore.listSubagents",
    "A1.sessionFileStore.readSubagent",
    "A1.sessionFileStore.readEntryWindow",
    "A1.sessionFileStore.readEntryWindows",
    "A1.sessionFileStore.readEntryOutput",
    "A1.sessionFileStore.listPaused",
    "A1.sessionFileStore.listContinuing",
    "A1.sessionFileStore.listUsagePauses",
    "A1.sessionFileStore.deleteSession",
    "A1.sessionPinStore.list",
    "A1.sessionPinStore.set",
    "A1.speechToText.settings",
    "A1.speechToText.setSettings",
    "A1.speechToText.test",
    "A1.speechToText.list",
    "A1.speechToText.audio",
    "A1.urlCatalog.list",
    "A1.urlCatalog.refresh",
    "A1.usageLimitStore.read",
    "A1.usageLimitStore.pace",
    "A1.usageLimitStore.history",
    "A1.workspaceFiles.list",
    "A1.workspaceFiles.stat",
    "A1.workspaceFiles.read",
    "A1.workspaceFiles.open",
    "A1.workspaceFiles.pages",
    "A1.workspaceFiles.readPages",
    "A1.workspaceFiles.archive",
    "A1.workspaceFiles.downloadLink",
    "A1.workspaceFiles.watch",
    "A1.workspaceState.read",
];

/// Whether a call whose answer the link lost is made again; `asked` is omp's method, for what a chat asks omp.
pub fn asked_again(port: &str, method: &str, asked: Option<&str>) -> bool {
    if port == "A0.chatSession" && method == "request" {
        return asked.is_some_and(|asked| {
            ["get_", "set_", "inspect_", "preview_"].iter().any(|reads| asked.starts_with(reads))
                || matches!(asked, "extension_completions" | "local_folder" | "assign_model_role" | "clear_model_role")
        });
    }
    AGAIN.iter().any(|call| call.strip_prefix(port).and_then(|rest| rest.strip_prefix('.')) == Some(method))
}

/// Whether this queues a task. It carries no id, so made again it would be there twice: the queue tells whether it came
/// (`queued_task`).
pub fn adds_task(port: &str, method: &str) -> bool {
    port == "A0.tasks" && method == "add"
}

/// How far this computer's clock may be off the server's.
const CLOCKS_APART_MS: f64 = 60_000.0;

/// The id of the task `asked` for (`A0.tasks.add`) at `at` (ms), if the queue (`listed`, `A0.tasks.list`) has it.
pub fn queued_task(listed: &Value, asked: &Value, at: f64) -> Option<String> {
    let task = listed["tasks"].as_array()?.iter().find(|task| {
        task["createdAt"].as_f64().is_some_and(|created| created >= at - CLOCKS_APART_MS)
            && task["text"].as_str() == asked["text"].as_str().map(str::trim)
            && alike(&task["target"], &asked["target"])
            && alike(&task["when"], &asked["when"])
    })?;
    task["id"].as_str().map(str::to_owned)
}

/// The same value: a number of a page's comes as `1.0`, the server's as `1`.
fn alike(one: &Value, other: &Value) -> bool {
    match (one, other) {
        (Value::Number(one), Value::Number(other)) => one.as_f64() == other.as_f64(),
        (Value::Object(one), Value::Object(other)) => {
            one.len() == other.len() && one.iter().all(|(key, value)| other.get(key).is_some_and(|same| alike(value, same)))
        }
        (Value::Array(one), Value::Array(other)) => {
            one.len() == other.len() && one.iter().zip(other).all(|(one, other)| alike(one, other))
        }
        _ => one == other,
    }
}

/// Whether one made again that finds nothing there (`not_found`) was done by the one whose answer was lost.
pub fn gone_is_done(port: &str, method: &str) -> bool {
    matches!((port, method), ("A0.agents", "remove") | ("A0.chatSession", "answer") | ("A0.runningChats", "stop") | ("A0.shares", "stop"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn what_reads_or_sets_goes_again_and_what_does_something_does_not() {
        assert!(asked_again("A0.tasks", "list", None));
        assert!(asked_again("A1.configStore", "write", None));
        assert!(!asked_again("A0.tasks", "add", None));
        assert!(!asked_again("A0.task", "s.list", None));
        assert!(asked_again("A0.chatSession", "request", Some("get_login_providers")));
        assert!(asked_again("A0.chatSession", "request", Some("local_folder")));
        assert!(!asked_again("A0.chatSession", "request", Some("prompt")));
        assert!(!asked_again("A0.chatSession", "request", None));
    }

    #[test]
    fn a_task_whose_answer_was_lost_is_looked_for_in_the_queue() {
        let listed = json!({ "tasks": [
            { "id": "old", "createdAt": 1_000, "text": "Look again", "target": { "kind": "chat", "threadId": "c" }, "when": { "kind": "at", "at": 5_000_000 } },
            { "id": "it", "createdAt": 2_000_000, "text": "Look again", "target": { "threadId": "c", "kind": "chat" }, "when": { "kind": "at", "at": 5_000_000 } },
        ] });
        let asked = |text: &str, at: f64| json!({ "text": text, "target": { "kind": "chat", "threadId": "c" }, "when": { "kind": "at", "at": at } });
        assert_eq!(queued_task(&listed, &asked(" Look again\n", 5_000_000.0), 2_030_000.0).as_deref(), Some("it"));
        assert_eq!(queued_task(&listed, &asked("Look again", 6_000_000.0), 2_030_000.0), None);
        assert_eq!(queued_task(&listed, &asked("Look", 5_000_000.0), 2_030_000.0), None);
        // One the same as this, queued long before it.
        assert_eq!(queued_task(&listed, &asked("Look again", 5_000_000.0), 9_000_000.0), None);
        assert!(adds_task("A0.tasks", "add") && !adds_task("A0.tasks", "list"));
    }
}
