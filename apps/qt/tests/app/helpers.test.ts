import { expect } from "bun:test";
import { copyFileSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Desktop, type Item, STILL_MS, type Which } from "./desktop";
import { railButton } from "./line";
import { type Server, serverHas, until } from "./server";
import { world } from "./world";

/**
 * A chat's helpers (omp's subagents) under it in the chat list, and one of them opened like a chat: what the web's
 * `v2-helpers.spec.ts` checks, in the desktop app. `spawn_two_steerable` starts `FirstProbe` and `SecondProbe`, which work
 * until a message that starts with `steer_probe:` reaches them.
 */
const check = world({ size: [1280, 800], server: { env: { PI_NO_TITLE: "1" } } });

/** Its pictures are looked at in both: `OMP_TEST_LIGHT=1` for the other one. */
const THEME = process.env.OMP_TEST_LIGHT === undefined ? "dark" : "light";
const CHAT = "spawn_two_steerable";
const ROW = (chat = CHAT, rest = ""): Which => ({
  kind: "ChatListRow",
  name: new RegExp(`^${chat}(?:,.*)?${rest}$`),
});
const ARROW: Which = { id: "helpers", name: /^\d+ helpers?(?:,|$)/ };
const HELPER = (name: string, rest = ""): Which => ({
  kind: "HelperListRow",
  name: new RegExp(`^${name}, ${rest}`),
});
const VIEW: Which = { id: "helper-view" };
const FACTS = (state: string): Which => ({
  id: "helper-facts",
  name: new RegExp(`^${state}( ·|$)`),
});
const BOX: Which = { id: "helper-box" };
const STOP: Which = { kind: "AppButton", text: "Stop" };
/** What one that works shows in its log: its first command, or how many calls there were by then. */
const STEPS = /steer-wait|\d+ tool calls/;

const order = async (app: Desktop): Promise<string[]> =>
  (await app.all({ kind: "HelperListRow", name: /, / }))
    .sort((a, b) => a.y - b.y)
    .map((row) => (row.name ?? "").split(",")[0] ?? "");
async function write(app: Desktop, words: string): Promise<void> {
  await app.press(BOX);
  app.type(words);
  await until("the words in its box", async () => (await app.one(BOX)).text === words);
  app.key("Return");
}
/** The view's log says it. */
const logSays = (app: Desktop, words: RegExp, withinMs = 30_000): Promise<Item> =>
  app.one({ says: words, in: { x: 300, y: 130, w: 980, h: 600 } }, withinMs);
async function pictures(app: Desktop, name: string): Promise<void> {
  expect(await app.misfits()).toEqual([]);
  app.picture(`helpers-${name}-${THEME}`);
}

if (serverHas("host.helpers")) {
  if (THEME === "light")
    check("the light theme", async ({ app }) => {
      await app.press({ kind: "ToolButton", name: "Light" });
      await app.settle();
    });

  check(
    "two at work stand under their chat while another is open; one opens, takes a message, the other is stopped",
    async ({ app }) => {
      await app.newChat();
      await app.say(CHAT);
      const { h } = await app.one(ROW(), 60_000);
      await app.newChat();
      await app.one(ROW(CHAT, ", 2 helpers, 2 working"), 60_000);
      expect((await app.one(ROW())).h).toBe(h);
      // Folded at first.
      expect(await order(app)).toEqual([]);
      await pictures(app, "folded");
      await app.press(ARROW);
      await app.one(HELPER("FirstProbe"), 30_000);
      await app.one(HELPER("SecondProbe"));
      expect((await app.one(ROW())).h).toBe(h);
      await pictures(app, "unfolded");

      await app.press(HELPER("FirstProbe"));
      await app.one(VIEW);
      await app.one(FACTS("Working"), 60_000);
      await logSays(app, STEPS);
      expect((await app.one(HELPER("FirstProbe"))).selected).toBe(true);
      expect((await app.one(ROW())).selected).not.toBe(true);
      await pictures(app, "working");
      await app.press({ id: "helper-brief" });
      await app.one({ text: /^nested_steer_child: keep taking steps/ });
      await pictures(app, "brief");
      await app.press({ id: "helper-brief" });

      await write(app, "steer_probe: wrap up");
      await app.one(FACTS("Finished"), 60_000);
      // Alone: its sister works on.
      await app.one(ROW(CHAT, ", 2 helpers, 1 working"), 30_000);
      await app.one(HELPER("FirstProbe", "Finished"), 30_000);
      await until(
        "those at work first",
        async () => (await order(app))[0] === "SecondProbe",
        15_000,
      );
      await pictures(app, "finished");

      await app.press(HELPER("SecondProbe"));
      await app.one({ id: "helper-view", name: "SecondProbe" });
      await app.press(STOP);
      await app.one(FACTS("Stopped"), 30_000);
      await app.gone(STOP);
      await app.one(ROW(CHAT, ", 2 helpers"), 30_000);

      // Its chat's name leads back, and the chat's box has the caret.
      await app.press({ id: "helper-back", name: `Back to ${CHAT}` });
      await app.gone(VIEW);
      await until("the caret in the chat's box", async () => (await app.box()).focus === true);
      expect((await app.one(ROW())).selected).toBe(true);
    },
    240_000,
  );

  check(
    "the last row shows all beside the chat; that list, the keys, the pill and a job open the same view, and the ways back",
    async ({ app }) => {
      await app.press({ kind: "HelperListRow", name: `All 2 subagents of ${CHAT}` });
      const panel = await app.one({ id: "subagents" });
      await until(
        "both in the panel",
        async () => (await app.all({ text: /^(?:First|Second)Probe$/, in: panel })).length === 2,
      );
      await pictures(app, "panel");
      await app.press({ text: "FirstProbe", in: panel });
      await app.one({ id: "helper-view", name: "FirstProbe" });
      // The panel stays its chat's.
      await app.one({ id: "subagents" });
      app.key("Escape");
      await app.gone(VIEW);
      app.key("alt+a");
      await app.one(VIEW);
      app.key("alt+a");
      await app.gone(VIEW);
      await app.press({ id: "agents-pill" });
      await app.one(VIEW);
      app.key("alt+Left");
      await app.gone(VIEW);
      app.key("alt+Right");
      await app.one(VIEW);
      app.key("Escape");
      await app.gone(VIEW);
      await app.press(railButton("Jobs"));
      await app.press({ name: /^.*FirstProbe.*: task, / });
      await app.one({ id: "helper-view", name: "FirstProbe" });
      app.key("Escape");
      await app.gone(VIEW);
      await app.press(railButton("Jobs"));
    },
    90_000,
  );

  check(
    "one that has finished is there after a restart of the app and of the server, and a message wakes it",
    async ({ app, server }) => {
      await app.newChat();
      await app.say("spawn_subagent");
      await app.one(ROW("spawn_subagent", ", 1 helper"), 90_000);
      await Bun.sleep(1_500);
      await app.quit();
      await server.halt();
      await server.run();
      await app.start();
      // The chat is not open: its helpers show, and one opens over it with its log at once.
      await app.newChat();
      const row = await app.one(ROW("spawn_subagent", ", 1 helper"), 30_000);
      // The other chat's rows are unfolded still.
      await app.one(HELPER("FirstProbe"), 30_000);
      await app.press({ ...ARROW, in: row });
      await app.press(HELPER("NestedProbe", "Finished"), { withinMs: 30_000 });
      await logSays(app, /nested_probe_child|Nested probe completed/);
      await app.one(FACTS("Finished"), 60_000);
      await app.one({ text: "It has finished. A message wakes it up." }, 60_000);
      await pictures(app, "asleep");
      await write(app, "slow_tool 5");
      await app.one(FACTS("Working"), 60_000);
      // Its row says so too.
      await app.one(ROW("spawn_subagent", ", 1 helper, 1 working"));
      await app.gone(HELPER("NestedProbe", "Finished"), 3_000);
      await pictures(app, "woken");
      await app.one(FACTS("Finished"), 60_000);
      await logSays(app, /slow_tool 5/);

      // A restart stays on it.
      await app.quit();
      await app.start();
      await app.one({ id: "helper-view", name: "NestedProbe" }, 30_000);
      await logSays(app, /slow_tool 5/);
      app.key("Escape");
      await app.gone(VIEW);
      await until("the caret in the chat's box", async () => (await app.box()).focus === true);

      // The card of the call that started it opens it too.
      const chat = await app.transcript();
      await app.press({ text: "task", in: chat, at: 0 });
      await app.press({ name: "Open the agent NestedProbe" });
      await app.one({ id: "helper-view", name: "NestedProbe" });
      app.key("Escape");
      await app.gone(VIEW);
    },
    300_000,
  );

  check(
    "a chat with 360 helpers unfolds without a stop, eight of them and the way to all",
    async ({ app, server }) => {
      await app.quit();
      await server.halt();
      many(server, "NestedProbe", 359);
      await server.run();
      await app.start();
      const row = await app.one(ROW("spawn_subagent", ", 360 helpers"), 60_000);
      const probes = (): Promise<Item[]> => app.all(HELPER("NestedProbe\\d*"));
      // It was unfolded before.
      await app.press({ ...ARROW, in: row });
      await until("folded", async () => (await probes()).length === 0, 5_000);
      const folded = await app.pause(() => app.press({ ...ARROW, in: row }));
      const work = app.busy;
      await app.one({ kind: "HelperListRow", name: /^All 360 subagents of spawn_subagent/ });
      expect((await probes()).length).toBe(8);
      console.log(`unfolding 360: stood ${folded} ms, one go ${work} ms`);
      expect(folded).toBeLessThan(STILL_MS);
      await pictures(app, "many");
      const panel = await app.pause(async () => {
        await app.press({ kind: "HelperListRow", name: /^All 360 / });
        await app.one({ id: "subagents" });
      });
      console.log(`the list of 360: stood ${panel} ms, one go ${app.busy} ms`);
      expect(panel).toBeLessThan(STILL_MS);
      await pictures(app, "many-panel");
      await app.press(railButton("Subagents"));
    },
    180_000,
  );

  check(
    "in the smallest window it all fits",
    async ({ app }) => {
      app.key("alt+a");
      await app.one(VIEW, 30_000);
      await app.resize(640, 420);
      await app.settle();
      await pictures(app, "small");
      await app.press({ id: "helper-brief" });
      await pictures(app, "small-brief");
      app.key("Escape");
      await app.gone(VIEW);
      await app.resize(1280, 800);
    },
    90_000,
  );
} else
  check(
    "a server that counts no helpers: no arrow in the list, and the panel opens one all the same",
    async ({ app }) => {
      await app.newChat();
      await app.say("spawn_subagent");
      await app.one({ id: "agents-pill" }, 60_000);
      expect(await app.all(ARROW)).toEqual([]);
      expect((await app.one(ROW("spawn_subagent"))).name).not.toContain("helper");
      await app.press(railButton("Subagents"));
      await app.press({ text: "NestedProbe", in: await app.one({ id: "subagents" }) });
      await app.one(VIEW);
      await app.one(FACTS("Finished"), 30_000);
      await logSays(app, /nested_probe_child/);
      await pictures(app, "old-server");
      app.key("Escape");
      await app.gone(VIEW);
    },
    120_000,
  );

/** `count` more helpers that ended an hour ago, as a server keeps them: copies of one that is there. */
function many(server: Server, of: string, count: number): void {
  const path = join(server.root, "data/helpers.json");
  const kept = JSON.parse(readFileSync(path, "utf8")) as {
    chats: Record<string, { file: string; ended: { id: string; at: number }[] }>;
  };
  const chat = Object.values(kept.chats).find(({ ended }) => ended.some(({ id }) => id === of));
  const one = chat?.ended.find(({ id }) => id === of);
  if (chat === undefined || one === undefined) throw new Error(`no ${of} in ${path}`);
  const folder = join(
    dirname(chat.file),
    chat.file.slice(dirname(chat.file).length + 1, -".jsonl".length),
  );
  for (let n = 1; n <= count; n += 1) {
    const at = Date.now() - 3_600_000 - n * 1_000;
    const file = join(folder, `${of}${n}.jsonl`);
    copyFileSync(join(folder, `${of}.jsonl`), file);
    utimesSync(file, new Date(at), new Date(at));
    chat.ended.push({ ...one, id: `${of}${n}`, at });
  }
  writeFileSync(path, JSON.stringify(kept));
}
