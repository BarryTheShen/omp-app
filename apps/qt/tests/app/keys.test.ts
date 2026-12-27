import { expect } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Desktop, inside, type Which } from "./desktop";
import { until } from "./server";
import { world } from "./world";

/** Every key of the app's table (`qml/keys.mjs`), pressed as a person presses it: each does what the table says. */
const check = world({ size: [1600, 900], server: { files: { "README.md": "# Read me\n" } } });

const there = async (app: Desktop, which: Which): Promise<boolean> =>
  (await app.all(which)).length > 0;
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

check(
  "alt+left and alt+right: back to what was shown before, and forward again",
  async ({ app }) => {
    app.key("ctrl+shift+d");
    await app.one({ id: "dashboard" });
    app.key("alt+Left");
    await app.gone({ id: "dashboard" });
    await app.one({ kind: "Rich", text: "hello" });
    app.key("alt+Right");
    await app.one({ id: "dashboard" });
    app.key("alt+Left");
    await app.gone({ id: "dashboard" });
  },
);

check("the keys of the windows and workspaces of before do nothing", async ({ app }) => {
  for (const key of ["ctrl+t", "ctrl+w", "ctrl+Tab", "ctrl+2", "ctrl+shift+e", "ctrl+shift+w"]) {
    app.key(key);
    await app.settle();
    await app.one({ kind: "Rich", text: "hello" });
    expect((await app.all({ id: "transcript" })).length).toBe(1);
  }
});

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
  const words = async (): Promise<string[]> =>
    (await app.all({ in: await app.transcript() })).flatMap((item) => item.text || []);
  for (const [what, key] of [
    ["the cards", "alt+o"],
    ["the thinking", "alt+t"],
  ] as const) {
    await app.settle(1_500);
    const before = await words();
    // What a fold takes from the end stays there as room, so the rows that went over the top are not back after it.
    const more = async (): Promise<boolean> =>
      (await words()).some((text) => !before.includes(text));
    app.key(key);
    await until(`${what} open`, more);
    app.key(key);
    await until(`${what} folded`, async () => !(await more()));
  }
});

/** The places kept for the next start. */
const kept = (app: Desktop): string => {
  const state = join(app.root, "home/.local/state/omp-desktop");
  const file = readdirSync(state).find((name) => name.startsWith("places-"));
  if (file === undefined) throw new Error("no places kept");
  return readFileSync(join(state, file), "utf8");
};

check(
  "ctrl+shift+n opens a second window of the app, with a place and a side panel of its own, which the next start does not have",
  async ({ app }) => {
    await app.settle();
    const before = kept(app);
    await app.second();
    await app.one({ text: "What are we working on?" });
    await app.press({ kind: "ChatListRow", at: -1 });
    await app.gone({ text: "What are we working on?" });
    app.key("ctrl+shift+d");
    await app.one({ id: "dashboard" });
    app.key("ctrl+alt+b");
    await app.one({ id: "side-panel" });
    await app.toFirst();
    expect(await there(app, { id: "dashboard" })).toBe(false);
    expect(await there(app, { id: "side-panel" })).toBe(false);
    await Bun.sleep(1_000);
    expect(kept(app)).toBe(before);
    // The first stays as it is while the second goes back, and when that one closes.
    await app.toSecond();
    app.key("alt+Left");
    await app.gone({ id: "dashboard" });
    await app.closeSecond();
    await app.one({ id: "transcript" });
    expect(kept(app)).toBe(before);
  },
);
