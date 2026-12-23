import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cp, mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { faults } from "./audit";
import { Desktop, type Item, inside, keep } from "./desktop";
import { chatFiles, railButton } from "./line";
import { Server, until } from "./server";

/**
 * The app with what a person has after months of it, in a window as large as theirs: a chat of thousands of entries and
 * hundreds of threads. The first version that opened these stood still for good after a few of them, with every other test
 * green. `OMP_TEST_DATA` holds a copy: `threads/` as a server keeps them, and `chats/<id>.jsonl`, the chat that owns them.
 */
const DATA = process.env.OMP_TEST_DATA ?? "";
const has = existsSync(join(DATA, "chats")) && readdirSync(join(DATA, "chats")).length > 0;
const SIZE = [2560, 1370] as const;
/** The window may stand still this long at most, whatever is opened or scrolled (on the test machine). */
const STILL = Number(process.env.OMP_TEST_STILL_MS ?? 250);
const THREADS = Number(process.env.OMP_TEST_THREADS ?? 60);
const TITLE = "The long chat";

let server: Server | undefined;
let app: Desktop | undefined;
const up = (): Desktop => {
  if (app === undefined) throw new Error("the app did not open");
  return app;
};

beforeAll(async () => {
  if (!has) return;
  server = await Server.start();
  // A first chat, for the folder the server keeps its chats in.
  app = await Desktop.open(server, { size: SIZE });
  await app.newChat();
  await app.say("hello");
  await app.one({ kind: "Rich", text: "pong" }, 20_000);
  const first = await until("the first chat's file", () => chatFiles(server as Server)[0], 20_000);
  await server.halt();
  await cp(join(DATA, "threads"), join(server.root, "data/threads"), { recursive: true });
  for (const name of readdirSync(join(DATA, "chats"))) {
    const text = readFileSync(join(DATA, "chats", name), "utf8").replace(
      "@@FOLDER@@",
      server.folder,
    );
    const file = join(first.path, "..", `2026-10-29T05-48-34-754Z_${name}`);
    await mkdir(join(file, ".."), { recursive: true });
    await writeFile(file, text);
    await utimes(file, new Date(), new Date());
  }
  await server.run();
  try {
    await app.press({ kind: "ChatListRow", name: new RegExp(TITLE) }, { withinMs: 60_000 });
    const chat = await app.one({ id: "transcript" });
    await until("its words", async () => filled(await up().see(), chat) > 0.15, 60_000);
  } catch (failure) {
    await keep(app, "own opening");
    throw failure;
  }
}, 300_000);
afterAll(async () => {
  await app?.quit();
  await server?.stop();
}, 30_000);

const check = (name: string, run: (app: Desktop) => Promise<void>, within = 600_000): void => {
  test.if(has)(
    name,
    async () => {
      try {
        await run(up());
      } catch (failure) {
        await keep(up(), `own ${name}`).catch(() => undefined);
        throw failure;
      }
    },
    within,
  );
};
/** How much of a place has something in it, by the rows of 40 px that hold words or a picture. */
const filled = (items: readonly Item[], place: Item): number => {
  const rows = new Set<number>();
  for (const item of items) {
    if (!inside(place, item) || (item.text ?? "").trim() === "") continue;
    const at = item.seen ?? item;
    for (let y = Math.floor(at.y / 40); y <= Math.floor((at.y + at.h) / 40); y += 1) rows.add(y);
  }
  return rows.size / Math.ceil(place.h / 40);
};

check("the long chat opens at its end, full of its words", async (app) => {
  const chat = await app.transcript();
  await app.settle();
  expect(filled(await app.see(), chat)).toBeGreaterThan(0.15);
  // The next older messages follow by themselves, as the view is taller than the newest ones.
  await until(
    "the messages above",
    async () => (await app.all({ text: /^Loading earlier/, in: chat })).length === 0,
    20_000,
  );
});

check(
  "the wheel goes up through the long chat and back without a halt or an empty screen",
  async (app) => {
    const over: string[] = [];
    const chat = await app.transcript();
    await app.stood();
    for (const [way, notches] of [
      ["up", -8],
      ["down", 8],
    ] as const)
      for (let turn = 1; turn <= 25; turn += 1) {
        app.wheel(chat, notches);
        await Bun.sleep(120);
        const still = await app.stood();
        const full = filled(await app.see(), chat);
        if (still > STILL) over.push(`${way} ${turn}: stood still ${still} ms`);
        if (full < 0.15) {
          await Bun.sleep(700);
          const later = filled(await app.see(), chat);
          if (later < 0.15) {
            await keep(app, `own empty ${way} ${turn}`);
            over.push(`${way} ${turn}: ${Math.round(later * 100)} % of the chat has words`);
          }
        }
      }
    expect(over).toEqual([]);
  },
);

check(
  "each thread opens at once with all its entries, however many were opened before",
  async (app) => {
    await app.press(railButton("Workbench"));
    const edge = await app.one({ name: /Resize the side panel/ });
    app.drag([edge.x + edge.w / 2, 700], [1610, 700]);
    await app.settle();
    const panel = await app.one({ id: "side-panel" });
    const over: string[] = [];
    const opened = new Set<string>();
    const waits: number[] = [];
    const stills: number[] = [];
    for (let screen = 0; opened.size < THREADS && screen < 60; screen += 1) {
      const rows = (await app.all({ kind: "ThreadRow", in: panel })).filter(
        (row) => row.seen === undefined,
      );
      const fresh = rows.filter((row) => !opened.has(row.name ?? ""));
      if (fresh.length === 0 && rows.length > 0) {
        app.wheel(panel, 10);
        await app.settle(1_500);
        continue;
      }
      const row = fresh[0];
      if (row === undefined) break;
      const name = row.name ?? "";
      opened.add(name);
      await app.stood();
      const from = Date.now();
      await app.press(row);
      const shown = await until(
        "the thread",
        async () => {
          const items = await app.see();
          const list = items.find((item) => item.id === "thread-entries");
          return list !== undefined && filled(items, list) > 0 ? { items, list } : undefined;
        },
        8_000,
        15,
      ).catch(() => undefined);
      waits.push(Date.now() - from);
      await Bun.sleep(400);
      let still = await app.stood();
      if (shown === undefined) {
        await keep(app, `own thread empty ${opened.size}`);
        over.push(`${name}: empty after 8 s`);
      } else {
        // To its other end and back: every entry on the way is there.
        for (const notches of [-15, -15, 15, 15]) {
          app.wheel(shown.list, notches);
          await Bun.sleep(150);
          const full = filled(await app.see(), shown.list);
          if (full === 0) {
            await keep(app, `own thread hole ${opened.size}`);
            over.push(`${name}: nothing shown while scrolling`);
          }
        }
        still = Math.max(still, await app.stood());
        const laid = faults(await app.settle(1_000), app.size);
        if (laid.length > 0) {
          await keep(app, `own thread layout ${opened.size}`);
          over.push(...laid.slice(0, 3).map((one) => `${name}: ${one}`));
        }
      }
      stills.push(still);
      if (still > STILL) over.push(`${name}: stood still ${still} ms`);
      // In a panel as wide as this one the list stands beside the thread.
      if ((await app.all({ kind: "PanelButton", name: "Threads" })).length > 0) {
        await app.press({ kind: "PanelButton", name: "Threads" });
        await app.gone({ name: "Write in the thread", kind: "TextArea" });
      }
    }
    const at = (all: number[], part: number): number =>
      [...all].sort((a, b) => a - b)[Math.min(all.length - 1, Math.floor(all.length * part))] ?? 0;
    console.log(
      `threads ${opened.size} | there: middle ${at(waits, 0.5)}, worst ${at(waits, 1)} | still: middle ${at(stills, 0.5)}, worst ${at(stills, 1)}`,
    );
    expect(opened.size).toBeGreaterThan(20);
    expect(over).toEqual([]);
  },
  1_200_000,
);
