import { expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Desktop, Item, Which } from "./desktop";
import { until } from "./server";
import { world } from "./world";

/** Settings: what the web's `v2-settings`, `v2-look` and `v2-look-scope` specs check, in the desktop app. */
const check = world({ size: [1600, 900] });

const SHEET: Which = { id: "settings-sheet" };
const inIt = async (app: Desktop, which: Which): Promise<Which> => ({
  ...which,
  in: await app.one(SHEET),
});
const section = async (app: Desktop, name: string): Promise<void> =>
  app.press(await inIt(app, { kind: "ItemDelegate", name: new RegExp(`^${name}(?:,|$)`) }));
/** omp's own file of settings, as it stands. */
const written = (root: string): string => {
  const path = join(root, "agent/config.yml");
  return existsSync(path) ? readFileSync(path, "utf8") : "";
};

check(
  "a switch moves at once, is written to omp's file, is marked with Reset, and stays after a start",
  async ({ app, server }) => {
    app.key("ctrl+comma");
    await section(app, "Interaction");
    // Once the page stands: a row just built is at the page's top until the next frame puts it in its place.
    const first = await app.still(await inIt(app, { kind: "AppSwitch", at: 0 }), 20_000);
    const name = first.name ?? "";
    const one: Which = { kind: "AppSwitch", name };
    const was = first.checked === true;
    const before = written(server.root);
    await app.press(first);
    await until("it moved", async () => ((await app.one(one)).checked === true) === !was, 1_000);
    await until("omp's file", () => written(server.root) !== before, 20_000);
    await app.one(await inIt(app, { name: `Reset ${name}` }));
    await app.quit();
    await app.start();
    app.key("ctrl+comma");
    await section(app, "Interaction");
    expect((await app.one(one, 20_000)).checked === true).toBe(!was);
    await app.press(await inIt(app, { name: `Reset ${name}` }));
    await until("it back", async () => ((await app.one(one)).checked === true) === was, 10_000);
    await app.gone(await inIt(app, { name: `Reset ${name}` }));
  },
  90_000,
);

check("search finds a setting by its words, in every section", async ({ app }) => {
  await app.press(await inIt(app, { name: "Search settings" }));
  app.type("thinking");
  await until("what it found", async () => {
    const words = (await app.words(SHEET)) ?? "";
    return /thinking/i.test(words) && !/This server runs/.test(words);
  });
  app.key("ctrl+a");
  app.type("no such setting at all");
  await app.one(await inIt(app, { text: /^No settings match/ }));
  app.key("ctrl+a", "BackSpace");
});

check("light and dark change the whole window at once, and stay after a start", async ({ app }) => {
  if ((await app.all(SHEET)).length > 0) app.key("Escape");
  await app.gone(SHEET);
  const words = async (): Promise<string | undefined> =>
    (await app.all({ kind: "Label", in: await app.one({ id: "chat-list" }), at: 0 }))[0]?.color;
  const dark = await words();
  await app.press({ name: /^Light/, at: -1 });
  await until("light words", async () => (await words()) !== dark, 2_000);
  const light = await words();
  await app.quit();
  await app.start();
  expect(await words()).toBe(light as string);
  await app.press({ name: /^Dark/, at: -1 });
  await until("dark words", async () => (await words()) === dark, 2_000);
});

check(
  "a theme pressed at once after a start stays, though the server's look was not read yet",
  async ({ app }) => {
    await app.quit();
    await app.start();
    const words: Which = { text: "Chats", kind: "Label" };
    await app.press({ kind: "ToolButton", name: "Light" });
    await until("light", async () => (await app.all(words))[0]?.color === "#6a6c74", 5_000);
    await Bun.sleep(2_500);
    expect((await app.one(words)).color).toBe("#6a6c74");
    await app.press({ kind: "ToolButton", name: "Dark" });
  },
);

check(
  "another style is there whole, also when others are chosen halfway, and after a start",
  async ({ app }) => {
    // It comes in steps (`Theme.step`): where each word of the sheet stands says whether all were taken.
    const drawn = async (): Promise<string> => {
      await app.settle();
      const words = await app.all(await inIt(app, { kind: "Label" }));
      return words.map((at) => `${at.text} ${at.x},${at.y} ${at.w}x${at.h} ${at.color}`).join("\n");
    };
    const choose = async (says: string): Promise<void> =>
      app.press(await inIt(app, { says, at: 0 }));
    await app.settle(1_500);
    app.key("ctrl+comma");
    await app.one(await inIt(app, { says: "Paper", at: 0 }));
    // The page is made a little at a time.
    await Bun.sleep(1_500);
    const tern = await drawn();
    await choose("Paper");
    await Bun.sleep(1_500);
    const paper = await drawn();
    expect(paper === tern).toBe(false);
    const places = new Map<string, Item>();
    for (const says of ["Tern", "Paper", "Roomy"])
      places.set(says, await app.one(await inIt(app, { says, at: 0 })));
    for (const says of ["Tern", "Roomy", "Paper", "Tern"]) {
      const at = places.get(says);
      if (at !== undefined) await app.press(at);
      await Bun.sleep(40);
    }
    await Bun.sleep(1_500);
    expect(await drawn()).toBe(tern);
    await choose("Paper");
    await Bun.sleep(1_500);
    await app.quit();
    await app.start();
    app.key("ctrl+comma");
    await app.one(await inIt(app, { says: "Paper", at: 0 }));
    await Bun.sleep(1_500);
    expect(await drawn()).toBe(paper);
    await choose("Tern");
    await Bun.sleep(1_500);
    app.key("Escape");
    await app.gone(SHEET);
  },
);

check(
  "a start shows the look shown last from its first frame, with no server to ask, and one chosen elsewhere meanwhile once it answers",
  async ({ app, server }) => {
    const OFF: Which = { name: /Connection: (?:Reconnecting|Disconnected)/ };
    const file = join(server.root, "data/app-look.json");
    /** The words over the chats of the last window: their colour is the theme's, their size the style's. */
    const words = (items: readonly Item[]): string => {
      const lists = items.filter((item) => item.id === "chat-list");
      const from = items.indexOf(lists.at(-1) as Item);
      const found = items
        .slice(from)
        .find((item) => item.kind === "Label" && item.text === "Chats");
      return found === undefined ? "none" : `${found.color} ${found.px} px`;
    };
    const now = async (): Promise<string> => words(await app.see());
    await app.settle();
    app.key("ctrl+comma");
    await app.press(await inIt(app, { says: "Tern", at: 0 }));
    await Bun.sleep(1_000);
    const tern = await now();
    await app.press(await inIt(app, { says: "Roomy", at: 0 }));
    app.key("Escape");
    await app.gone(SHEET);
    await app.press({ name: /^Light/, at: -1 });
    await until(
      "the server has it",
      () => /roomy/.test(readFileSync(file, "utf8")) && /"light"/.test(readFileSync(file, "utf8")),
    );
    await Bun.sleep(1_000);
    const roomy = await now();
    const [ternColour, ternSize] = tern.split(" ");
    expect(roomy).not.toContain(ternColour as string);
    expect(roomy).not.toContain(` ${ternSize} px`);

    await app.quit();
    await server.halt();
    await app.start({ settled: false, first: true });
    expect(words(app.first)).toBe(roomy);
    await app.one(OFF, 20_000);
    expect(await now()).toBe(roomy);

    // Another window, still with no server.
    app.key("ctrl+shift+n");
    const seen = new Set<string>();
    const second = async (): Promise<boolean> => {
      const items = await app.see();
      if (items.filter((item) => item.id === "chat-list").length < 2) return false;
      seen.add(words(items));
      return true;
    };
    await until("the second window", second);
    for (let look = 0; look < 20; look += 1) await second();
    expect([...seen]).toEqual([roomy]);

    // Another device chose meanwhile.
    writeFileSync(
      file,
      `${JSON.stringify({ version: 1, look: { style: "tern", themeMode: "dark" } })}\n`,
    );
    await server.run();
    await until("the look of every device", async () => (await now()) === tern, 40_000);
    await app.quit();
    await server.halt();
    await app.start({ settled: false, first: true });
    expect(words(app.first)).toBe(tern);
    await server.run();
  },
  120_000,
);
