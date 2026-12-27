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
  "A0.devices.allow": ["qml/DevicesSection.qml", '"allow", { requestId'],
  "A0.devices.deny": ["qml/DevicesSection.qml", '"deny", { requestId'],
  "A0.devices.remove": ["qml/DevicesSection.qml", '"remove", { deviceId'],
  "A0.devices.rename": ["qml/DevicesSection.qml", '"rename", { deviceId'],
  "A0.shares.share": ["qml/PortsPanel.qml", '"share", { port'],
  "A0.shares.stop": ["qml/PortsPanel.qml", '"stop", { id'],
  "A0.todos.move": ["qml/DashboardView.qml", 'editTodoNow("move"'],
  "A0.todos.remove": ["qml/DashboardView.qml", 'editTodoNow("remove"'],
  "A1.configStore.write": ["core/src/config.rs", '"write"'],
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
const ONE_AT_A_TIME =
  "The iPhone goes through the questions one at a time; here every thread's stand in the Workbench.";
const DRAWS_OFFICE = "iOS draws Word, PowerPoint and Excel files itself, from a copy on the phone.";
const LISTS_ARCHIVES = "It hands such a file to iOS's own viewer.";
const LIGHT = "The light window it asks for has no thinking in it at all.";

/** Why a client does without something another has. */
const LACKS: Readonly<Record<string, Partial<Record<App, string>>>> = {
  "A0.agents.setAtWork": { phone: "How many work at once is set on a computer." },
  "A0.app.reportClientLog": {
    web: "A page has no log file; what it sees goes as events and traces.",
    phone: "What it sees goes as events and traces.",
  },
  "A0.app.reportClientTrace": {
    desktop: "It sends its own log's probe lines instead, which the server reads the same way.",
  },
  "A0.app.restLink": { desktop: RESTS },
  "A0.threads.putAway": { web: ONE_AT_A_TIME, desktop: ONE_AT_A_TIME },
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
  "A1.draftStore.get": {
    web: "A page reads its drafts with the chat's open.",
    phone: "It reads its drafts with the chat's open.",
  },
  "A1.sessionFileStore.listPaused": {
    phone: "The chat list's status says which are paused.",
  },
  "A1.workspaceFiles.archive": { phone: LISTS_ARCHIVES },
  "A1.workspaceFiles.pages": { phone: DRAWS_OFFICE },
  "A1.workspaceFiles.readPages": { phone: DRAWS_OFFICE },
  "A1.workspaceFiles.read": {
    web: "A page downloads a file over plain HTTP.",
    desktop: "It downloads a file over plain HTTP.",
  },
  "omp set_host_tools": { desktop: EMBEDDED },
  "host.config-changed-only": {
    desktop: "It follows one scope's changes, one setting at a time.",
  },
  "host.file-archives": { phone: LISTS_ARCHIVES },
  "host.file-pages": { phone: DRAWS_OFFICE },
  "host.link-rest": { desktop: RESTS },
  "host.shown-codes": {
    web: "A page comes from the server it asks, so it is never newer than that one.",
  },
  "host.threads-waiting": {
    desktop:
      "It reads what waits where the questions are sorted (`host.question-types`), which came later.",
  },
  "host.window-thinking-cut": { desktop: LIGHT },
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
