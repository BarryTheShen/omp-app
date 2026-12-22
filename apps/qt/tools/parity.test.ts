// What one of the app's three clients (the web, the phone, the desktop app) can do and another cannot. Each lack has
// its reason here: a feature that reaches one of them and is forgotten on another fails this test, and so does a
// reason that no longer holds.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { APPS, type App, asked } from "./parity";

/** Calls the desktop app makes with the method in a variable: the file and the words in it that ask for it. */
const DESKTOP_ASKS: Readonly<Record<string, readonly [file: string, words: string]>> = {
  "A0.deviceAccess.history": ["qml/AccessPanel.qml", '"history", JSON.stringify({ machineId'],
  "A0.deviceAccess.off": ["qml/AccessPanel.qml", '"off", JSON.stringify({ machineId'],
  "A0.deviceAccess.remove": ["qml/AccessPanel.qml", '"remove", JSON.stringify({ machineId'],
  "A0.devices.allow": ["qml/DevicesSection.qml", 'devices.act("allow"'],
  "A0.devices.deny": ["qml/DevicesSection.qml", 'devices.act("deny"'],
  "A0.devices.remove": ["qml/DevicesSection.qml", 'devices.act("remove"'],
  "A0.devices.rename": ["qml/DevicesSection.qml", 'devices.act("rename"'],
  "A0.shares.share": ["src/session.rs", 'share_act(connection, qt, "share"'],
  "A0.shares.stop": ["src/session.rs", 'share_act(connection, qt, "stop"'],
  "A0.threads.answer": ["qml/ThreadAsk.qml", 'method: "answer"'],
  "A0.threads.image": ["src/session.rs", 'method == "image"'],
  "A0.threads.open": ["src/session.rs", 'method.as_str(), "open" | "message" | "answer"'],
  "A0.threads.search": ["qml/Workbench.qml", 'wb.call("search"'],
  "A0.threads.seen": ["qml/ThreadView.qml", 'bench.call("seen"'],
  "A0.threads.sendAnswers": ["qml/ThreadAsk.qml", 'method: "sendAnswers"'],
  "A0.threads.setTitle": ["qml/ThreadView.qml", 'threadEdit("setTitle"'],
  "A1.configStore.write": ["core/src/config.rs", '"write"'],
  "A1.mcpConfig.remove": ["qml/McpServers.qml", '"remove", { scope: gone.scope'],
  "A1.secretStore.remove": ["qml/SavedSecrets.qml", 'secrets.act("remove"'],
  "A1.workspaceFiles.downloadLink": ["core/src/download.rs", 'call("downloadLink"'],
  "omp save_model_preset": ["qml/ModelsDialog.qml", 'action + "_model_preset"'],
  "omp delete_model_preset": ["qml/ModelsDialog.qml", 'action + "_model_preset"'],
};

const OWN_NOTICES =
  "It shows the system's own notifications while it runs; the browser's push is for closed pages.";
const EMBEDDED =
  "Only a page inside another app (an editor, a notes app) has tools of that app to offer.";
const RESTS = "Only a page or a phone put away rests its link; a window out of view keeps its own.";
const LIGHT = "The light window it asks for has no thinking in it at all.";

/** Why a client does without something another has. */
const LACKS: Readonly<Record<string, Partial<Record<App, string>>>> = {
  "A0.app.appUpdateProgress": {
    phone: "Not built: the server's update shows as waiting, then done, without its progress.",
  },
  "A0.app.reportClientLog": {
    web: "A page has no log file; what it sees goes as events and traces.",
    phone: "What it sees goes as events and traces.",
  },
  "A0.app.reportClientTrace": {
    desktop: "It sends its own log's probe lines instead, which the server reads the same way.",
  },
  "A0.app.restLink": { desktop: RESTS },
  "A0.chatSession.firstPrompts": {
    phone:
      "Not built: a chat another device just started is called New chat until omp writes its file.",
  },
  "A0.chatSession.prepareNew": {
    phone: "Not built: a new chat's first message waits for its omp to start (about 2 s).",
  },
  "A0.push.devices": { phone: "The web lists every device; the phone has its own switches only." },
  "A0.push.key": {
    phone: "Its notifications come through Bark and Apple, not the browser's push.",
    desktop: OWN_NOTICES,
  },
  "A0.push.subscribe": {
    phone: "Its notifications come through Bark and Apple, not the browser's push.",
    desktop: OWN_NOTICES,
  },
  "A0.push.test": { desktop: OWN_NOTICES },
  "A0.shares.sharePage": {
    phone: "Not built: a page in the chat's folder is shared from a computer.",
  },
  "A0.shares.shareStats": { phone: "Not built: the statistics page is shared from a computer." },
  "A1.draftStore.get": {
    web: "A page reads its drafts with the chat's open.",
    phone: "It reads its drafts with the chat's open.",
  },
  "A1.sessionFileStore.listPaused": {
    phone: "The chat list's status says which are paused.",
  },
  "A1.sessionFileStore.readEntryWindows": {
    web: "Not built: a page keeps the chats it is not showing current one read at a time.",
    desktop: "Not built: a chat not on the screen is read when it is opened.",
  },
  "A1.sessionFileStore.readSessionRow": {
    phone: "It names an older chat from the search that found it.",
  },
  "A1.speechToText.audio": {
    phone: "Not built: a recording made on another device cannot be played back there.",
  },
  "A1.workspaceFiles.read": {
    web: "A page downloads a file over plain HTTP.",
    desktop: "It downloads a file over plain HTTP.",
  },
  "omp extension_completions": {
    desktop: "Not built: an extension's own command completes its name only, not its arguments.",
  },
  "omp set_host_tools": { desktop: EMBEDDED },
  "host.config-changed-only": {
    desktop: "It follows one scope's changes, one setting at a time.",
  },
  "host.link-rest": { desktop: RESTS },
  "host.moments": {
    desktop: "Not built: it tells what was slow and for how long, without the steps before it.",
  },
  "host.threads-since": {
    desktop: "Not built: a new link reads the whole list of threads again.",
  },
  "host.window-thinking-cut": { desktop: LIGHT },
  "host.windows-batch": {
    web: "Not built: a page keeps the chats it is not showing current one read at a time.",
    desktop: "Not built: a chat not on the screen is read when it is opened.",
  },
};

describe("what the web, the phone and the desktop app can each do", () => {
  const found = asked();
  const uses = new Map(found);
  for (const [name, [file, words]] of Object.entries(DESKTOP_ASKS)) {
    const used = uses.get(name);
    if (used !== undefined && readFileSync(`${import.meta.dir}/../${file}`, "utf8").includes(words))
      uses.set(name, { ...used, desktop: true });
  }

  test("one client lacks what another has only for a reason written here", () => {
    const unexplained = [...uses].flatMap(([name, used]) =>
      APPS.filter((app) => !used[app] && APPS.some((other) => used[other]))
        .filter((app) => LACKS[name]?.[app] === undefined)
        .map((app) => `${app}: ${name}`),
    );
    expect(unexplained).toEqual([]);
  });

  test("each reason is still needed", () => {
    const stale = Object.entries(LACKS).flatMap(([name, reasons]) =>
      (Object.keys(reasons) as App[])
        .filter((app) => {
          const used = uses.get(name);
          return used === undefined || used[app] || !APPS.some((other) => used[other]);
        })
        .map((app) => `${app}: ${name}`),
    );
    const moved = Object.entries(DESKTOP_ASKS)
      .filter(([name]) => found.get(name)?.desktop === true)
      .map(([name]) => `${name} is found without its words`);
    expect([...stale, ...moved]).toEqual([]);
  });
});
