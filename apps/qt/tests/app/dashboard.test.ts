import { expect } from "bun:test";
import type { Desktop, Which } from "./desktop";
import { saidOnServer } from "./line";
import { until } from "./server";
import { world } from "./world";

/** The dashboard's parts, as the web's `v2-dashboard*`, `v2-tasks` and `v2-todos` specs check them. */
const check = world({ size: [1600, 900] });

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
    await app.press(await inIt(app, { text: "To do", kind: "Label", at: -1 }));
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
