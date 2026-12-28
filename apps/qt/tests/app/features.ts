import { join } from "node:path";
import { NAME } from "./called";
import type { Desktop, Item, Which } from "./desktop";
import {
  chatRow,
  FIRST,
  front,
  LONG_TURN,
  type OverLine,
  railButton,
  saidOnServer,
  THREAD,
  writtenOnServer,
} from "./line";
import { until } from "./server";

/** Something a person opens: the web suite's list (`apps/web/bad-lines/features.ts`), done in this app. */
export interface Feature {
  readonly name: string;
  /** What has to be so first, and is not timed. */
  before?(world: OverLine): Promise<void>;
  act(world: OverLine): Promise<void>;
  /** The app shows that it took it. */
  reacts(world: OverLine): Promise<boolean>;
  /** Its content stands there. */
  done(world: OverLine): Promise<boolean>;
  /** Puts things back, so it can be done again. */
  back(world: OverLine): Promise<void>;
}

const there = async (app: Desktop, which: Which): Promise<boolean> =>
  (await app.all(which)).length > 0;
const stands = async (app: Desktop, part: Which, words: RegExp): Promise<boolean> =>
  words.test((await app.words(part)) ?? "");

/** A part that opens, shows `words`, and closes again. */
function opens(
  name: string,
  part: Which,
  words: RegExp,
  act: (app: Desktop) => Promise<void> | void,
  back: (app: Desktop) => Promise<void> | void = (app) => app.key("Escape"),
): Feature {
  return {
    name,
    act: async ({ app }) => act(app),
    reacts: ({ app }) => there(app, part),
    done: ({ app }) => stands(app, part, words),
    back: async ({ app }) => {
      await back(app);
      await app.gone(part);
    },
  };
}

const PANEL: Which = { id: "side-panel" };
/** A side panel: its button opens it and closes it. */
const sidePanel = (name: string, words: RegExp): Feature =>
  opens(
    `${name} panel`,
    PANEL,
    words,
    (app) => app.press(railButton(name)),
    (app) => app.press(railButton(name)),
  );

const PANELS: readonly Feature[] = [
  sidePanel("Usage", /This chat[\s\S]*Tokens/),
  sidePanel("Subagents", /No subagents in this chat yet/),
  sidePanel("Progress", /Goal[\s\S]*Todos/),
  sidePanel("Jobs", /No background jobs/),
  sidePanel("Workbench", new RegExp(THREAD)),
  sidePanel("Questions", /./),
  sidePanel("Files", /README\.md/),
  sidePanel("Ports", /./),
  sidePanel("Browser", /Chats use/),
  sidePanel("Agent access", /./),
];

/** The popup over everything else. */
const POPUP: Which = { kind: "PopupItem", top: true };
/** The box of the chat done in. */
export async function boxOf(app: Desktop): Promise<Item> {
  const all = await app.all({ name: "Message", kind: "TextArea" });
  const right = all.sort((a, b) => b.x - a.x)[0];
  if (right === undefined) throw new Error("no message box");
  return right;
}
const inFront = async (app: Desktop, which: Which): Promise<Which> => {
  const chat = await front(app);
  return { ...which, in: { x: chat.x, y: 0, w: chat.w, h: 10_000 } };
};
const typed = (words: string) => async (app: Desktop) => {
  await app.press(await boxOf(app));
  app.type(words);
};
const untyped = (app: Desktop): void => {
  app.key("Escape", "ctrl+a", "BackSpace");
};

const MENUS: readonly Feature[] = [
  opens("Model menu", POPUP, /Fake Model/, async (app) =>
    app.press(await inFront(app, { id: "model" })),
  ),
  opens("Thinking menu", POPUP, /low|medium|high/i, async (app) =>
    app.press(await inFront(app, { id: "thinking" })),
  ),
  opens("Commands menu (/)", { kind: "ComposerMenu", top: true }, /\/\w+/, typed("/"), untyped),
  opens("Files menu (@)", { kind: "ComposerMenu", top: true }, /README\.md/, typed("@"), untyped),
  opens("Palette", { id: "Palette" }, /Commands[\s\S]*New chat/, (app) => app.key("ctrl+k")),
  opens("Folder menu", POPUP, /folder/, (app) => app.press({ id: "folder" })),
  opens("Inbox", POPUP, /Inbox/, (app) => app.press({ id: "inbox-button" })),
  opens("What's new", { id: "WhatsNewDialog" }, /./, (app) =>
    app.press({ id: "whats-new-button" }),
  ),
];

const SHEET: Which = { id: "settings-sheet" };
const openSettings = (app: Desktop): Promise<void> => app.press({ id: "settings", top: true });
/** What the settings' page in front shows, right of the list of pages. */
async function settingsPage(app: Desktop): Promise<string> {
  const sheet = (await app.all(SHEET))[0];
  if (sheet === undefined) return "";
  const right = { ...sheet, x: sheet.x + 215, w: sheet.w - 215 };
  const items = (await app.all({ in: right })).flatMap((item) => item.text?.trim() || []);
  // omp's MCP servers may hold a key in their settings: the app keeps none of them for its next start, and says so.
  const waits = /^(?:Reading|Loading|Looking|Checking)\b(?!.*MCP servers).*…$/;
  return items.some((one) => waits.test(one)) ? "" : items.join("\n");
}
const settingsTab = (tab: string): Feature => ({
  name: `Settings, ${tab}`,
  before: async ({ app }) => {
    await openSettings(app);
    await app.one(SHEET);
    await until("the App page", async () => /Theme/.test(await settingsPage(app)));
  },
  act: ({ app }) => app.press({ kind: "ItemDelegate", name: new RegExp(`^${tab}(?:,|$)`) }),
  reacts: async ({ app }) => {
    const row = (await app.all({ kind: "ItemDelegate", name: new RegExp(`^${tab}(?:,|$)`) }))[0];
    return (
      row !== undefined &&
      !/Theme[\s\S]*This server runs|This server runs[\s\S]*Theme/.test(await settingsPage(app))
    );
  },
  done: async ({ app }) => (await settingsPage(app)).length > 40,
  back: async ({ app }) => {
    app.key("Escape");
    await app.gone(SHEET);
  },
});

const SETTINGS: readonly Feature[] = [
  opens(
    "Settings",
    SHEET,
    new RegExp(
      `This server runs (?:${NAME}|a development build)[\\s\\S]*Theme|Theme[\\s\\S]*This server runs`,
    ),
    openSettings,
  ),
  ...[
    "Appearance",
    "Model",
    "Interaction",
    "Context",
    "Memory",
    "Files",
    "Shell",
    "Tools",
    "Tasks",
    "Providers",
  ].map(settingsTab),
];

const DASHBOARD_AREA: Which = { id: "dashboard" };
const dashboardPart = (title: string, words: RegExp): Feature =>
  opens(
    `Dashboard, ${title}`,
    DASHBOARD_AREA,
    words,
    (app) => app.key("ctrl+shift+d"),
    (app) => app.key("alt+Left"),
  );
const DASHBOARD: readonly Feature[] = [
  dashboardPart("Overview", /Spent in 24 hours[\s\S]*Chats running/),
  dashboardPart("Briefing", /Briefing/),
  dashboardPart("Workbench", new RegExp(THREAD)),
  dashboardPart("Chats", new RegExp(FIRST)),
  ...(
    [
      ["Workbench", new RegExp(THREAD)],
      ["Chats", new RegExp(FIRST)],
      ["Tasks", /./],
      ["Usage", /./],
      ["Statistics", /./],
      ["Speed", /./],
      ["To do", /./],
    ] as const
  ).map(
    ([tab, words]): Feature => ({
      name: `Dashboard tab, ${tab}`,
      before: async ({ app }) => {
        app.key("ctrl+shift+d");
        await until(
          "the dashboard",
          async () => /Chats running/.test((await app.words(DASHBOARD_AREA)) ?? ""),
          60_000,
        );
      },
      act: async ({ app }) =>
        app.press({ text: tab, kind: "Label", in: await app.one(DASHBOARD_AREA), at: 0 }),
      // The overview is gone, whatever stands there meanwhile ("Reading…").
      reacts: async ({ app }) => (await app.all({ text: "Spent in 7 days" })).length === 0,
      done: async ({ app }) => {
        const shown = (await app.words(DASHBOARD_AREA)) ?? "";
        return shown.split("\n").length > 10 && !/Spent in 7 days/.test(shown) && words.test(shown);
      },
      back: async ({ app }) => {
        app.key("alt+Left");
        await app.gone(DASHBOARD_AREA);
      },
    }),
  ),
];

/** The chat everything is done in, in front again, at its end: its first words may be far up by then. */
export async function first(app: Desktop): Promise<void> {
  const shown = async (): Promise<boolean> =>
    (await app.all(chatRow(FIRST))).some((row) => row.selected === true) &&
    (await app.all({ kind: "Rich", in: await front(app) })).length > 0;
  // A row that comes into the list just then moves the others down under the pointer: pressed again, as a person does.
  await until(
    "the first chat",
    async () => {
      await app.press(chatRow(FIRST));
      return until("it in front", shown, 8_000).catch(() => false);
    },
    60_000,
  );
}
/** A chat's row, as the chat list shows the one in front. */
const chat = (name: string, words: RegExp): Feature => ({
  name: `Open the chat "${name}"`,
  act: ({ app }) => app.press(chatRow(name)),
  reacts: async ({ app }) => {
    const shown = await front(app);
    return (
      (await app.all({ text: name, in: { x: shown.x, y: 0, w: shown.w, h: 60 } })).length > 0 ||
      (await app.all({ kind: "Rich", in: shown })).some((item) => words.test(item.text ?? ""))
    );
  },
  done: async ({ app }) => {
    const shown = await front(app);
    return (await app.all({ kind: "Rich", in: shown })).some((item) => words.test(item.text ?? ""));
  },
  back: ({ app }) => first(app),
});

const CHATS: readonly Feature[] = [
  chat("Run the long job", new RegExp(`All ${LONG_TURN} steps are done`)),
  chat("Seeded chat 30", /Reply of seeded chat 30/),
  {
    name: "New chat",
    act: async ({ app }) => app.key("ctrl+o"),
    reacts: async ({ app }) => (await app.all({ kind: "Rich", text: "hello" })).length === 0,
    done: async ({ app }) =>
      (await there(app, { text: "What are we working on?" })) && (await boxOf(app)).focus === true,
    back: ({ app }) => first(app),
  },
];

/** Back from a thread to the list. */
const BACK: Which = { kind: "PanelButton", name: "Threads" };
/** The thread open in the Workbench. */
const threadBox: Which = { name: "Write in the thread", kind: "TextArea" };
const THREADS: readonly Feature[] = [
  {
    name: "Open a thread",
    before: async ({ app }) => {
      if (!(await there(app, PANEL))) await app.press(railButton("Workbench"));
      await app.one({ kind: "ThreadRow", name: new RegExp(THREAD) }, 30_000).catch(() => undefined);
    },
    act: ({ app }) => app.press({ kind: "ThreadRow", name: new RegExp(THREAD) }),
    reacts: ({ app }) => there(app, threadBox),
    done: ({ app }) => stands(app, PANEL, /opened/),
    back: async ({ app }) => {
      await app.press(BACK);
      await app.gone(threadBox);
      await app.press(railButton("Workbench"));
    },
  },
];

/** Everything a person opens. */
export const OPENED: Readonly<Record<string, readonly Feature[]>> = {
  "side panels": PANELS,
  menus: MENUS,
  settings: SETTINGS,
  dashboard: DASHBOARD,
  chats: [...CHATS, ...THREADS],
};

/** Something a person sends or changes: the box is free and it shows at once, and it arrives exactly once. */
export interface Sent {
  readonly name: string;
  before?(world: OverLine, text: string): Promise<void>;
  act(world: OverLine, text: string): Promise<void>;
  reacts(world: OverLine, text: string): Promise<boolean>;
  done(world: OverLine, text: string): Promise<boolean>;
  /** How many of it the server has. */
  arrived(world: OverLine, text: string): number | Promise<number>;
  after?(world: OverLine): Promise<void>;
}

const write = async (app: Desktop, text: string): Promise<void> => {
  await app.press(await boxOf(app));
  app.type(text);
  await until("the words in the box", async () => (await boxOf(app)).text === text);
  app.key("Return");
};
const said = async (app: Desktop, text: string): Promise<boolean> =>
  (await boxOf(app)).text === "" && (await there(app, { kind: "Rich", text }));
const answered = async (app: Desktop, text: string): Promise<boolean> => {
  // As they stand on the screen: a row made anew comes last among the window's items, wherever it stands.
  const rows = (await app.all({ kind: "Rich", in: await front(app) }))
    .sort((one, other) => one.y - other.y)
    .map((item) => item.text ?? "");
  const at = rows.lastIndexOf(text);
  return at !== -1 && rows.slice(at + 1).includes("pong");
};
export const STOP: Which = { name: "Stop", id: "send-button" };

/** Holds a picture copied at `size` in the chat's box. */
export async function attach({ app, server }: OverLine, size?: string): Promise<void> {
  await app.copyPicture(server.root, size);
  await app.press(await boxOf(app));
  app.key("ctrl+v");
  await until(
    "the picture in the box",
    async () => /Image/i.test((await boxOf(app)).text ?? ""),
    20_000,
  );
}

const withPicture: Omit<Sent, "name"> = {
  act: async ({ app }, text) => {
    app.key("ctrl+End");
    app.type(` ${text}`);
    await until("the words in the box", async () => ((await boxOf(app)).text ?? "").includes(text));
    app.key("Return");
  },
  reacts: async ({ app }, text) =>
    (await boxOf(app)).text === "" && (await there(app, { kind: "Rich", text: new RegExp(text) })),
  done: async ({ app }, text) => {
    const rows = (await app.all({ kind: "Rich", in: await front(app) })).map(
      (item) => item.text ?? "",
    );
    const at = rows.findLastIndex((row) => row.includes(text));
    return at !== -1 && rows.slice(at + 1).includes("pong");
  },
  arrived: ({ server }, text) => saidOnServer(server, text),
};

export const SENT: readonly Sent[] = [
  {
    name: "Send a message",
    act: ({ app }, text) => write(app, text),
    reacts: ({ app }, text) => said(app, text),
    done: ({ app }, text) => answered(app, text),
    arrived: ({ server }, text) => saidOnServer(server, text),
  },
  {
    name: "Send right after a restart",
    before: async ({ app }) => {
      await app.quit();
      await app.start();
      await until("the kept chat", () => there(app, { kind: "Rich", text: "hello" }), 60_000);
    },
    act: ({ app }, text) => write(app, text),
    reacts: ({ app }, text) => said(app, text),
    done: ({ app }, text) => answered(app, text),
    arrived: ({ server }, text) => saidOnServer(server, text),
  },
  {
    name: "Send a picture with it",
    before: (over) => attach(over),
    ...withPicture,
  },
  {
    // 300 KB: 10 s on the evening line, had it not gone up while the person writes.
    name: "Send a big picture once it is up",
    before: async (over) => {
      const before = over.line.bytes.up;
      await attach(over, "416x240");
      // It goes as base64.
      const all = (Bun.file(join(over.server.root, "copied.png")).size * 4) / 3;
      await until("the picture's way up", () => over.line.bytes.up > before + all, 90_000);
      await Bun.sleep(3_000);
    },
    ...withPicture,
  },
  {
    name: "Send while omp works",
    before: async ({ app }) => {
      await write(app, "stream_steady");
      await app.one(STOP, 60_000);
    },
    act: ({ app }, text) => write(app, text),
    reacts: async ({ app }, text) => (await boxOf(app)).text === "" && (await there(app, { text })),
    // omp has it: it waits over the box, not on its way there any more, or is in the chat.
    done: async ({ app }, text) =>
      (await there(app, { id: "queued", name: text })) ||
      (await there(app, { kind: "Rich", text })),
    arrived: async ({ app }, text) => (await app.all({ text, kind: /Label|Rich/ })).length,
    after: async ({ app }) => {
      if (await there(app, STOP)) await app.press(STOP);
      await app.gone(STOP, 120_000);
      // What Stop took out of the queue is in the box again.
      await until("the words back in the box", async () => (await boxOf(app)).text !== "", 15_000);
      await app.press(await boxOf(app));
      app.key("ctrl+a", "BackSpace");
    },
  },
  {
    name: "First message of a new chat",
    before: async ({ app }) => {
      app.key("ctrl+o");
      await app.one({ text: "What are we working on?" }, 60_000);
    },
    act: ({ app }, text) => write(app, text),
    reacts: ({ app }, text) => said(app, text),
    done: ({ app }, text) => answered(app, text),
    arrived: ({ server }, text) => saidOnServer(server, text),
    after: ({ app }) => first(app),
  },
  {
    name: "Stop a reply",
    before: async ({ app }) => {
      await write(app, "stream_steady");
      await app.one(STOP, 60_000);
    },
    act: ({ app }) => app.press(STOP),
    reacts: async ({ app }) =>
      (await there(app, { text: /^Stopping/ })) || !(await there(app, STOP)),
    done: async ({ app }) => !(await there(app, STOP)),
    arrived: () => 1,
  },
  {
    name: "Rename a chat",
    before: async ({ app }) => {
      await app.press({ kind: "ChatListRow", name: /^Seeded chat/, at: 0 }, { button: 3 });
      await app.press({ says: "Rename", top: true });
      await app.one({ name: "Rename", kind: /Field|TextInput/ });
    },
    act: async ({ app }, text) => {
      app.key("ctrl+a");
      app.type(text);
      app.key("Return");
    },
    reacts: ({ app }, text) => there(app, chatRow(text)),
    done: async ({ server }, text) => titleOnServer(server.root, text),
    arrived: () => 1,
  },
  {
    name: "Send a new thread",
    before: async ({ app }) => {
      if (!(await there(app, PANEL))) await app.press(railButton("Workbench"));
      if (await there(app, threadBox)) await app.press(BACK);
    },
    act: async ({ app }, text) => {
      await app.press({ kind: "TextArea", name: /Workbench/ });
      app.key("ctrl+a");
      app.type(text);
      app.key("Return");
    },
    reacts: async ({ app }, text) => there(app, { text, in: await app.one(PANEL) }),
    done: async ({ server, app }, text) =>
      writtenOnServer(server, text) > 0 && !/Sending…/.test((await app.words(PANEL)) ?? ""),
    arrived: ({ server }, text) => writtenOnServer(server, text),
  },
  {
    name: "Write in a thread",
    before: async ({ app }) => {
      if (!(await there(app, PANEL))) await app.press(railButton("Workbench"));
      if (await there(app, threadBox)) await app.press(BACK);
      await app.press({ kind: "ThreadRow", name: new RegExp(THREAD) });
      await app.one(threadBox);
    },
    act: async ({ app }, text) => {
      await app.press(threadBox);
      app.type(text);
      app.key("Return");
    },
    reacts: async ({ app }, text) =>
      (await app.one(threadBox)).text === "" &&
      (await there(app, { text, in: await app.one(PANEL) })),
    done: async ({ server }, text) => writtenOnServer(server, text) > 0,
    arrived: ({ server }, text) => writtenOnServer(server, text),
  },
];

/** Whether a chat has this name on the server. */
function titleOnServer(root: string, title: string): boolean {
  const { spawnSync } = require("node:child_process") as typeof import("node:child_process");
  return spawnSync("grep", ["-rqF", title, `${root}/agent`, `${root}/data`]).status === 0;
}
