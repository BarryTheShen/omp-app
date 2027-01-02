/**
 * Which calls a client makes again by itself when the link was lost before their answer. Nobody knows then whether the
 * server got the call, so it may be made twice only when that leaves the server as making it once does: it reads, or it
 * sets something to a given value. Until 2026-12-22 no call was, and on a line that drops out every list that was
 * loading at that moment showed "Connection to the app server closed" until the person opened it again.
 *
 * Every method of every port is in one of the two lists here (`test/again.test.ts`), so a new one is decided on.
 */
const AGAIN: Readonly<Record<string, readonly string[]>> = {
  "A0.agents": ["list", "read", "save", "remove", "give", "stopJob", "setAtWork"],
  "A0.app": [
    "serverInfo",
    "capabilities",
    "health",
    "debugReport",
    "usableModels",
    "ompUpdates",
    "setOmpUpdates",
    "appUpdates",
    "appUpdateProgress",
    "goesBackTo",
  ],
  "A0.broadcasts": ["list", "send", "takeBack"],
  "A0.browser": ["status", "setTarget", "show", "uses", "use", "showOwn", "extension"],
  "A0.chatSearch": ["state", "setSettings", "test", "search"],
  "A0.chatSession": [
    "rename",
    "openRequests",
    "uiState",
    "setSubagentSubscription",
    "setEventOptions",
    "pauseAll",
    "updateHold",
    "setUpdateHold",
    "chatHosts",
    "cancelContinue",
    "closeNotice",
    "setUsagePause",
    "usageRules",
    "setUsageRule",
    "removeUsageRule",
    "usageQueue",
    "orderUsageQueue",
    "usageActivity",
    "usageShares",
    "usageBudgets",
    "setUsageBudget",
    "usageRuleScopes",
    "setUsageRuleScope",
    "pauseProvider",
    "runningModels",
    "firstPrompts",
  ],
  "A0.deviceAccess": [
    "list",
    "history",
    "off",
    "work",
    "deny",
    "endJob",
    "phoneAdd",
    "phoneNumber",
    "phoneRemove",
  ],
  "A0.devices": [
    "list",
    "versions",
    "askedFrom",
    "rename",
    "allow",
    "deny",
    "shownCode",
    "answerCode",
    "hideCode",
    "vouched",
    "vouchFor",
  ],
  "A0.goOn": ["look", "begin", "cancel"],
  "A0.moments": ["summary", "recent"],
  "A0.persistentChats": ["list", "set", "allow", "takeRequests"],
  "A0.pictures": ["part"],
  "A0.push": ["key", "devices", "subscribe", "unsubscribe", "bark", "setBark", "removeBark"],
  "A0.questions": ["list"],
  "A0.runningChats": ["list"],
  "A0.shares": ["list", "open", "settings", "setSettings"],
  "A0.stats": ["summary", "chat"],
  "A0.status": ["read"],
  "A0.tasks": ["list", "update", "move", "remove", "putBack"],
  "A0.yourYes": ["read", "save"],
  "A0.threads": [
    "list",
    "read",
    "quotes",
    "glance",
    "readOpen",
    "image",
    "waiting",
    "putAway",
    "setQuestionType",
    "stopQuestionClock",
    "answer",
    "sendAnswers",
    "setState",
    "setKind",
    "setTitle",
    "setTags",
    "search",
    "setOwner",
    "share",
    "seen",
    "setPinned",
    "setMainChat",
  ],
  "A0.todos": ["list", "update", "remove", "history", "mirror", "setMirror"],
  "A0.wakeUps": ["list", "set", "remove"],
  "A0.watches": ["list", "stop"],
  "A1.appLookStore": ["read", "set"],
  "A1.attachmentStore": ["get", "list"],
  "A1.checkpointStore": ["list", "diff", "planRestore"],
  "A1.configStore": ["read", "list", "write", "unset"],
  "A1.draftStore": ["get"],
  "A1.extensionCatalog": ["list", "reload"],
  "A1.fileSearch": ["search"],
  "A1.gitState": ["read"],
  "A1.githubRefs": ["search", "currentPullRequest"],
  "A1.hostMetadata": ["read"],
  "A1.mcpCommands": ["servers", "prompts", "resources", "help"],
  "A1.mcpConfig": ["servers", "setEnabled"],
  "A1.memoryStore": ["list", "get"],
  "A1.modelPreferenceStore": ["read", "set"],
  "A1.newChatStore": ["read", "set"],
  "A1.ompCommandGateway": ["tools", "backgroundJobStops"],
  "A1.pasteFileStore": ["save", "saveFile", "folder"],
  "A1.planDocumentStore": ["load"],
  "A1.providerAccountStore": ["listProviders", "listAccounts", "pin"],
  "A1.providerError": ["parse"],
  "A1.ruleStore": ["list", "read"],
  "A1.secretStore": ["list", "reveal"],
  "A1.sessionFileStore": [
    "listSessions",
    "named",
    "listFolders",
    "readSession",
    "readSessionRow",
    "listSubagents",
    "readSubagent",
    "readEntryWindow",
    "readEntryWindows",
    "readEntryOutput",
    "listPaused",
    "listContinuing",
    "listUsagePauses",
    "deleteSession",
  ],
  "A1.sessionPinStore": ["list", "set"],
  "A1.speechToText": ["settings", "setSettings", "test", "list", "audio"],
  "A1.urlCatalog": ["list", "refresh"],
  "A1.usageLimitStore": ["read", "others", "pace", "history"],
  "A1.workspaceFiles": [
    "list",
    "stat",
    "read",
    "open",
    "pages",
    "readPages",
    "archive",
    "pictureSizes",
    "downloadLink",
    "watch",
  ],
  "A1.workspaceState": ["read"],
};

/** Made again too, and one that finds nothing there any more was done by the one before it: these answer nothing. */
const GONE_IS_DONE: ReadonlySet<string> = new Set([
  "A0.chatSession.answer",
  "A0.runningChats.stop",
  "A0.shares.stop",
]);

/** Of what a chat asks omp (`A0.chatSession.request`), made again too: what reads, and what sets something. */
const CHAT_AGAIN =
  /^(?:(?:get|set|inspect|preview)_|extension_completions$|local_folder$|live_events$|assign_model_role$|clear_model_role$|use_role_model$)/;

const PAST_WITH_LINK: readonly string[] = [
  "A0.app.reportClientError",
  "A0.app.reportClientTrace",
  "A0.app.reportClientLog",
  "A0.app.reportTimes",
  "A0.app.reportEvents",
  "A0.app.reportShown",
  "A0.app.reportRead",
  "A0.app.restLink",
  "A0.browser.view",
  "A0.chatSession.close",
];

/** The calls made once, by why: the person, or what sent them, decides what a lost answer means. */
const ONCE: readonly { readonly why: string; readonly calls: readonly string[] }[] = [
  {
    why: "What it sends carries an id of its own and goes again with it (the apps' `sendOnce`): the server takes it once.",
    calls: ["A0.chatSession.request", "A0.threads.open", "A0.threads.message"],
  },
  {
    why: "It makes something new or does something each time: twice would leave two, or do it twice.",
    calls: [
      "A0.browser.start",
      "A0.browser.open",
      "A0.browser.go",
      "A0.browser.input",
      "A0.app.updateApp",
      "A0.app.requestOmpUpdate",
      "A0.chatSession.restart",
      "A0.chatSession.continueHeld",
      "A0.chatSession.skipHeld",
      "A0.deviceAccess.phoneAllow",
      "A0.devices.newCode",
      "A0.devices.showCode",
      "A0.push.test",
      "A0.push.send",
      "A0.shares.share",
      "A0.shares.sharePage",
      "A0.shares.shareStats",
      "A0.tasks.add",
      "A0.tasks.sendNow",
      "A0.todos.add",
      "A0.todos.move",
      "A0.todos.undo",
      "A1.attachmentStore.put",
      "A1.checkpointStore.snapshot",
      "A1.checkpointStore.restore",
      "A1.mcpCommands.action",
      "A1.ompCommandGateway.run",
      "A1.ompCommandGateway.modeChange",
      "A1.planDocumentStore.export",
      "A1.providerAccountStore.resetUsage",
      "A1.sessionImport.import",
      "A1.workspaceFiles.beginWrite",
      "A1.workspaceFiles.writeChunk",
      "A1.workspaceFiles.commit",
      "A1.workspaceFiles.createDirectory",
      "A1.workspaceFiles.move",
      "A1.workspaceFiles.restore",
    ],
  },
  {
    why: "It takes something away: the second time it is gone, and the answer would say that it was not there.",
    calls: [
      "A0.browser.close",
      "A0.deviceAccess.remove",
      "A0.devices.remove",
      "A1.attachmentStore.delete",
      "A1.mcpConfig.remove",
      "A1.memoryStore.delete",
      "A1.memoryStore.clear",
      "A1.ompCommandGateway.sessionDelete",
      "A1.providerAccountStore.logout",
      "A1.ruleStore.delete",
      "A1.secretStore.remove",
      "A1.workspaceFiles.trash",
    ],
  },
  {
    why: "It is a change to a text somebody else may have changed since: its editor asks the person.",
    calls: [
      "A1.mcpConfig.save",
      "A1.memoryStore.write",
      "A1.planDocumentStore.save",
      "A1.ruleStore.write",
      "A1.secretStore.add",
    ],
  },
  {
    why: "What makes it has its own tries, with what it knows by then (`drafts.ts`, `openFailure.ts`, the recorder).",
    calls: [
      "A0.chatSession.open",
      "A0.chatSession.prepareNew",
      "A0.chatSession.subscribe",
      "A1.draftStore.save",
      "A1.draftStore.clear",
      "A1.speechToText.putPiece",
      "A1.speechToText.finish",
      "A1.speechToText.retry",
      "A1.speechToText.discard",
    ],
  },
  {
    why: "It is about this one link, or a report that the next one carries: a lost one is past.",
    calls: PAST_WITH_LINK,
  },
];

const again: ReadonlySet<string> = new Set([
  ...Object.entries(AGAIN).flatMap(([port, methods]) =>
    methods.map((method) => `${port}.${method}`),
  ),
  ...GONE_IS_DONE,
]);

/** Whether a call whose answer the link lost is made again by itself; `args` tell what a chat asks. */
export function askedAgain(port: string, method: string, args?: unknown): boolean {
  if (port !== "A0.chatSession" || method !== "request") return again.has(`${port}.${method}`);
  const asked = (args as { readonly method?: unknown } | undefined)?.method;
  return typeof asked === "string" && CHAT_AGAIN.test(asked);
}

/** Whether one made again that finds nothing there (`not_found`) was done by the one whose answer was lost. */
export const goneIsDone = (port: string, method: string): boolean =>
  GONE_IS_DONE.has(`${port}.${method}`);

const past: ReadonlySet<string> = new Set(PAST_WITH_LINK);

/** Whether a call is over with the link it was made on: nobody waits for its answer, and nobody misses it. */
export const isPastWithLink = (port: string, method: string): boolean =>
  past.has(`${port}.${method}`);

/** Both lists, for the test that every method is in one of them. */
export const CALLS_BY_TRIES = { again: [...again], once: ONCE };
