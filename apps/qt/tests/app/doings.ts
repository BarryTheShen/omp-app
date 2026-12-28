import { readFileSync } from "node:fs";
import { type Desktop, type Item, inside, type Which } from "./desktop";
import { railButton } from "./line";
import { filled, type Own } from "./own";
import { until } from "./server";

/** What a person does in the app, each by itself: for a night of use in any order, and for what each leaves in memory. */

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

const PANEL: Which = { id: "side-panel" };
/** The side panel with this one in it. */
export const panelShown = (name: string): Which => ({ ...PANEL, name });
const BOX: Which = { name: "Message", kind: "TextArea", at: -1 };
export const PANELS = [
  "Usage",
  "Subagents",
  "Progress",
  "Jobs",
  "Workbench",
  "Questions",
  "Files",
  "Ports",
  "Browser",
  "Agent access",
];

export async function shows(app: Desktop, place: Which, what: string, least = 0): Promise<Item> {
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
export async function closePanel(app: Desktop): Promise<void> {
  const panel = (await app.all(PANEL))[0];
  if (panel === undefined) return;
  await app.press(railButton(panel.name ?? ""));
  await app.gone(PANEL);
}
/** The Workbench with its list of threads; undefined in a chat that has none. */
export async function openWorkbench(app: Desktop): Promise<Item | undefined> {
  // Another panel may be the one that is open.
  const shown = panelShown("Workbench");
  if ((await app.all(shown)).length === 0) await app.press(railButton("Workbench"));
  await app.one(shown);
  // Twice in 9,915 turns the thread it was left on stood there and was not left: what the looks saw tells why, next time.
  let looks = 0;
  let pressed = 0;
  // The panel's place anew at each look: the first is of one that is still opening.
  return until("the Workbench's list", async () => {
    looks += 1;
    const panel = await app.one(PANEL);
    // It opens on the thread it was left on, once that is read.
    const [back] = await app.all({ kind: "PanelButton", name: "Threads", in: panel });
    if (back !== undefined) {
      pressed += 1;
      await app.press(back);
      await app.settle(300);
    }
    if ((await app.all({ kind: "ThreadRow", in: panel })).length > 0) return { panel };
    const none = { text: /^(?:No (?:(?:open|closed) )?threads|Open a chat to see)/, in: panel };
    return (await app.all(none)).length > 0 ? { panel: undefined } : undefined;
  })
    .then(({ panel }) => panel)
    .catch((failure) => {
      throw new Error(`${failure.message} (${looks} looks, "Threads" pressed ${pressed} times)`);
    });
}

/**
 * Presses the chat row that stands `below` the selected one, scrolled to where the list shows it: pressed where it would
 * be past the list's end, the press went to the card of news under it.
 */
async function pressBelow(app: Desktop, below: number): Promise<void> {
  for (let turns = 0; turns < 30; turns += 1) {
    const items = await app.settle(1_000);
    const rows = items.filter((item) => item.kind === "ChatListRow");
    const from = rows.find((row) => row.selected);
    const list = items.find((item) => item.id === "chat-list");
    if (from === undefined || list === undefined) break;
    const row = rows.find((each) => Math.abs(each.y - from.y - below) < 2);
    // Its middle in the list: under a row cut off at the list's end stands the What's new card.
    if (row?.seen === undefined && row !== undefined && row.y + row.h / 2 < list.y + list.h - 2)
      return app.press(row);
    app.wheel(list, from.y + below > list.y + list.h / 2 ? 2 : -2);
  }
  throw new Error("the chat's row is nowhere in the list");
}

/** The long chat in front, by the search: after some hours the list is full of newer ones. */
export async function longChat(app: Desktop): Promise<void> {
  // It presses the search twice; a press soon after another call's is a triple click's third, which takes no focus.
  await Bun.sleep(500);
  await app.press({ id: "search-chats" });
  app.key("ctrl+a");
  app.type("The long chat");
  // The list changes with each letter: pressed before its last change, another row stood where this one was seen.
  const rows: Which = { kind: "ChatListRow" };
  const long = (row: Item): boolean => /The long chat/.test(row.name ?? "");
  await until("the long chat alone in the list", async () => {
    const all = await app.all(rows);
    return all.length > 0 && all.every(long);
  });
  await app.press(await app.still(rows));
  await until("the long chat to be the one shown", async () =>
    (await app.all(rows)).some((row) => long(row) && row.selected === true),
  );
  await shows(app, { id: "transcript" }, "the long chat");
  await app.press({ id: "search-chats" });
  app.key("ctrl+a", "BackSpace");
}

export interface Doing {
  readonly name: string;
  /** How often, against the others. */
  readonly often: number;
  run(own: Own): Promise<void>;
}
export const DOINGS: readonly Doing[] = [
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
      // The last chat may have been closed just before.
      if ((await app.all({ id: "transcript" })).length === 0) await longChat(app);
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
      let panel = await openWorkbench(app);
      if (panel === undefined) {
        await longChat(app);
        panel = await openWorkbench(app);
      }
      if (panel === undefined) throw new Error("the long chat's Workbench has no threads");
      if (chance() < 0.6) app.wheel(panel, upTo(20) - 6 || 1);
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
    name: "a file",
    often: 4,
    run: async ({ app }) => {
      if ((await app.all(panelShown("Files"))).length === 0) await app.press(railButton("Files"));
      await app.one(panelShown("Files"));
      const panel = await shows(app, PANEL, "Files");
      // Off its button, whose hint lies over the files.
      app.move(panel.x + panel.w / 2, panel.y + panel.h - 10);
      const name = one(["README.md", "plan.md", "long.ts", "short.ts", "output.log", "rows.json"]);
      await app.press(await app.still({ name: name ?? "", kind: "Rectangle", in: panel, at: 0 }));
      // Its words are under its buttons.
      const { y } = await app.one({ name: "Close the file", in: panel });
      const under = { x: panel.x, y: y + 34, w: panel.w, h: panel.y + panel.h - y - 40 };
      await until(
        `words of ${name}`,
        async () => {
          const items = await app.see();
          return items.some((item) => inside(under, item) && (item.text ?? "").trim() !== "");
        },
        15_000,
        40,
      );
      app.wheel(under, upTo(30) + 1);
      await app.settle(1_500);
      if (chance() < 0.3 && name !== undefined && !name.endsWith(".md")) {
        await app.press({ name: "Edit", in: panel });
        app.type("typed ");
        await app.settle(1_500);
        app.key("ctrl+z");
        await app.settle(1_500);
      }
      await app.press({ name: "Close the file", in: panel });
      if (chance() < 0.6) await closePanel(app);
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
      app.key("alt+Left");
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
    name: "another style, and back",
    often: 1,
    run: async ({ app }) => {
      app.key("ctrl+comma");
      const sheet = await app.one({ id: "settings-sheet" });
      const style = one(["Paper", "Console", "Blocks", "Glass", "Roomy"]) ?? "Paper";
      for (const says of [style, "Tern"]) {
        await app.press({ says, in: sheet, at: 0 });
        await app.settle(3_000);
      }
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
      // The list may still go on from a turn of the wheel before this.
      await app.settle(1_000);
      const list = await app.one({ id: "chat-list" });
      const rows = await app.all({ kind: "ChatListRow" });
      const here = rows.find((row) => row.selected);
      // One that is seen together with it, so the way back is too.
      const row = rows.find(
        (row) => !row.selected && !row.seen && Math.abs(row.y - (here?.y ?? 0)) < list.h / 2,
      );
      if (row === undefined || here === undefined) {
        app.key("ctrl+a", "BackSpace");
        return;
      }
      await app.press(row);
      await until("the other chat", async () => (await app.one(BOX)).text !== words);
      await app.settle(500);
      // By its place, as many chats have the same name after some hours.
      await pressBelow(app, here.y - row.y);
      await until("the words again", async () => (await app.one(BOX)).text === words, 15_000);
      await app.press(BOX);
      app.key("ctrl+a", "BackSpace");
    },
  },
  {
    name: "back through what was shown, and forward",
    often: 4,
    run: async ({ app }) => {
      const steps = upTo(4) + 1;
      for (const key of ["alt+Left", "alt+Right"])
        for (let at = 0; at < steps; at += 1) {
          app.key(key);
          await app.settle(400);
        }
      await shows(app, { id: "chat-list" }, "the list");
      if ((await app.all({ id: "dashboard" })).length > 0) app.key("alt+Left");
      await app.gone({ id: "dashboard" });
    },
  },
  {
    name: "a second window",
    often: 4,
    run: async ({ app }) => {
      await app.second();
      await app.one({ text: "What are we working on?" });
      await app.closeSecond();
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
/** One of them, by how often each is done; the same `OMP_TEST_SEED` gives the same row. */
export function next(): Doing {
  let at = chance() * ALL;
  for (const doing of DOINGS) {
    at -= doing.often;
    if (at < 0) return doing;
  }
  return DOINGS[0] as Doing;
}

/** What the app has of the computer's memory, in MB. */
export const megabytes = (pid: number): number => {
  const said = /^VmRSS:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1];
  return Math.round(Number(said ?? 0) / 1024);
};
