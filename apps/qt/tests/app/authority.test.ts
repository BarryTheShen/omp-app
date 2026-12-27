import { expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Desktop, type Item, STILL_MS, type Which } from "./desktop";
import { type Server, serverHas, until } from "./server";
import { world } from "./world";

// Whose word counts: what the web's `v2-quotes.spec.ts` checks, in the desktop app. A server from before that has none of it.
const check = serverHas("host.quotes")
  ? world({ size: [1600, 900] })
  : (name: string) => test.skip(name, () => undefined);

const SHEET: Which = { id: "settings-sheet" };
const PANEL: Which = { id: "side-panel" };
const REPLY: Which = { kind: "TextArea", name: "Write in the thread" };
const CARD: Which = { id: "quote" };
const FIELD: Which = { name: "What needs your yes, one a line" };
const SAVE: Which = { name: "Save what needs your yes" };
const NOTICE: Which = { id: "words-notice" };
const NOT_YET = /^What is written on it does not count as your word yet/;
const WORDS = "The letter may go out on Friday, not before.";

/** The agent calls one of its tools: what it said. */
async function tool(app: Desktop, name: string, args: object, said: RegExp): Promise<string> {
  await app.say(`call_tool ${name} ${JSON.stringify(args)}`);
  const told = await app.one({ text: said, in: await app.transcript(), at: -1 }, 40_000);
  return said.exec(told.text ?? "")?.[1] ?? "";
}
/** A thread of the chat in front, from the Workbench's list. */
async function thread(app: Desktop, title: string): Promise<Item> {
  if ((await app.all(REPLY)).length > 0) await app.press({ kind: "PanelButton", name: "Threads" });
  await app.press({ kind: "ThreadRow", name: new RegExp(`^${title},`) });
  await app.one(REPLY);
  return app.one(PANEL);
}
/** Settings, at the section that a search for these words leads to. */
async function section(app: Desktop, words: string): Promise<Item> {
  if ((await app.all(SHEET)).length === 0) app.key("ctrl+comma");
  await app.press({ name: "Search settings", kind: "Field" });
  app.key("ctrl+a");
  app.type(words);
  await app.settle();
  app.key("Return");
  await app.settle(2_000);
  return app.one(SHEET);
}
const listOnServer = (server: Server): string => join(server.root, "data/seal/your-yes.json");

check(
  "your own words stand under what a chat posts, and a press goes to where you said them",
  async ({ app }) => {
    await app.newChat();
    const opened = /tool said: Opened thread ([a-z0-9]+)/;
    const first = { title: "The landlord", kind: "task", text: "Write to the landlord." };
    const landlord = await tool(app, "thread_open", first, opened);
    await app.press({ kind: /RailButton|ToolButton/, name: /^Workbench/, top: true });
    await thread(app, "The landlord");
    await app.press(REPLY);
    app.type(WORDS);
    app.key("Return");
    await app.gone({ ...REPLY, text: WORDS });
    await app.one({ text: WORDS, in: await app.one(PANEL) });
    // More than a view of it under them: the thread opens at its end.
    const long = Array.from({ length: 30 }, (_, at) => `Step ${at + 1} of the letter.`);
    await tool(
      app,
      "thread_update",
      { id: landlord, text: long.join("\n\n") },
      /tool said: Posted e3 to thread/,
    );

    const second = {
      title: "Send the letter",
      kind: "task",
      text: "To do on Friday.",
      quotes: [{ thread: landlord, entry: "e2" }],
    };
    const sent = /tool said: Opened thread ([a-z0-9]+) "Send the letter"/;
    const id = await tool(app, "thread_open", second, sent);
    await thread(app, "Send the letter");
    const card = await app.one(CARD);
    expect(card.name).toMatch(/^You in “The landlord” · .+, The letter may go out on Friday/);

    // Posted while the thread is open, its card comes with it.
    const told = "Keep the name of the bank out of every file.";
    await app.say(told);
    await app.one({ text: told, in: await app.transcript() });
    const update = { id, text: "Written.", quotes: [{ chat: "this", words: told }] };
    await tool(app, "thread_update", update, /tool said: Posted e2 to thread/);
    await app.one({ ...CARD, name: new RegExp(told) }, 20_000);
    app.picture("quotes");

    await app.press({ ...CARD, name: /^You in “The landlord”/ });
    await app.gone(CARD);
    const panel = await app.one(PANEL);
    const words = await app.still({ text: WORDS, in: panel }, 20_000);
    expect(words.y).toBeGreaterThan(panel.y);
    expect(await app.all({ text: /Step 30 of the letter/, in: panel })).toEqual([]);
    expect(await app.stood()).toBeLessThanOrEqual(STILL_MS);

    // Closed and opened again, the card is there as the thread is.
    await app.quit();
    await app.start();
    if ((await app.all(PANEL)).length === 0)
      await app.press({ kind: /RailButton|ToolButton/, name: /^Workbench/, top: true });
    await thread(app, "Send the letter");
    await app.one({ ...CARD, name: /^You in “The landlord”/ }, 20_000);
  },
  180_000,
);

check(
  "what needs your yes is found in the settings, changed and saved",
  async (where) => {
    const { app, server } = where;
    await section(app, "needs your yes");
    await app.one(FIELD);
    app.picture("your-yes");
    await app.press(FIELD);
    app.key("ctrl+a");
    app.type("Paying for anything");
    await app.press(SAVE);
    await until(
      "the list on the server",
      () =>
        existsSync(listOnServer(server)) &&
        readFileSync(listOnServer(server), "utf8").includes("Paying for anything"),
    );
    await app.press({ name: "Close", in: await app.one(SHEET) });

    // A program writes into the server's file: the app's own list holds, and the settings say it.
    await server.halt();
    const kept = JSON.parse(readFileSync(listOnServer(server), "utf8"));
    writeFileSync(listOnServer(server), JSON.stringify({ ...kept, lines: [] }));
    await server.run();
    await section(app, "needs your yes");
    await app.one({ text: /^Your list was changed by a program/ }, 30_000);
    await app.press(SAVE);
    await app.gone({ text: /^Your list was changed by a program/ });
    await app.press({ name: "Close", in: await app.one(SHEET) });
  },
  120_000,
);

check(
  "a device the server's own command let in is said to be yours",
  async ({ app, server }) => {
    const origin = `http://127.0.0.1:${server.port}`;
    const body = {
      code: server.code(),
      name: "Second laptop",
      kind: "desktop-window",
      keep: "host",
    };
    const paired = await fetch(`${origin}/pair/code`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(((await paired.json()) as { status: string }).status).toBe("paired");
    const sheet = await section(app, "devices");
    const mine: Which = { name: "It is mine" };
    for (let turn = 0; turn < 20 && (await app.all(mine)).length === 0; turn += 1) {
      app.wheel(sheet, 2);
      await app.settle(1_000);
    }
    // The first device that was paired counts by itself.
    expect((await app.all({ text: NOT_YET })).length).toBe(1);
    app.picture("devices-counted");
    await app.press(mine);
    await app.gone({ text: NOT_YET }, 1_000);
    // The server has it: read anew, it stays so.
    await app.settle();
    await app.quit();
    await app.start();
    await section(app, "devices");
    await app.one({ text: "Pair a new device" });
    await Bun.sleep(3_500);
    expect(await app.all({ text: NOT_YET })).toEqual([]);
    await app.press({ name: "Close", in: await app.one(SHEET) });
  },
  120_000,
);

check(
  "what the server tells your own words by is replaced there: the app says so until you know",
  async ({ app, server }) => {
    // The one it saw first is known without a word.
    const known = join(app.root, "home/.local/state/omp-desktop/words-marks.json");
    await until("the first one known", () => existsSync(known), 30_000);
    expect(await app.all(NOTICE)).toEqual([]);
    await server.halt();
    rmSync(join(server.root, "data/seal"), { recursive: true });
    await server.run();
    await app.one(NOTICE, 60_000);
    app.picture("words-notice");
    await app.press({ name: "I set it up anew" });
    await app.gone(NOTICE, 1_000);
    const was = readFileSync(known, "utf8");
    // The next start finds nothing new.
    await app.quit();
    await app.start();
    await Bun.sleep(8_000);
    expect(await app.all(NOTICE)).toEqual([]);
    expect(readFileSync(known, "utf8")).toBe(was);
  },
  180_000,
);
