import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Desktop, type Item, keep, type Which } from "./desktop";
import { first } from "./features";
import { chatRow, close, type OverLine, overLine } from "./line";
import { PATIENCE, until } from "./server";

/**
 * What is pressed shows at the press, while the server's answer is still on its way: over a far line an answer takes 0.3
 * to 1 s, and a row that had not moved was pressed again (Dec 25).
 */
/** 300 ms each way: nothing the server says of a press is here sooner than this. */
const TRIP = 600;
/** Within this of a press it shows: looking for it takes some of the time. */
const AT_ONCE = 150;

let world: OverLine | undefined;
beforeAll(async () => {
  world = await overLine("none");
  await first(world.app);
}, 240_000);
afterAll(async () => {
  if (world !== undefined) await close(world);
}, 60_000);

const check = (name: string, run: (app: Desktop) => Promise<void>): void => {
  test(
    name,
    async () => {
      if (world === undefined) throw new Error("the app did not open");
      const { app, line } = world;
      try {
        await run(app);
      } catch (failure) {
        await keep(app, name).catch(() => undefined);
        throw failure;
      } finally {
        app.atOnce = false;
        line.become({ delayMs: 0, bytesPerSecond: 1e9 });
      }
    },
    120_000 * PATIENCE,
  );
};
const far = (): void => world?.line.become({ delayMs: TRIP / 2, bytesPerSecond: 1e9 });

/** Presses it, and says how long `shows` took from then. */
async function took(app: Desktop, which: Item, shows: () => Promise<boolean>): Promise<number> {
  await app.press(which);
  const pressed = Date.now();
  while (!(await shows())) {
    if (Date.now() - pressed > 5_000) throw new Error("the press did not show");
    await Bun.sleep(5);
  }
  return Date.now() - pressed;
}

check(
  "chats pinned in a row, then unpinned in a row: each at once, and all stay so",
  async (app) => {
    const names = ["Seeded chat 28", "Seeded chat 27", "Seeded chat 26"];
    const list = await app.one({ id: "chat-list" });
    /** The rows between Pinned and Chats. */
    const pinned = async (): Promise<string[]> => {
      const items = await app.all({ in: list });
      const at = (words: string) =>
        items.find(({ kind, text }) => kind === "Label" && text === words)?.y;
      const [from, to] = [at("Pinned"), at("Chats")];
      if (from === undefined || to === undefined) return [];
      return names.filter((name) =>
        items.some(
          (item) =>
            item.kind === "ChatListRow" &&
            item.name?.startsWith(name) &&
            item.y > from &&
            item.y < to,
        ),
      );
    };
    const button = async (name: string, says: RegExp): Promise<Item> => {
      const { x, y, w, h } = await app.still(chatRow(name));
      app.move(x + 40, y + h / 2);
      return app.still({ name: says, in: { x, y, w, h }, at: 0 });
    };
    far();
    for (const [at, name] of names.entries())
      expect(
        await took(app, await button(name, /^Pin/), async () => (await pinned()).length === at + 1),
      ).toBeLessThan(AT_ONCE);
    await Bun.sleep(names.length * TRIP + 1_500);
    expect(await pinned()).toHaveLength(3);
    for (const [at, name] of names.entries())
      expect(
        await took(
          app,
          await button(name, /^Unpin/),
          async () => (await pinned()).length === 2 - at,
        ),
      ).toBeLessThan(AT_ONCE);
    await Bun.sleep(names.length * TRIP + 1_500);
    expect(await pinned()).toEqual([]);
    expect(await app.all({ text: /Could not change the pin/ })).toEqual([]);
  },
);

check(
  "a thread pinned, renamed and closed in its row, and closed and reopened in its head",
  async (app) => {
    const row = async (name: RegExp): Promise<boolean> =>
      (await app.all({ kind: "ThreadRow", name })).length > 0;
    const action = async (name: string): Promise<Item> => {
      const place = await app.still({ kind: "ThreadRow", at: 0 });
      app.move(place.x + 60, place.y + 10);
      return app.still({ name, in: await app.one({ kind: "ThreadRow", at: 0 }) });
    };
    await app.press({ kind: /RailButton|ToolButton/, name: "Workbench" });
    await app.one({ kind: "ThreadRow", name: /^A thread to read, Open/ });
    far();
    expect(
      await took(app, await action("Pin to the top"), () => row(/^A thread to read, .*pinned/)),
    ).toBeLessThan(AT_ONCE);
    await app.press(await action("Rename"));
    await until(
      "the name's field",
      async () => (await app.all({ name: "Thread name", kind: /Field/ }))[0]?.focus === true,
    );
    app.key("ctrl+a");
    app.type("A thread renamed");
    app.key("Return");
    await until("its new name", () => row(/^A thread renamed, Open, pinned/), AT_ONCE);
    // The answers of all three come meanwhile: none takes one of them back.
    await Bun.sleep(3 * TRIP);
    expect(await row(/^A thread renamed, Open, pinned/)).toBe(true);
    await app.press({ kind: "ThreadRow", name: /^A thread renamed/ });
    const head: Which = { name: "Close thread", top: true };
    const reopen = async (): Promise<boolean> =>
      (await app.all({ says: "Reopen", top: true })).length > 0;
    expect(await took(app, await app.still(head), reopen)).toBeLessThan(AT_ONCE);
    await Bun.sleep(2 * TRIP);
    expect(
      await took(
        app,
        await app.still({ says: "Reopen", top: true, at: 0 }),
        async () => !(await reopen()),
      ),
    ).toBeLessThan(AT_ONCE);
    await Bun.sleep(2 * TRIP);
    expect(await reopen()).toBe(false);
  },
);

check("a to-do started, moved, ticked and removed", async (app) => {
  const area = await (async (): Promise<Item> => {
    app.key("ctrl+shift+d");
    return app.one({ id: "dashboard" });
  })();
  await app.press({ says: "To do", in: area, at: 0 });
  for (const words of ["Water the plants", "Call the school", "Buy bread"]) {
    await app.press({ name: "New to-do", in: area });
    app.type(words);
    app.key("Return");
    await app.one({ kind: "TodoItem", name: new RegExp(words), in: area }, 20_000);
  }
  const rows = async (): Promise<string[]> =>
    (await app.all({ kind: "TodoItem", in: area })).map(({ name }) => name ?? "");
  far();
  const tool = async (words: string, name: string | RegExp): Promise<Item> => {
    const row = await app.still({ kind: "TodoItem", name: new RegExp(words), in: area });
    app.move(row.x + 60, row.y + row.h / 2);
    return app.still({ name, in: row });
  };
  const before = await rows();
  expect(
    await took(
      app,
      await tool("Buy bread", /^Move up/),
      async () => (await rows())[1] === before[2],
    ),
  ).toBeLessThan(AT_ONCE);
  expect(
    await took(
      app,
      await tool("Call the school", /^Remove/),
      async () => (await rows()).length === 2,
    ),
  ).toBeLessThan(AT_ONCE);
  expect(
    await took(
      app,
      await tool("Water the plants", /^Done/),
      async () => (await rows()).length === 1,
    ),
  ).toBeLessThan(AT_ONCE);
  await Bun.sleep(5 * TRIP);
  expect(await rows()).toEqual([before[2] as string]);
  // The row that took the ticked one's place is not ticked.
  expect((await app.one({ name: /^Done: Buy bread/, in: area })).checked).not.toBe(true);
  app.key("ctrl+shift+w");
});

check("a switch stays as pressed", async (app) => {
  await app.press({ kind: /RailButton|ToolButton/, name: "Usage" });
  const turn: Which = { kind: "AppSwitch", name: "Pause this chat at its usage limit" };
  const on = async (): Promise<unknown> => (await app.one(turn)).checked;
  await app.still(turn);
  far();
  const seen = new Set<unknown>();
  await app.press(turn);
  await Bun.sleep(50);
  for (const until = Date.now() + 3 * TRIP; Date.now() < until; await Bun.sleep(20))
    seen.add(await on());
  expect([...seen]).toEqual([true]);
});
