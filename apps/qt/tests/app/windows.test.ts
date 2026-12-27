import { expect } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Desktop, Which } from "./desktop";
import { railButton } from "./line";
import { until } from "./server";
import { world } from "./world";

/** Several chats gone between: what is done acts on the chat shown, and each has its own. */
const check = world({
  size: [1600, 900],
  server: {
    files: { "README.md": "# Read me\n", "reports/report.md": "# The report\n\nWords to read.\n" },
  },
});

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

async function goTo(app: Desktop, name: string): Promise<void> {
  await app.press(row(name));
  await app.one({ kind: "Rich", text: name });
}

check("the Workbench shows the threads of the chat shown", async ({ app }) => {
  await chatWithThread(app, "chat one", "thread of one");
  await chatWithThread(app, "chat two", "thread of two");
  await app.press(railButton("Workbench"));
  await app.one(PANEL);
  for (const which of ["one", "two", "one"]) {
    await goTo(app, `chat ${which}`);
    await app.one({ kind: "ThreadRow", name: new RegExp(`^thread of ${which}`) });
    expect((await app.all({ kind: "ThreadRow" })).length).toBe(1);
  }
  await app.press(railButton("Workbench"));
});

check("the palette acts on the chat shown", async ({ app }) => {
  const PAUSED = { text: /^[Pp]aused/ };
  const command = async (words: string): Promise<void> => {
    app.key("ctrl+k");
    app.type(words);
    await app.one({ text: words, in: await app.one({ id: "Palette" }) });
    app.key("Return");
  };
  await goTo(app, "chat two");
  await command("Pause this chat");
  await app.one(PAUSED);
  await goTo(app, "chat one");
  await app.gone(PAUSED);
  await goTo(app, "chat two");
  await app.one(PAUSED);
  await command("Resume this chat");
  await app.gone(PAUSED);
});

check("after a start its chat is there at once", async ({ app }) => {
  await app.quit();
  await app.start({ settled: false });
  await app.one({ kind: "Rich", text: "chat two" });
  expect(Date.now() - app.began).toBeLessThan(2_500);
  await app.settle();
});

check(
  "a file a chat names opens over it; Escape and its × give the chat back as it was",
  async ({ app }) => {
    await goTo(app, "chat two");
    await app.press(await app.box());
    app.type("file_links");
    app.key("Return");
    const open = async (): Promise<void> => {
      const link = await app.one({ kind: "Rich", text: /^Full report/ }, 20_000);
      await app.settle();
      // Its first words are the link to the report.
      await app.press({ ...link, x: link.x + 8, w: 40, h: 18 });
      await app.one({ text: /Words to read/ });
      await app.gone({ id: "transcript" });
    };
    await open();
    app.key("Escape");
    await app.one({ id: "transcript" });
    await app.press(await app.box());
    app.type("not lost");
    const before = await app.one({ kind: "Rich", text: /^Full report/ });
    await open();
    app.picture("a-file-over-its-chat");
    // The list goes on beside it: another chat, and back to the file.
    await goTo(app, "chat one");
    expect((await app.all({ text: /Words to read/ })).length).toBe(0);
    app.key("alt+Left");
    await app.one({ text: /Words to read/ });
    await app.press({ name: "Close the file" });
    await app.one({ id: "transcript" });
    expect((await app.box()).text).toBe("not lost");
    expect((await app.one({ kind: "Rich", text: /^Full report/ })).y).toBe(before.y);
    // The Files panel takes it, with its folder.
    await open();
    await app.press(railButton("Files"));
    await app.one({ text: /Words to read/, in: await app.one(PANEL) });
    await app.one({ id: "transcript" });
    await app.press(railButton("Files"));
    await app.gone(PANEL);
    await app.press(await app.box());
    app.key("ctrl+a", "BackSpace");
  },
);

check("a file stays with the new chat it was opened in: the next one begins empty", async ({ app }) => {
  await app.newChat();
  await app.say("file_links");
  const link = await app.one({ kind: "Rich", text: /^Full report/ }, 20_000);
  await app.settle();
  await app.press({ ...link, x: link.x + 8, w: 40, h: 18 });
  await app.one({ text: /Words to read/ });
  app.key("ctrl+o");
  await app.one({ text: "What are we working on?" });
  expect((await app.all({ text: /Words to read/ })).length).toBe(0);
  app.key("alt+Left");
  await app.one({ text: /Words to read/ });
  await app.press({ name: "Close the file" });
  await app.one({ kind: "Rich", text: /^Full report/ });
});

check("a chat that ends under a file is in the inbox until the file is closed", async ({ app }) => {
  await app.newChat();
  await app.say("file_links");
  await app.one({ kind: "Rich", text: /^Full report/ }, 20_000);
  await app.settle();
  await app.say("slow_tool 6");
  await app.one({ kind: "ChatListRow", name: /running/i }, 20_000);
  const link = await app.still({ kind: "Rich", text: /^Full report/ });
  await app.press({ ...link, x: link.x + 8, w: 40, h: 18 });
  await app.one({ text: /Words to read/ });
  await app.one({ id: "inbox-button", name: /1/ }, 40_000);
  app.key("Escape");
  await app.one({ id: "transcript" });
  await app.one({ id: "inbox-button", name: "Inbox" });
});

check("a chat that ends under the dashboard is in the inbox until it is shown", async ({ app }) => {
  await app.newChat();
  await app.say("slow_tool 6");
  await app.one({ kind: "ChatListRow", name: /running/i }, 20_000);
  app.key("ctrl+shift+d");
  await app.one({ id: "dashboard" });
  await app.one({ id: "inbox-button", name: /1/ }, 40_000);
  app.key("alt+Left");
  await app.one({ id: "transcript" });
  await app.one({ id: "inbox-button", name: "Inbox" });
});

check(
  "New chat while the line is away, then the chat of before: a click opens that one",
  async ({ app, server }) => {
    await goTo(app, "chat two");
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
  "a chat of another folder has that folder's files, also after a start",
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
    await app.newChat();
    await app.say("a chat of the reports");
    await app.one({ kind: "Rich", text: "pong" }, 20_000);
    await app.settle();
    const files = async (): Promise<void> => {
      await app.press(await app.box());
      app.type("@");
      await app.one({ text: /report\.md/, top: true });
      expect((await app.all({ text: /README\.md/, top: true })).length).toBe(0);
      app.key("Escape", "ctrl+a", "BackSpace");
    };
    await files();
    await choose(server.folder);
    // Quit and started again, the chat still has its own folder, at once. It is kept with its file, by which it opens
    // when the server no longer runs it.
    await app.quit();
    const state = join(app.root, "home/.local/state/omp-desktop");
    const kept = readdirSync(state).filter((name) => name.startsWith("places-"));
    expect(kept.length).toBe(1);
    const places = JSON.parse(readFileSync(join(state, kept[0] ?? ""), "utf8"));
    expect(places.now).toMatchObject({ kind: "chat", file: expect.stringContaining(".jsonl") });
    await app.start();
    await app.one({ kind: "Rich", text: "a chat of the reports" }, 20_000);
    await files();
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
