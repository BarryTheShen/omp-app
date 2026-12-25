import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Desktop, type Item, keep } from "./desktop";
import { boxOf } from "./features";
import { chatRow, close, FIRST, menuOf, type OverLine, overLine } from "./line";
import { PATIENCE, until } from "./server";

/** One place at a time in the window (a chat, a new chat, the dashboard), and the way back and forward, as a browser's. */
let world: OverLine | undefined;
beforeAll(async () => {
  world = await overLine("none");
}, 240_000);
afterAll(async () => {
  if (world !== undefined) await close(world);
}, 60_000);

const check = (name: string, run: (app: Desktop) => Promise<void>): void => {
  test(
    name,
    async () => {
      if (world === undefined) throw new Error("the app did not open");
      const { app } = world;
      if (app.ended !== undefined) await app.start();
      const before = app.complaints().length;
      try {
        await run(app);
        expect(app.complaints().slice(before)).toEqual([]);
      } catch (failure) {
        await keep(app, name).catch(() => undefined);
        throw failure;
      }
    },
    120_000 * PATIENCE,
  );
};

const shows = async (app: Desktop, words: string): Promise<Item> => {
  const shown = await app.one({ kind: "Rich", text: words }, 20_000);
  expect((await app.all({ id: "transcript" })).length).toBe(1);
  return shown;
};
const [ONE, TWO, THREE] = ["Seeded chat 30", "Seeded chat 29", "Seeded chat 28"] as const;
/** The first chat, then these. */
async function through(app: Desktop, ...names: string[]): Promise<void> {
  await app.press(chatRow(FIRST));
  await shows(app, "hello");
  for (const name of names) {
    await app.press(chatRow(name));
    await shows(app, name);
  }
}
const DASHBOARD = { id: "dashboard" };
const wrote = async (app: Desktop, words: string): Promise<void> => {
  await app.press(await boxOf(app));
  app.type(words);
  await until("the words", async () => (await boxOf(app)).text === words);
};
const boxSays = (app: Desktop, words: string): Promise<boolean> =>
  until("the words again", async () => (await boxOf(app)).text === words, 20_000);

check(
  "a chat opens in the place of the one before; back and forward go through them",
  async (app) => {
    await through(app, ONE, TWO);
    app.key("alt+Left");
    await shows(app, ONE);
    expect((await app.all({ kind: "Rich", text: TWO })).length).toBe(0);
    app.key("alt+Left");
    await shows(app, "hello");
    app.key("alt+Right", "alt+Right");
    await shows(app, TWO);
    // The buttons at the mouse's side do the same.
    await app.press({ id: "transcript" }, { button: 8 });
    await shows(app, ONE);
    await app.press({ id: "transcript" }, { button: 9 });
    await shows(app, TWO);
    // Going on from the middle, there is nothing forward any more.
    app.key("alt+Left");
    await shows(app, ONE);
    await app.press(chatRow(THREE));
    await shows(app, THREE);
    app.key("alt+Right");
    await app.settle();
    await shows(app, THREE);
  },
);

check("what is written in a chat is there when you come back to it", async (app) => {
  await through(app, ONE);
  await wrote(app, "a word");
  await app.press(chatRow(TWO));
  await shows(app, TWO);
  expect((await boxOf(app)).text).toBe("");
  app.key("alt+Left");
  await boxSays(app, "a word");
  app.key("ctrl+a", "BackSpace");
});

check("a new chat keeps its words, and a second New chat only goes to its box", async (app) => {
  await through(app);
  await app.press({ kind: "ToolButton", name: "New chat" });
  await wrote(app, "a thought");
  app.key("ctrl+o");
  await boxSays(app, "a thought");
  app.key("alt+Left");
  await shows(app, "hello");
  app.key("alt+Right");
  await boxSays(app, "a thought");
  app.key("ctrl+a", "BackSpace");
});

check("a new chat written in and left at once is there when you go back", async (app) => {
  await through(app);
  app.key("ctrl+o");
  await wrote(app, "left at once");
  app.key("Return", "ctrl+o");
  await app.one({ text: "What are we working on?" });
  await Bun.sleep(3_000);
  app.key("alt+Left");
  await shows(app, "left at once");
  await app.one({ kind: "Rich", text: "pong" }, 20_000);
  app.key("alt+Left");
  await shows(app, "hello");
});

check("back passes a chat that was deleted meanwhile", async (app) => {
  const gone = "Seeded chat 27";
  await through(app, ONE, gone, TWO);
  // omp is done with the one left a moment ago: until then the server does not delete it.
  await Bun.sleep(5_000);
  await menuOf(app, chatRow(gone));
  await app.press({ says: /^Delete/, top: true });
  await app.press({ says: "Delete", kind: /Button/, top: true });
  await app.gone(chatRow(gone));
  app.key("alt+Left");
  await shows(app, ONE);
  // Deleting the one shown leaves a new chat.
  const shown = "Seeded chat 26";
  await app.press(chatRow(shown));
  await shows(app, shown);
  await menuOf(app, chatRow(shown));
  await app.press({ says: /^Delete/, top: true });
  await app.press({ says: "Delete", kind: /Button/, top: true });
  await app.one({ text: "What are we working on?" }, 20_000);
  app.key("alt+Left");
  await shows(app, ONE);
});

check(
  "the dashboard is a place: the way back, its button again, or a chat leaves it",
  async (app) => {
    await through(app, ONE);
    await wrote(app, "a word");
    app.key("ctrl+shift+d");
    await app.one(DASHBOARD);
    app.key("alt+Left");
    await app.gone(DASHBOARD);
    await boxSays(app, "a word");
    const button = { id: "dashboard-button" };
    await app.press(button);
    await app.one(DASHBOARD);
    await app.press(button);
    await app.gone(DASHBOARD);
    await boxSays(app, "a word");
    app.key("ctrl+a", "BackSpace");
    app.key("alt+Right");
    await app.one(DASHBOARD);
    await app.press(chatRow(ONE));
    await app.gone(DASHBOARD);
    await shows(app, ONE);
  },
);

check(
  "with the list hidden its button and the name of what is shown stand over it",
  async (app) => {
    await through(app, ONE);
    app.key("ctrl+b");
    await app.gone({ id: "chat-list" });
    const show = await app.one({ id: "chat-list-show" });
    app.picture("list-hidden");
    await app.one({ text: ONE, kind: "Label", in: { x: 0, y: 0, w: 1600, h: show.y + 40 } });
    await app.press(show);
    await app.one({ id: "chat-list" });
  },
);

check("closing and starting again keeps the place and the way back", async (app) => {
  await through(app, ONE, TWO);
  await app.settle();
  await app.quit();
  await app.start();
  await shows(app, TWO);
  app.key("alt+Left");
  await shows(app, ONE);
  app.key("ctrl+shift+d");
  await app.one(DASHBOARD);
  await app.settle();
  await app.quit();
  await app.start();
  await app.one(DASHBOARD);
  app.key("alt+Left");
  await shows(app, ONE);
});
