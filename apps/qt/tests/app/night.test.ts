import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import { type Desktop, type Item, keep, type Which } from "./desktop";
import { railButton } from "./line";
import { filled, HAS_OWN, type Own, openOwn } from "./own";
import { until } from "./server";
import { FAILED } from "./words";

/**
 * A long time of use: whatever a person does, in no order, for `OMP_TEST_NIGHT` minutes, on what they have after months
 * (`own.ts`). What only shows after hours: a window that slows down, memory that never comes back, a crash. What it does
 * and finds goes line by line into `night.jsonl` in OMP_TEST_OUT. The same `OMP_TEST_SEED` does the same things.
 */
const MINUTES = Number(process.env.OMP_TEST_NIGHT ?? 0);
const STILL = Number(process.env.OMP_TEST_STILL_MS ?? 200);
/** What may stay of the memory it takes on: what it had after the first tenth of the time, and this much. */
const GROWS_MB = 250;

let seed = Number(process.env.OMP_TEST_SEED ?? 1);
/** The next of a row of numbers in [0, 1) that is the same for the same seed (mulberry32). */
function chance(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const upTo = (most: number): number => Math.floor(chance() * most);
const one = <T>(all: readonly T[]): T | undefined => all[upTo(all.length)];

const out = process.env.OMP_TEST_OUT ?? "";
const tell = (line: Record<string, unknown>): void => {
  const text = JSON.stringify({ at: new Date().toISOString(), ...line });
  if (out === "") {
    console.log(text);
    return;
  }
  mkdirSync(out, { recursive: true });
  appendFileSync(join(out, "night.jsonl"), `${text}\n`);
};

const PANEL: Which = { id: "side-panel" };
const BOX: Which = { name: "Message", kind: "TextArea", at: -1 };
const PANELS = [
  "Usage",
  "Agents",
  "Progress",
  "Jobs",
  "Workbench",
  "Questions",
  "Files",
  "Ports",
  "Browser",
  "Agent access",
];

async function shows(app: Desktop, place: Which, what: string, least = 0): Promise<Item> {
  return until(
    `something in ${what}`,
    async () => {
      const items = await app.see();
      const part = (await app.all(place))[0];
      return part !== undefined && filled(items, part) > least ? part : undefined;
    },
    15_000,
    40,
  );
}
async function closePanel(app: Desktop): Promise<void> {
  const panel = (await app.all(PANEL))[0];
  if (panel === undefined) return;
  await app.press({ name: /^Close/, in: panel, at: -1 });
  await app.gone(PANEL);
}
async function openWorkbench(app: Desktop): Promise<Item> {
  if ((await app.all(PANEL)).length === 0) await app.press(railButton("Workbench"));
  const panel = await app.one(PANEL);
  const back = { kind: "PanelButton", name: "Threads", in: panel } as const;
  if ((await app.all(back)).length > 0) await app.press(back);
  await app.one({ kind: "ThreadRow", in: panel });
  return panel;
}

interface Doing {
  readonly name: string;
  /** How often, against the others. */
  readonly often: number;
  run(own: Own): Promise<void>;
}
const DOINGS: readonly Doing[] = [
  {
    name: "a chat of the list",
    often: 12,
    run: async ({ app }) => {
      const list = await app.one({ id: "chat-list" });
      if (chance() < 0.5) app.wheel(list, upTo(2) === 0 ? 6 : -6);
      const row = one(
        (await app.all({ kind: "ChatListRow", in: list })).filter((row) => !row.seen),
      );
      if (row === undefined) return;
      await app.press(row);
      await shows(app, { id: "transcript" }, "the chat");
    },
  },
  {
    name: "scrolling a chat",
    often: 12,
    run: async ({ app }) => {
      const chat = await app.one({ id: "transcript" });
      for (let turn = upTo(8) + 2; turn > 0; turn -= 1) {
        app.wheel(chat, (chance() < 0.6 ? -1 : 1) * (upTo(10) + 1));
        await Bun.sleep(80 + upTo(200));
      }
      await shows(app, { id: "transcript" }, "the chat while scrolling");
    },
  },
  {
    name: "a thread, read to its start and back",
    often: 10,
    run: async ({ app }) => {
      const panel = await openWorkbench(app);
      if (chance() < 0.6) app.wheel(panel, upTo(20) - 6);
      await app.settle(800);
      const row = one((await app.all({ kind: "ThreadRow", in: panel })).filter((row) => !row.seen));
      if (row === undefined) return;
      await app.press(row);
      const list = await shows(app, { id: "thread-entries" }, "the thread");
      for (const notches of [-12, -12, 12, 12]) {
        app.wheel(list, notches);
        await Bun.sleep(100 + upTo(150));
      }
      await shows(app, { id: "thread-entries" }, "the thread while scrolling");
      await app.press({ kind: "TextArea", name: "Write in the thread" });
      app.type("words that are taken back");
      app.key("ctrl+a", "BackSpace");
      if (chance() < 0.5) await closePanel(app);
    },
  },
  {
    name: "a panel",
    often: 6,
    run: async ({ app }) => {
      await closePanel(app);
      const name = one(PANELS) ?? "Usage";
      await app.press(railButton(name));
      await shows(app, PANEL, name);
      await app.settle(1_500);
      if (chance() < 0.8) await closePanel(app);
    },
  },
  {
    name: "the dashboard",
    often: 4,
    run: async ({ app }) => {
      app.key("ctrl+shift+d");
      const dashboard = await app.one({ id: "dashboard" });
      const tab = one(["Overview", "Workbench", "Chats", "Tasks", "Usage", "Statistics", "To do"]);
      await app.press({ text: tab ?? "Overview", kind: "Label", in: dashboard, at: 0 });
      await shows(app, { id: "dashboard" }, "the dashboard", 0.1);
      app.wheel(dashboard, upTo(12) + 2);
      await app.settle(1_000);
      app.key("ctrl+shift+w");
      await app.gone({ id: "dashboard" });
    },
  },
  {
    name: "settings",
    often: 3,
    run: async ({ app }) => {
      app.key("ctrl+comma");
      const sheet = await app.one({ id: "settings-sheet" });
      const page = one(await app.all({ kind: "ItemDelegate", in: sheet }));
      if (page !== undefined) await app.press(page);
      await shows(app, { id: "settings-sheet" }, "the settings", 0.1);
      app.wheel(sheet, upTo(10) + 2);
      await app.settle(1_000);
      app.key("Escape");
      await app.gone({ id: "settings-sheet" });
    },
  },
  {
    name: "words begun, another chat, and back to them",
    often: 5,
    run: async ({ app }) => {
      const words = `words begun ${upTo(100_000)}`;
      await app.press(BOX);
      app.key("ctrl+a", "BackSpace");
      app.type(words);
      await until("the words", async () => (await app.one(BOX)).text === words);
      const row = (await app.all({ kind: "ChatListRow" })).find(
        (row) => !row.selected && !row.seen,
      );
      const here = (await app.all({ kind: "ChatListRow" })).find((row) => row.selected);
      if (row === undefined || here === undefined) {
        app.key("ctrl+a", "BackSpace");
        return;
      }
      await app.press(row);
      await until("the other chat", async () => (await app.one(BOX)).text !== words);
      await app.press({ kind: "ChatListRow", name: here.name ?? "" });
      await until("the words again", async () => (await app.one(BOX)).text === words, 15_000);
      await app.press(BOX);
      app.key("ctrl+a", "BackSpace");
    },
  },
  {
    name: "a second window",
    often: 4,
    run: async ({ app }) => {
      const before = (await app.all({ ...BOX, at: undefined } as Which)).length;
      app.key("ctrl+shift+o");
      await app.one({ text: /^Start a new chat, or open one/ });
      app.key("ctrl+shift+w");
      await until(
        "the windows of before",
        async () => (await app.all({ ...BOX, at: undefined } as Which)).length === before,
      );
    },
  },
  {
    name: "a message and its answer",
    often: 2,
    run: async ({ app }) => {
      await app.newChat();
      await app.say(one(["hello", "markdown_shapes", "table_probe", "stream_code"]) ?? "hello");
      await app.one({ id: "send-button", name: "Send" }, 60_000);
      await shows(app, { id: "transcript" }, "the answer");
    },
  },
  {
    name: "a search in the list",
    often: 3,
    run: async ({ app }) => {
      await app.press({ id: "search-chats" });
      app.type(one(["omp", "desktop", "slow", "zzz"]) ?? "omp");
      await app.settle(1_500);
      app.key("ctrl+a", "BackSpace");
      await app.settle(500);
    },
  },
  {
    name: "the palette",
    often: 3,
    run: async ({ app }) => {
      app.key("ctrl+k");
      await app.settle(600);
      app.type(one(["model", "new", "thread", "file"]) ?? "new");
      await app.settle(600);
      app.key("Escape");
      await app.settle(400);
    },
  },
  {
    name: "the line away for a while",
    often: 1,
    run: async ({ app, server }) => {
      await server.halt("SIGKILL");
      await Bun.sleep(2_000 + upTo(15_000));
      await server.run();
      await app.one({ name: /Connection: Connected/ }, 90_000);
    },
  },
  {
    name: "nothing for a while",
    often: 3,
    run: () => Bun.sleep(5_000 + upTo(40_000)),
  },
];
const ALL = DOINGS.reduce((sum, doing) => sum + doing.often, 0);
function next(): Doing {
  let at = chance() * ALL;
  for (const doing of DOINGS) {
    at -= doing.often;
    if (at < 0) return doing;
  }
  return DOINGS[0] as Doing;
}

const megabytes = (pid: number): number => {
  const said = /^VmRSS:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1];
  return Math.round(Number(said ?? 0) / 1024);
};

let own: Own | undefined;
beforeAll(async () => {
  if (HAS_OWN && MINUTES > 0) own = await openOwn();
}, 300_000);
afterAll(() => own?.close(), 60_000);

test.if(HAS_OWN && MINUTES > 0)(
  `${MINUTES} minutes of use without a halt, a crash, an empty place or memory that never comes back`,
  async () => {
    if (own === undefined) throw new Error("the app did not open");
    const { app } = own;
    const until_ = Date.now() + MINUTES * 60_000;
    const began = Date.now();
    const wrong: string[] = [];
    let turns = 0;
    let measured = 0;
    let early = 0;
    let latest = 0;
    let complained = app.complaints().length;
    await app.stood();
    while (Date.now() < until_ && wrong.length < 200) {
      const doing = next();
      turns += 1;
      const from = Date.now();
      let failure = "";
      try {
        await doing.run(own);
        const bad = (await app.all({ text: FAILED })).filter((item) => item.kind === "Label");
        if (bad[0] !== undefined) failure = `it says: ${(bad[0].text ?? "").slice(0, 160)}`;
      } catch (thrown) {
        failure = (thrown instanceof Error ? thrown.message : String(thrown)).slice(0, 400);
      }
      const ended = app.ended;
      const still = ended === undefined ? await app.stood().catch(() => -1) : -1;
      if (still > STILL) wrong.push(`${turns}, ${doing.name}: stood still ${still} ms`);
      if (failure !== "") {
        wrong.push(`${turns}, ${doing.name}: ${failure}`);
        await keep(app, `night ${turns} ${doing.name}`).catch(() => undefined);
      }
      tell({
        turn: turns,
        did: doing.name,
        ms: Date.now() - from,
        still,
        failure,
        load: Math.round(loadavg()[0] ?? 0),
      });
      if (ended !== undefined) {
        wrong.push(`${turns}, ${doing.name}: the app ended (${ended})`);
        tell({ ended, log: app.log().slice(-3_000) });
        await app.start();
        complained = app.complaints().length;
      } else if (failure !== "") {
        app.key("Escape", "Escape");
        await app.settle(500);
        await app.stood();
      }
      const complaints = app.complaints();
      for (const line of complaints.slice(complained)) {
        wrong.push(`${turns}, ${doing.name}: ${line.slice(0, 300)}`);
        tell({ complaint: line.slice(0, 600) });
      }
      complained = complaints.length;
      if (Date.now() - measured > 60_000 && app.pid !== undefined) {
        measured = Date.now();
        latest = megabytes(app.pid);
        if (early === 0 && Date.now() - began > (MINUTES * 60_000) / 10) early = latest;
        const files = readdirSync(`/proc/${app.pid}/fd`).length;
        tell({ megabytes: latest, files, items: (await app.see()).length });
      }
    }
    if (early > 0 && latest > early + GROWS_MB)
      wrong.push(`memory: ${early} MB after a tenth of the time, ${latest} MB at the end`);
    tell({ done: turns, wrong: wrong.length, early, latest });
    console.log(`${turns} things done, memory ${early} to ${latest} MB, ${wrong.length} wrong`);
    expect(wrong).toEqual([]);
  },
  (MINUTES + 10) * 60_000,
);
