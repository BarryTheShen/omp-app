import { expect } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Desktop, type Item, inside, type Which } from "./desktop";
import { workspaces } from "./line";
import { until } from "./server";
import { world } from "./world";

/** Every key of the app's table (`qml/keys.mjs`), pressed as a person presses it: each does what the table says. */
const check = world({ size: [1600, 900], server: { files: { "README.md": "# Read me\n" } } });

const there = async (app: Desktop, which: Which): Promise<boolean> =>
  (await app.all(which)).length > 0;
const boxes = async (app: Desktop): Promise<Item[]> =>
  (await app.all({ name: "Message", kind: "TextArea" })).sort((a, b) => a.x - b.x || a.y - b.y);
/** The windows in the frame, by the headers they have once there are several. */
const toggles = (name: string, keys: string, part: Which): void =>
  check(`${keys}: ${name}, and again puts it away`, async ({ app }) => {
    const before = await there(app, part);
    app.key(keys);
    await until("it to change", async () => (await there(app, part)) !== before);
    app.key(keys);
    await until("it to change back", async () => (await there(app, part)) === before);
  });
const opensOver = (name: string, keys: string, part: Which): void =>
  check(`${keys}: ${name}; Escape closes it`, async ({ app }) => {
    app.key(keys);
    await app.one(part);
    await app.settle();
    app.key("Escape");
    await app.gone(part);
    // The keys go on working: nothing kept them.
    app.key("ctrl+b");
    await app.gone({ id: "chat-list" });
    app.key("ctrl+b");
    await app.one({ id: "chat-list" });
  });

check("a chat to press them in", async ({ app }) => {
  await app.newChat();
  await app.say("make_todos");
  await app.one({ id: "send-button", name: "Send" }, 30_000);
  await app.say("hello");
  await app.one({ kind: "Rich", text: "pong" }, 20_000);
});

toggles("the chat list", "ctrl+b", { id: "chat-list" });
toggles("the side panel", "ctrl+alt+b", { id: "side-panel" });
opensOver("the palette", "ctrl+k", { id: "Palette" });
opensOver("the keys", "ctrl+slash", { text: /^(?:Keys|Keyboard shortcuts)$/ });
opensOver("the settings", "ctrl+comma", { id: "settings-sheet" });
opensOver("the models of each role", "alt+m", { text: "Models", top: true });
opensOver("the model menu", "alt+p", { kind: "PopupItem", top: true });

check("alt+w: the Workbench, with the keys in it", async ({ app }) => {
  app.key("alt+w");
  const panel = await app.one({ id: "side-panel" });
  await until("the focus in it", async () =>
    (await app.see()).some((item) => item.focus === true && inside(panel, item)),
  );
  app.key("ctrl+alt+b");
  await app.gone({ id: "side-panel" });
});

check("ctrl+shift+o and ctrl+shift+e split; ctrl+shift+w closes them again", async ({ app }) => {
  await app.press(await app.box());
  app.key("ctrl+shift+o");
  await until("two windows", async () => (await app.windows()).length === 2);
  app.key("ctrl+shift+e");
  await until("three windows", async () => (await app.windows()).length === 3);
  const [first, second, third] = await app.windows();
  expect((second as Item).x).toBeGreaterThan((first as Item).x);
  expect((third as Item).x).toBe((second as Item).x);
  app.key("ctrl+shift+w");
  await until("two windows", async () => (await app.windows()).length === 2);
});

check("super+ctrl+arrows go between the windows, ctrl+shift+enter zooms one", async ({ app }) => {
  const active = async (): Promise<number | undefined> => {
    const box = (await app.see()).find((item) => item.focus === true && item.kind === "TextArea");
    return box?.x;
  };
  app.key("super+ctrl+Left");
  await until("the left window", async () => ((await active()) ?? 10_000) < 900);
  const wide = (await boxes(app))[0] as Item;
  app.key("ctrl+shift+Return");
  await until("one window over the frame", async () => {
    const box = (await boxes(app))[0];
    return box !== undefined && box.x > wide.x + 100;
  });
  app.key("ctrl+shift+Return");
  await until("both again", async () => (await boxes(app))[0]?.x === wide.x);
});

check("super+ctrl+shift+arrows resize, super+ctrl+equal shares equally", async ({ app }) => {
  const width = async (): Promise<number> => ((await app.windows())[0] as Item).w;
  const before = await width();
  app.key("super+ctrl+shift+Right");
  await until("a wider window", async () => (await width()) > before + 10);
  app.key("super+ctrl+equal");
  await until("equal windows", async () => Math.abs((await width()) - before) <= 2);
});

check("ctrl+shift+f8 swaps the windows", async ({ app }) => {
  const side = async (): Promise<number | undefined> =>
    (await app.all({ kind: "Rich", text: "hello" }))[0]?.x;
  const before = await until("the chat", side);
  app.key("ctrl+shift+F8");
  await until("the chat on the other side", async () => {
    const now = await side();
    return now !== undefined && Math.abs(now - before) > 300;
  });
  app.key("ctrl+shift+F8");
  await until("the chat back", async () => (await side()) === before);
});

check("ctrl+shift+space: window mode says so, and Escape ends it", async ({ app }) => {
  app.key("ctrl+shift+space");
  await app.one({ text: /[Ww]indow mode/ });
  app.key("Escape");
  await app.gone({ text: /[Ww]indow mode/ });
  await app.press({ name: "Close the window" });
  await app.settle();
});

check(
  "ctrl+t, ctrl+tab, ctrl+1, ctrl+w, ctrl+shift+t: workspaces come, are gone through, go and come back",
  async ({ app }) => {
    const before = (await workspaces(app)).length;
    app.key("ctrl+t");
    await until("one more", async () => (await workspaces(app)).length === before + 1);
    await app.newChat();
    await app.say("in the second");
    await app.one({ kind: "Rich", text: "in the second" });
    app.key("ctrl+1");
    await app.one({ kind: "Rich", text: "hello" });
    app.key("ctrl+Tab");
    await app.one({ kind: "Rich", text: "in the second" });
    app.key("ctrl+shift+Tab");
    await app.one({ kind: "Rich", text: "hello" });
    app.key("ctrl+2");
    await app.one({ kind: "Rich", text: "in the second" });
    app.key("ctrl+w");
    await until("one less", async () => (await workspaces(app)).length === before);
    app.key("ctrl+shift+t");
    await until("back", async () => (await workspaces(app)).length === before + 1);
    await app.one({ kind: "Rich", text: "in the second" });
    app.key("ctrl+w");
    await until("one less", async () => (await workspaces(app)).length === before);
  },
);

check(
  "shift+tab goes to the next thinking level, alt+shift+p turns plan mode on and off",
  async ({ app }) => {
    await app.press(await app.box());
    const level = async (): Promise<string> => (await app.one({ id: "thinking" })).name ?? "";
    const before = await level();
    app.key("shift+Tab");
    await until("another level", async () => (await level()) !== before);
    const plan = { text: /^Plan$|^plan$/ };
    app.key("alt+shift+p");
    await app.one(plan);
    app.key("alt+shift+p");
    await app.gone(plan);
  },
);

check("up and down go through what was sent", async ({ app }) => {
  // The box says "Send" as well while a message is only on its way: it is among the sent ones once the server took it.
  const taken = (): number => app.log().split('"name":"send: chat message"').length;
  for (const words of ["one of two", "two of two"]) {
    const before = taken();
    await app.say(words);
    await until("the server has it", () => taken() > before);
    await app.one({ id: "send-button", name: "Send" }, 20_000);
  }
  await app.press(await app.box());
  app.key("Up");
  await until("the last message", async () => (await app.box()).text === "two of two");
  app.key("Up");
  await until("the one before", async () => (await app.box()).text === "one of two");
  app.key("Down", "Down");
  await until("the empty box", async () => (await app.box()).text === "");
});

check("alt+up takes the last queued message back", async ({ app }) => {
  await app.say("stream_steady");
  await app.one({ name: /^Stop/, at: -1 });
  await app.press(await app.box());
  app.type("for later");
  app.key("ctrl+Return");
  await app.one({ id: "queued", name: "for later" });
  app.key("alt+Up");
  await until("the words back in the box", async () => (await app.box()).text === "for later");
  app.key("ctrl+a", "BackSpace");
  await app.press({ name: /^Stop/, at: -1 });
  await app.one({ id: "send-button", name: "Send" }, 20_000);
});

check("ctrl+plus, ctrl+minus and ctrl+0 zoom the app", async ({ app }) => {
  const size = async (): Promise<number> => (await app.one({ id: "message-box" })).h;
  const before = await size();
  app.key("ctrl+equal");
  await until("larger", async () => (await size()) !== before);
  app.key("ctrl+0");
  await until("as before", async () => (await size()) === before);
  app.key("ctrl+minus");
  await until("smaller", async () => (await size()) !== before);
  app.key("ctrl+0");
  await until("as before", async () => (await size()) === before);
});

check("alt+o opens and folds the tool cards, alt+t shows and hides thinking", async ({ app }) => {
  await app.say("run_bash");
  await app.one({ id: "send-button", name: "Send" }, 30_000);
  const words = async (): Promise<number> =>
    (await app.all({ in: await app.transcript() })).filter((item) => (item.text ?? "") !== "")
      .length;
  for (const [what, key] of [
    ["the cards", "alt+o"],
    ["the thinking", "alt+t"],
  ] as const) {
    await app.settle(1_500);
    const folded = await words();
    app.key(key);
    await until(`${what} open`, async () => (await words()) > folded);
    app.key(key);
    await until(`${what} folded`, async () => (await words()) === folded);
  }
});

/** The workspaces kept for the next start. */
const keptTabs = (app: Desktop): string[] => {
  const state = join(app.root, "home/.local/state/omp-desktop");
  const file = readdirSync(state).find((name) => name.startsWith("panes-"));
  if (file === undefined) throw new Error("no workspaces kept");
  const kept = JSON.parse(readFileSync(join(state, file), "utf8")) as { tabs: { id: string }[] };
  return kept.tabs.map((tab) => tab.id);
};

check(
  "ctrl+shift+n opens a second window of the app, with an empty workspace of its own, which the next start does not have",
  async ({ app }) => {
    const roots = async (): Promise<Item[]> =>
      app.all({ kind: "RootItem", id: "ApplicationWindow" });
    const chats = async (): Promise<number> => (await app.all({ id: "transcript" })).length;
    await app.settle();
    const [before, open, kept] = [(await roots()).length, await chats(), keptTabs(app)];
    app.key("ctrl+shift+n");
    await until("another window", async () => (await roots()).length > before, 20_000);
    await app.settle();
    expect(await chats()).toBe(open);
    app.key("ctrl+t");
    await app.settle();
    await Bun.sleep(1_000);
    expect(keptTabs(app)).toEqual(kept);
  },
);
