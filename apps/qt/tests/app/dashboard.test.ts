import { expect } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Desktop, Item, Which } from "./desktop";
import { saidOnServer } from "./line";
import { type Server, until } from "./server";
import { world } from "./world";

/** The dashboard's parts, as the web's `v2-dashboard*`, `v2-tasks` and `v2-todos` specs check them. */
const check = world({ size: [1600, 900], server: { before: twoWeeksOfUse } });

/** A slow moment on each of the last fourteen days. */
async function twoWeeksOfUse(server: Server): Promise<void> {
  const dir = join(server.root, "state/omp-app/moments");
  await mkdir(dir, { recursive: true });
  for (let back = 0; back < 14; back += 1) {
    const t = new Date(Date.now() - back * 86_400_000).toISOString();
    const who = { t, device: "browser-blink", id: "d1", app: "index-a.js", server: "0.3.1" };
    const day = [
      { ...who, ev: "use", ms: 600_000 },
      { ...who, ev: "moment", type: "hitch", ms: 300, noticed: true, blame: "app", why: "" },
    ];
    const lines = day.map((line) => `${JSON.stringify(line)}\n`).join("");
    await writeFile(join(dir, `${t.slice(0, 10)}.jsonl`), lines);
  }
}

const AREA: Which = { id: "dashboard" };
const tab = async (app: Desktop, name: string): Promise<void> =>
  app.press({ text: name, kind: "Label", in: await app.one(AREA), at: 0 });
const inIt = async (app: Desktop, which: Which): Promise<Which> => ({
  ...which,
  in: await app.one(AREA),
});

check("the overview counts the chats that run and what they did", async ({ app }) => {
  await app.newChat();
  await app.say("hello");
  await app.one({ kind: "Rich", text: "pong" }, 20_000);
  app.key("ctrl+shift+d");
  await app.one(await inIt(app, { text: "Chats running" }), 20_000);
  await app.one(await inIt(app, { text: /^[1-9]\d* requests?$/, at: 0 }), 30_000);
});

check(
  "a to-do is added, begun, edited, done and taken away, and the change taken back",
  async ({ app }) => {
    await tab(app, "To do");
    await app.press(await inIt(app, { name: "New to-do" }));
    app.type("Buy the tickets");
    app.key("Return");
    // In the list: the field holds the same words until the server has them.
    const item = await app.still(await inIt(app, { text: "Buy the tickets", kind: "Label" }));
    app.move(item.x + 20, item.y + item.h / 2);
    await app.press(await inIt(app, { name: "Edit Buy the tickets" }));
    const title: Which = { name: "Title", kind: /Field|TextInput/ };
    await until("its title's field", async () => (await app.all(title)).length > 0);
    await app.press(title);
    app.key("ctrl+a");
    app.type("Buy two tickets");
    await app.press(await inIt(app, { says: "Save", kind: /Button/, at: 0 }));
    await app.one(await inIt(app, { text: "Buy two tickets" }));
    await app.press(await inIt(app, { name: "Done: Buy two tickets" }));
    await app.gone(await inIt(app, { name: "Done: Buy two tickets" }));
    await app.press(await inIt(app, { text: "Done", kind: "Label", at: 0 }));
    await app.one(await inIt(app, { text: "Buy two tickets" }));
  },
  90_000,
);

check(
  "a to-do removed while its editor is open keeps the editor, and can be added again as written",
  async ({ app }) => {
    await tab(app, "To do");
    // The filter was left at Done.
    await app.press(await inIt(app, { text: "To do", kind: "Label", at: 1 }));
    await app.press(await inIt(app, { name: "New to-do" }));
    app.type("Call the shop");
    app.key("Return");
    const item = await app.still(await inIt(app, { text: "Call the shop", kind: "Label" }));
    app.move(item.x + 20, item.y + item.h / 2);
    await app.press(await inIt(app, { name: "Edit Call the shop" }));
    const title: Which = { name: "Title", kind: /Field|TextInput/ };
    await until("its title's field", async () => (await app.all(title)).length > 0);
    await app.press(title);
    app.key("ctrl+a");
    app.type("Call the shop at nine");
    await app.press(await inIt(app, { name: "Remove Call the shop" }));
    await app.one(await inIt(app, { text: "This item was removed meanwhile." }));
    await app.press(await inIt(app, { says: "Add it again" }));
    await app.gone(await inIt(app, { says: "Add it again" }));
    await app.one(await inIt(app, { text: "Call the shop at nine", kind: "Label" }));
  },
  60_000,
);

check(
  "a task waits for its time, and Send now sends it",
  async ({ app, server }) => {
    await tab(app, "Tasks");
    await app.press(await inIt(app, { says: "New task" }));
    await app.press(await inIt(app, { name: "Message", kind: /Area|Edit/ }));
    app.type("sent from the tasks");
    await app.press(await inIt(app, { says: "At a time", kind: /RadioButton/ }));
    // The clock makes the form longer than what is seen of it.
    app.wheel(await app.one(await inIt(app, { name: "Day" })), 3);
    await app.settle();
    await app.press(await inIt(app, { says: "Queue it" }));
    await app.gone(await inIt(app, { says: "Queue it" }));
    await tab(app, "Tasks");
    // An hour from now, as the form offers: it waits.
    await app.one(await inIt(app, { text: "sent from the tasks" }));
    await Bun.sleep(2_000);
    expect(saidOnServer(server, "sent from the tasks")).toBe(0);
    await app.press(await inIt(app, { says: "Send now" }));
    await until("it in a chat", () => saidOnServer(server, "sent from the tasks") === 1, 40_000);
    await app.gone(await inIt(app, { says: "Send now" }));
  },
  90_000,
);

check("the statistics change with their range", async ({ app }) => {
  await tab(app, "Statistics");
  // By the hour over a day, by the day over a month; both with the requests made here.
  for (const [range, by] of [
    ["24 hours", /^Cost per hour/],
    ["30 days", /^Cost per day/],
  ] as const) {
    await app.press(await inIt(app, { says: range, kind: /Button|Segment|Label/, at: 0 }));
    await app.one(await inIt(app, { text: by, at: 0 }), 30_000);
    await until(
      "its numbers",
      async () => {
        const words = await app.words(AREA);
        return words !== null && /Requests\n[1-9]/.test(words);
      },
      30_000,
    );
  }
});

check("the speed page draws what the devices told", async ({ app }) => {
  await tab(app, "Speed");
  await until(
    "its words",
    async () => {
      const words = await app.words(AREA);
      return words !== null && words.split("\n").length > 10;
    },
    30_000,
  );
  expect(await app.stood()).toBeLessThan(200);
});

check(
  "the speed graph writes as many days as stand side by side, however narrow it is",
  async ({ app }) => {
    const today = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const days = async (): Promise<Item[]> =>
      (await app.all(await inIt(app, { kind: "Label", text: /^[A-Z][a-z]{2} \d{1,2}$/ }))).sort(
        (a, b) => a.x - b.x,
      );
    const written: number[] = [];
    for (const width of [1600, 1100, 900, 760]) {
      await app.resize(width, 900);
      // Its part stands elsewhere on the page now.
      await tab(app, "Speed");
      await until("its days", async () => (await days()).length > 2, 20_000);
      await app.settle();
      const shown = await days();
      written.push(shown.length);
      expect(shown.at(-1)?.text).toBe(today);
      for (const [at, day] of shown.entries())
        expect(day.x, `${day.text} at ${width} px`).toBeGreaterThan(
          at === 0 ? 0 : (shown[at - 1] as Item).x + (shown[at - 1] as Item).w,
        );
      app.picture(`speed-${width}`);
    }
    await app.resize(1600, 900);
    // All fourteen where there is room, fewer elsewhere.
    expect(Math.max(...written)).toBe(14);
    expect(Math.min(...written)).toBeLessThan(14);
  },
);

/** The clock `minutes` from now as a rule's hours take it: the server runs beside the test, in its zone. */
const clock = (minutes: number): string =>
  new Date(Date.now() + minutes * 60_000).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

check(
  "the chats a rule holds are listed with no order to change, and Continue now and Skip let one go",
  async ({ app }) => {
    // A second chat: the first tests' one is held too.
    await app.newChat();
    await app.say("hello again");
    await app.one({ kind: "Rich", text: "pong" }, 20_000);
    app.key("ctrl+shift+d");
    await tab(app, "Usage");
    /** Its part, once the page is scrolled to where it is whole. */
    const seen = async (which: Which, up = false): Promise<Item> => {
      const area = await app.one(AREA);
      let at: Item | undefined;
      await until(`${JSON.stringify(which)} in sight`, async () => {
        at = (await app.all(await inIt(app, which)))[0];
        if (at !== undefined && at.y > area.y + 60 && at.y + at.h < area.y + area.h) return true;
        app.wheel(area, up || (at !== undefined && at.y <= area.y + 60) ? -2 : 2);
        await app.settle();
        return false;
      });
      return at as Item;
    };
    const press = async (which: Which, up = false): Promise<void> => {
      await seen(which, up);
      await app.press(await inIt(app, which));
    };
    const type = async (name: string, words: string): Promise<void> => {
      await press({ name, kind: /Field/ });
      app.key("ctrl+a");
      app.type(words);
    };
    await press({ says: "New rule" });
    await type("Name", "Day hours");
    // The hours are on in a new rule, and so is the 5-hour window, which no test's account has.
    await type("From", clock(-2));
    await type("To", clock(60));
    await press({ says: "Every chat, also those started later" });
    await press({ says: "Save rule" });

    await seen({ text: /Day hours: inside its hours until/, at: 0 });
    const held = async (): Promise<number> =>
      (await app.all(await inIt(app, { name: "Continue now", kind: "Plain" }))).length;
    await until("both chats held", async () => (await held()) === 2, 60_000);
    await seen({ text: "Skip leaves a chat paused for you to resume." });
    await app.one(await inIt(app, { text: "Held chats" }));
    expect(await app.all(await inIt(app, { says: /^Move |^Continues at / }))).toEqual([]);
    app.picture("held-chats");
    await press({ says: "Continue now", at: 0 });
    await until("one let go", async () => (await held()) === 1, 30_000);
    await press({ says: "Skip", at: 0 });
    await app.one(await inIt(app, { text: /^No chat is held/ }), 30_000);
    // The rule stands over the list.
    await press({ says: "Remove" }, true);
    await app.one(await inIt(app, { text: /^No rules yet/ }), 30_000);
  },
  180_000,
);

check(
  "every part of the dashboard scrolls to its end without a halt",
  async ({ app }) => {
    for (const name of [
      "Overview",
      "Workbench",
      "Chats",
      "Tasks",
      "Usage",
      "Statistics",
      "Speed",
      "To do",
    ]) {
      await tab(app, name);
      await until(`${name}'s words`, async () => (await app.words(AREA)) !== null, 30_000);
      await app.settle();
      await app.stood();
      const area = await app.one(AREA);
      app.move(area.x + area.w / 2, area.y + area.h - 60);
      for (let turn = 0; turn < 12; turn += 1) app.wheel(area, 5);
      await app.settle();
      expect([name, (await app.stood()) < 200]).toEqual([name, true]);
    }
    app.key("ctrl+shift+w");
    await app.gone(AREA);
  },
  180_000,
);
