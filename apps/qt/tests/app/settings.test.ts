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
    await section(app, "Appearance");
    // By its name: a row just built is at the page's top until the next frame puts it in its place.
    const name = "Agent Reactions";
    const one: Which = { kind: "AppSwitch", name };
    const first = await app.still(await inIt(app, one), 20_000);
    const was = first.checked === true;
    const before = written(server.root);
    await app.press(first);
    await until("it moved", async () => ((await app.one(one)).checked === true) === !was, 1_000);
    await until("omp's file", () => written(server.root) !== before, 20_000);
    await app.one(await inIt(app, { name: `Reset ${name}` }));
    await app.quit();
    await app.start();
    app.key("ctrl+comma");
    await section(app, "Appearance");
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

check(
  "Default of a number omp keeps as -1 is saved as such, and shown as Default",
  async ({ app, server }) => {
    await app.press(await inIt(app, { name: "Search settings" }));
    app.type("compaction threshold");
    const limit: Which = { kind: "Picker", name: "Compaction Threshold" };
    const pick = async (words: string): Promise<void> => {
      await app.press(await inIt(app, limit));
      await app.press({ says: words, top: true });
      await until(`it says ${words}`, async () => {
        const menu = await app.one(await inIt(app, limit));
        return (await app.all({ kind: "Label", text: words, in: menu })).length > 0;
      });
    };
    await pick("50%");
    await until(
      "50 in omp's file",
      () => /thresholdPercent: 50\b/.test(written(server.root)),
      20_000,
    );
    // Reset comes with the value the server has, and moves the menu to the left.
    await app.one(await inIt(app, { name: "Reset Compaction Threshold" }));
    await pick("Default");
    await until(
      "-1 in omp's file",
      () => /thresholdPercent: -1\b/.test(written(server.root)),
      20_000,
    );
    await app.press(await inIt(app, { name: "Reset Compaction Threshold" }));
    await app.gone(await inIt(app, { name: "Reset Compaction Threshold" }));
    await app.press(await inIt(app, { name: "Search settings" }));
    app.key("ctrl+a", "BackSpace");
  },
);

check(
  "what only omp's terminal reads is behind a line at its page's end, closed at first",
  async ({ app }) => {
    await section(app, "Appearance");
    const fold: Which = { id: "terminal-fold" };
    const toEnd = async (): Promise<void> => {
      // The page is built in parts, as the view comes to them.
      await until("the page's end", async () => {
        app.wheel(await app.one(SHEET), 8);
        return (await app.all(await inIt(app, fold))).length > 0;
      });
      await app.settle();
    };
    await toEnd();
    const line = await app.still(await inIt(app, fold));
    expect(await app.words(fold)).toMatch(/Only in omp's terminal.*\b5\d\b/s);
    // Those further down the page too.
    const rows = async (): Promise<number> =>
      (await app.see("whole")).filter((item) => item.kind === "SettingRow").length;
    const closed = await rows();
    await app.press(line);
    await until("its settings", async () => (await rows()) > closed);
    // The page stays where it was: the line under the pointer is still the one that closes it.
    expect(Math.abs((await app.still(await inIt(app, fold))).y - line.y)).toBeLessThan(2);
    await app.press(await inIt(app, fold));
    await until("them away", async () => (await rows()) === closed);
    // Each page's own is closed when it comes.
    await app.press(await inIt(app, fold));
    await until("them again", async () => (await rows()) > closed);
    await section(app, "Context");
    await toEnd();
    const terminals = async (): Promise<boolean> =>
      (await app.see("whole")).some((item) => item.name === "Idle Compaction Threshold");
    expect(await terminals()).toBe(false);
    await app.press(await inIt(app, fold));
    await until("Context's own", terminals);
    await section(app, "Appearance");
    // The folder's switch does not stand over what no folder has, and the page does not move for it.
    const page = await app.one(SHEET);
    const title = async (text: string): Promise<number> =>
      (await app.still({ kind: "Label", text, in: { ...page, x: page.x + 230 }, at: 0 })).y;
    const before = await title("Appearance");
    await section(app, "App");
    await app.gone(await inIt(app, { text: "Every folder" }));
    await app.one(await inIt(app, { text: "This app's own settings" }));
    expect(await title("App")).toBe(before);
  },
);

check(
  "the themes open from a line each; pointing at one changes nothing, a click makes it yours",
  async ({ app }) => {
    await app.press(await inIt(app, { name: "Search settings" }));
    app.type("themes");
    await app.press(await inIt(app, { name: "Themes: open" }));
    const gallery: Which = { id: "theme-gallery" };
    const cards = async (): Promise<number> =>
      (await app.all({ name: /, your dark theme$/, in: await app.one(gallery) })).length;
    expect(await cards()).toBe(0);
    await app.press({ name: "Dark themes", in: await app.one(gallery) });
    await until("the cards", async () => (await cards()) === 1);
    const words = async (): Promise<string | undefined> =>
      (await app.one({ kind: "Label", text: "Chats", at: 0 })).color;
    const before = await words();
    const other = await app.still({ name: "Dracula", in: await app.one(gallery), at: 0 });
    app.move(other.x + 40, other.y + 40);
    await Bun.sleep(600);
    expect(await words()).toBe(before as string);
    await app.press(other);
    await until("its colours", async () => (await words()) !== before);
    await app.one({ name: "Dracula, your dark theme", in: await app.one(gallery) });
    await app.press({ name: "Tern Dark", in: await app.one(gallery), at: 0 });
    await until("the first colours", async () => (await words()) === before);
    app.key("Escape");
  },
);

check("the tour of the settings goes to a part further down its page", async ({ app }) => {
  if ((await app.all(SHEET)).length > 0) app.key("Escape");
  await app.gone(SHEET);
  await app.press({ name: "What's new", kind: "FootButton" });
  const updates = await app.one({ id: "whats-new-list" });
  // Further down with each update after it.
  const tour = await until("its tour's button", async () => {
    const [about] = await app.all({ text: /^Settings, tidied/ });
    const beside = about && { x: 0, y: about.y - 20, w: 1600, h: about.h + 40 };
    const [button] = beside ? await app.all({ says: "Take the tour", in: beside }) : [];
    if (button !== undefined && !button.seen) return button;
    app.wheel(updates, 2);
    await app.settle();
    return undefined;
  });
  await app.press(tour);
  await app.press({ id: "settings" });
  await app.one({ text: "What matters first" });
  await app.press({ id: "settings-tab-appearance" });
  const words = {
    text: "How omp looks and works when you run it in a terminal. Chats in this app do not use these.",
  };
  const page = await app.one(SHEET);
  const line = await app.still(words);
  expect(line.y + line.h).toBeLessThan(page.y + page.h);
  await app.one({ text: /^What only omp's terminal reads is here/ });
  // The card stands in the middle until its part is found, then above it.
  const next = async (): Promise<Item> => app.still({ says: "Next", at: -1 });
  await until("the card at its part", async () => line.y - (await next()).y < 200);
  await app.press(await next());
  await app.one({ text: "Close settings" });
  app.key("Escape");
  await app.gone(SHEET);
  await app.gone({ text: "Close settings" });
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
  "a setting that is a table has its rows, saved together as omp reads them, and a list has a line each",
  async ({ app, server }) => {
    if ((await app.all(SHEET)).length === 0) app.key("ctrl+comma");
    await section(app, "Interaction");
    // omp's file without the quotes it puts around some texts.
    const file = (wanted: RegExp) =>
      until(`${wanted} in omp's file`, () => wanted.test(written(server.root).replaceAll('"', "")));
    /** A part of the page, turned to as a person looking for it does. */
    const seen = async (which: Which): Promise<Which> => {
      const page = await app.one({ id: "settings-page" });
      await until(`${which.name}`, async () => {
        const at = (await app.all(await inIt(app, which)))[0];
        if (at !== undefined && at.y > page.y && at.y + at.h < page.y + page.h) return true;
        app.wheel(page, 3);
        await app.settle();
        return false;
      });
      return app.still(await inIt(app, which));
    };
    const table = async (name: string): Promise<Which> => ({
      in: await app.still(await seen({ id: "setting-rows", name })),
    });
    const at = (row: number, what = "Tool"): Which => ({ name: `${what}, row ${row}` });
    const pick = async (row: number, choice: string): Promise<void> => {
      await app.press(at(row, "What it may do"));
      await app.press({ says: choice, top: true });
    };
    const fill = async (which: Which, words: string): Promise<void> => {
      await app.press(which);
      app.key("ctrl+a");
      app.type(words);
    };
    const press = async (name: string, button: string): Promise<void> =>
      app.press({ ...(await table(name)), name: button });

    const tools = "Tool Approval Policies";
    await press(tools, "Add");
    await fill(at(1), "bash");
    await pick(1, "Ask");
    await press(tools, "Add");
    await fill(at(2), "bash");
    await press(tools, "Save");
    await app.one({ text: "bash is there twice." });
    app.picture("setting-rows");
    await fill(at(2), "edit");
    await press(tools, "Save");
    await file(/approval:\n {4}bash: prompt\n {4}edit: allow\n/);
    await app.gone({ ...(await table(tools)), name: "Save" });
    // Escape puts back what is kept, and leaves the settings open.
    await fill(at(2), "write");
    app.key("Escape");
    await until("the kept name", async () => (await app.one(at(2))).text === "edit");
    await app.one(SHEET);
    await app.press({ name: "Take bash out" });
    await press(tools, "Save");
    await file(/approval:\n {4}edit: allow\n/);

    await app.press(await seen({ name: "Restricted Folders", kind: "TextArea" }));
    app.type("~/secrets");
    app.key("Return");
    app.type(" ~/keys ");
    await section(app, "Shell");
    await file(/restrictedFolders:\n\s+- ~\/secrets\n\s+- ~\/keys\n/);

    // The rules of commands are a list, in their order.
    const commands = "Bash Approval Patterns";
    for (const [row, match, may] of [
      [1, "git push*", "Ask"],
      [2, "git *", "Block"],
    ] as const) {
      await press(commands, "Add");
      await fill(at(row, "Command"), match);
      await pick(row, may);
    }
    await press(commands, "Save");
    await file(
      /patterns:\n\s+- match: git push\*\n\s+approval: prompt\n\s+- match: git \*\n\s+approval: deny\n/,
    );
    await section(app, "App");
    app.key("Escape");
    await app.gone(SHEET);
  },
  120_000,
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
      const look = words(items);
      // Its list comes a moment before the words in it.
      if (look === "none" && seen.size === 0) return false;
      seen.add(look);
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

check("omp's install hour is said, and set, on this computer's clock", async ({ app, server }) => {
  const settings = join(server.root, "data/omp-update-settings.json");
  // Twelve hours from the server's clock, wherever these tests run ("Etc/GMT-12" is twelve ahead of UTC).
  const here = ((12 - new Date().getTimezoneOffset() / 60 + 35) % 24) - 11;
  const schedule = { version: 1, enabled: true, everyNights: 3 };
  writeFileSync(settings, JSON.stringify({ ...schedule, installHour: 15 }));
  const lastNight = { at: "2026-11-15T06:00:00.000Z", result: "Nothing to do tonight." };
  writeFileSync(
    join(server.root, "data/omp-update.json"),
    JSON.stringify({ version: 1, lastNight }),
  );
  const before = process.env.TZ;
  process.env.TZ = `Etc/GMT${here > 0 ? "-" : "+"}${Math.abs(here)}`;
  try {
    await app.quit();
    await app.start();
    app.key("ctrl+comma");
    await section(app, "App");
    const page = await app.one({ id: "settings-page" });
    const button: Which = { name: /^Install from: / };
    await until("the install hour", async () => {
      const at = (await app.all(button))[0];
      if (at !== undefined && at.y + at.h < page.y + page.h) return true;
      app.wheel(page, 3);
      await app.settle();
      return false;
    });
    await app.one({ text: /passed installs between 3 and 5 a\.m\. Every chat is paused/ });
    await app.settle();
    expect((await app.one(button)).name).toBe("Install from: 3 a.m.");
    await app.press(button);
    await app.settle();
    app.picture("install-hour");
    await app.press({ name: "4 a.m." });
    await until("omp's file", () => /"installHour":\s*16\b/.test(readFileSync(settings, "utf8")));
    await app.one({ text: /passed installs between 4 and 6 a\.m\. Every chat is paused/ });
    app.key("Escape");
  } catch (failure) {
    app.picture("install-hour-failed");
    throw failure;
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
    await app.quit();
    await app.start();
  }
});
