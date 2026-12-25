import { expect } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Desktop, Item, Which } from "./desktop";
import { railButton } from "./line";
import { until } from "./server";
import { world } from "./world";

/** Several windows beside each other and several workspaces: what is done acts on the chat you are in, and all come back. */
const check = world({
  size: [1600, 900],
  server: {
    files: { "README.md": "# Read me\n", "reports/report.md": "# The report\n\nWords to read.\n" },
  },
});

const said = (app: Desktop, text: string): Promise<Item[]> => app.all({ kind: "Rich", text });
const row = (name: string) => ({ kind: "ChatListRow", name: new RegExp(`^${name}`) });
const PANEL = { id: "side-panel" };
const THREADS = { kind: "PanelButton", name: "Threads" };

/** A new chat named after its first words, with a thread of its own. */
async function chatWithThread(app: Desktop, words: string, thread: string): Promise<void> {
  await app.newChat();
  await app.say(words);
  await app.one({ kind: "Rich", text: "pong" }, 20_000);
  await app.press(railButton("Workbench"));
  await app.press({ kind: "TextArea", name: "Message the Workbench" });
  app.type(thread);
  app.key("Return");
  await app.one({ kind: "TextArea", name: "Write in the thread" });
  await app.settle();
  await app.press(THREADS);
  await app.press(railButton("Workbench"));
  await app.gone(PANEL);
  // The fake model gives every chat the same name: these are told apart by theirs.
  await app.press({ kind: "ChatListRow", at: 0 }, { button: 3 });
  await app.press({ says: "Rename", top: true });
  await app.settle();
  app.key("ctrl+a");
  app.type(words);
  app.key("Return");
  await app.one(row(words));
}

check("two chats in two windows", async ({ app }) => {
  await chatWithThread(app, "chat one", "thread of one");
  await chatWithThread(app, "chat two", "thread of two");
  // One window shows each chat: the second's goes, for the window made below.
  app.key("ctrl+shift+w");
  await app.press(row("chat one"));
  await app.one({ kind: "Rich", text: "chat one" });
  app.key("ctrl+shift+o");
  await app.one({ text: /^Start a new chat, or open one/ });
  await app.press(row("chat two"));
  await until(
    "both chats",
    async () =>
      (await said(app, "chat one")).length === 1 && (await said(app, "chat two")).length === 1,
  );
});

/** Goes into the window that shows `words`, by its transcript. */
async function into(app: Desktop, words: string): Promise<void> {
  const at = (await said(app, words))[0];
  if (at === undefined) throw new Error(`no window shows ${words}`);
  await app.press({ ...at, x: at.x - 60, w: 20, y: at.y + 60 });
  await app.settle();
}

check("the Workbench shows the threads of the chat you are in", async ({ app }) => {
  await app.press(railButton("Workbench"));
  // It takes its room from the chats: where one stood before, the other is.
  await app.one(PANEL);
  await app.settle();
  for (const which of ["one", "two", "one"]) {
    await into(app, `chat ${which}`);
    await app.one({ kind: "ThreadRow", name: new RegExp(`^thread of ${which}`) });
    expect((await app.all({ kind: "ThreadRow" })).length).toBe(1);
  }
  await app.press(railButton("Workbench"));
});

check("the palette acts on the chat you are in", async ({ app }) => {
  await into(app, "chat two");
  app.key("ctrl+k");
  app.type("Pause this chat");
  await app.one({ text: "Pause this chat", in: await app.one({ id: "Palette" }) });
  app.key("Return");
  await until("chat two to pause", async () => {
    const box = (await app.all({ name: "Message", kind: "TextArea" })).sort((a, b) => a.x - b.x);
    const items = await app.see();
    const near = (one: Item | undefined): string =>
      items
        .filter(
          (item) =>
            one !== undefined &&
            item.x >= one.x - 60 &&
            item.x < one.x + one.w &&
            item.text !== undefined,
        )
        .map((item) => item.text)
        .join(" ");
    return /[Pp]aused/.test(near(box[1])) && !/[Pp]aused/.test(near(box[0]));
  });
  await into(app, "chat two");
  app.key("ctrl+k");
  app.type("Resume this chat");
  await app.one({ text: "Resume this chat" });
  app.key("Return");
  await app.gone({ text: /^[Pp]aused/ });
});

check("after a start both windows are there with their chats, at once", async ({ app }) => {
  await app.quit();
  await app.start({ settled: false });
  await until(
    "both chats",
    async () =>
      (await said(app, "chat one")).length === 1 && (await said(app, "chat two")).length === 1,
  );
  expect(Date.now() - app.began).toBeLessThan(2_500);
  await app.settle();
  const [one, two] = [(await said(app, "chat one"))[0], (await said(app, "chat two"))[0]];
  expect((one as Item).x).toBeLessThan((two as Item).x);
});

check(
  "closing a window leaves the other; the dashboard's goes with its workspace",
  async ({ app }) => {
    await into(app, "chat two");
    app.key("ctrl+shift+w");
    await until("one window", async () => (await said(app, "chat two")).length === 0);
    expect((await said(app, "chat one")).length).toBe(1);
    app.key("ctrl+shift+d");
    await app.one({ id: "dashboard" });
    await app.settle();
    app.key("ctrl+shift+w");
    await app.gone({ id: "dashboard" });
    await app.one({ kind: "Rich", text: "chat one" });
  },
);

check("a file a chat names opens beside it, in whichever window", async ({ app }) => {
  app.key("ctrl+shift+o");
  await app.one({ text: /^Start a new chat, or open one/ });
  await app.press(row("chat two"));
  await app.one({ kind: "Rich", text: "chat two" });
  for (const which of ["two", "one"]) {
    await into(app, `chat ${which}`);
    const boxes = (await app.all({ name: "Message", kind: "TextArea" })).sort((a, b) => a.x - b.x);
    const box = boxes[which === "one" ? 0 : 1] as Item;
    await app.press(box);
    app.type("file_links");
    app.key("Return");
    const link = await until(
      "the reply's links",
      async () =>
        (await app.all({ kind: "Rich", text: /^Full report/ })).find(
          (each) => each.x >= box.x - 40 && each.x < box.x + box.w,
        ),
      20_000,
    );
    await app.settle();
    // Its first words are the link to the report.
    await app.press({ ...link, x: link.x + 8, w: 40, h: 18 });
    const panel = await app.one(PANEL);
    await app.one({ text: /Words to read/, in: panel });
    app.key("Escape");
    await app.press({ name: /^Close/, in: await app.one(PANEL), at: -1 }).catch(() => undefined);
    await app.gone(PANEL);
  }
});

check(
  "New chat in a window while the line is away, then its chat of before: a click opens that one",
  async ({ app, server }) => {
    const front = async (): Promise<void> => {
      await app.press({ name: "Message", kind: "TextArea", at: -1 });
      await app.settle();
    };
    if ((await app.all({ name: "Message", kind: "TextArea" })).length < 2) {
      app.key("ctrl+shift+o");
      await app.one({ text: /^Start a new chat, or open one/ });
      await app.press(row("chat two"));
      await app.one({ kind: "Rich", text: "chat two" });
    }
    await front();
    await server.halt("SIGKILL");
    await app.one({ name: /Connection: (?:Reconnecting|Disconnected)/ }, 20_000);
    app.key("ctrl+o");
    await app.one({ text: "What are we working on?" });
    await app.gone({ kind: "Rich", text: "chat two" });
    await server.run();
    await app.one({ name: /Connection: Connected/ }, 40_000);
    await Bun.sleep(2_000);
    await app.press(row("chat two"));
    await app.one({ kind: "Rich", text: "chat two" }, 20_000);
  },
  120_000,
);

check(
  "a chat of another folder in the second window has that folder's files",
  async ({ app, server }) => {
    const choose = async (path: string): Promise<void> => {
      await app.press({ id: "folder" });
      await app.press({ says: /^Open a folder/, top: true });
      await app.press({ name: "Folder path" });
      app.key("ctrl+a");
      app.type(path);
      app.key("Return");
      await until("the folder", async () =>
        ((await app.one({ id: "folder" })).name ?? "").endsWith(path),
      );
    };
    await choose(`${server.folder}/reports`);
    app.key("ctrl+shift+o");
    await app.one({ text: /^Start a new chat, or open one/ });
    app.key("ctrl+o");
    await app.one({ text: "What are we working on?" });
    await app.say("a chat of the reports");
    // The box in front is the one it was written in, and its answer stands over it, not in the windows beside.
    const own = async () => (await app.all({ name: "Message", kind: "TextArea" })).at(-1);
    const { x, y, w } = await app.box();
    await app.one({ kind: "Rich", text: "pong", in: { x, y: 0, w, h: y } }, 20_000);
    await app.settle();
    await until("its box in front", async () => (await own())?.focus === true);
    app.type("@rep");
    await app.one({ text: /report\.md/, top: true });
    app.key("Escape", "ctrl+a", "BackSpace");
    await choose(server.folder);
    // Quit and started again, that window's chat still has its own folder, at once. It is kept with its file, by which
    // it opens when the server no longer runs it.
    await app.quit();
    const state = join(app.root, "home/.local/state/omp-desktop");
    const kept = readdirSync(state).filter((name) => name.startsWith("panes-"));
    expect(kept.length).toBe(1);
    expect(readFileSync(join(state, kept[0] ?? ""), "utf8")).not.toMatch(/"session_file": *null/);
    await app.start();
    await app.one({ kind: "Rich", text: "a chat of the reports" }, 20_000);
    await app.press(await app.box());
    app.type("@");
    await app.one({ text: /report\.md/, top: true });
    expect((await app.all({ text: /README\.md/, top: true })).length).toBe(0);
    app.key("Escape", "ctrl+a", "BackSpace");
  },
  120_000,
);

check(
  "Open a folder shows the folders to go through, and takes part of a name",
  async ({ app, server }) => {
    const now = async (): Promise<string> => (await app.one({ id: "folder" })).name ?? "";
    await app.press({ id: "folder" });
    await app.press({ says: /^Open a folder/, top: true });
    await app.press({ name: "Folder path" });
    app.key("ctrl+a");
    app.type(`${server.folder}/reports`);
    app.key("Return");
    await app.gone({ id: "open-folder" });
    await app.press({ id: "folder" });
    await app.press({ says: /^Open a folder/, top: true });
    const dialog: Which = { in: await app.still({ id: "open-folder" }) };
    const folders = { ...dialog, kind: "FolderRow" } as const;
    await app.one({ text: "No folders in it." });
    await app.press({ ...dialog, name: "The folder above" });
    await app.one({ ...folders, name: "reports" });
    await app.press({ ...dialog, name: "The folder above" });
    await app.press({ ...folders, name: "workspace" });
    await app.one({ ...folders, name: "reports" });
    app.picture("open-folder");
    app.type("EPO");
    await app.one({ name: "Open reports" });
    app.key("Return");
    await app.gone({ id: "open-folder" });
    expect(await now()).toEndWith("/reports");
    // The way there is walked back by its names.
    await app.press({ id: "folder" });
    await app.press({ says: /^Open a folder/, top: true });
    await app.one({ text: "No folders in it." });
    await app.press({ in: await app.still({ id: "open-folder" }), name: "workspace" });
    await app.press({ name: "Open workspace" });
    await until("the folder", async () => (await now()).endsWith("/workspace"));
  },
);
