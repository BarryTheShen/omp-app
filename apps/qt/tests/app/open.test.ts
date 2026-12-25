import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Desktop, type Item, keep, type Which } from "./desktop";
import { boxOf } from "./features";
import { chatRow, close, FIRST, type OverLine, overLine, workspaces } from "./line";
import { PATIENCE, until } from "./server";

/**
 * Where a chat opens, as in the web app, which does it as a browser opens a page: in a workspace of its own, so that the
 * one you were in stays; a preview the next one takes the place of; behind it with Ctrl; beside it with Alt.
 */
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

const are = async (app: Desktop, names: readonly string[]): Promise<void> => {
  await until(
    `the workspaces ${names.join(", ")}`,
    async () => (await workspaces(app)).join("|") === names.join("|"),
    15_000,
  ).catch(async (failure) => {
    expect(await workspaces(app)).toEqual([...names]);
    throw failure;
  });
};
const shows = async (app: Desktop, words: string): Promise<Item> =>
  app.one({ kind: "Rich", text: words }, 20_000);
/** Only the first chat's workspace, that chat in front. */
async function alone(app: Desktop): Promise<void> {
  for (let left = (await workspaces(app)).length; left > 0; left -= 1) {
    app.key("ctrl+w");
    await app.settle(500);
  }
  await app.press(chatRow(FIRST));
  await shows(app, "hello");
  await are(app, [FIRST]);
}
const [ONE, TWO, THREE] = ["Seeded chat 30", "Seeded chat 29", "Seeded chat 28"] as const;

check("a click opens a chat in a workspace of its own; the next takes its place", async (app) => {
  await alone(app);
  await app.press(chatRow(ONE));
  await shows(app, ONE);
  await are(app, [FIRST, ONE]);
  await app.press(chatRow(TWO));
  await shows(app, TWO);
  await are(app, [FIRST, TWO]);
  // One a window shows already comes to the front.
  await app.press(chatRow(FIRST));
  await shows(app, "hello");
  await are(app, [FIRST, TWO]);
});

check("one written in stays, and the next opens beside it", async (app) => {
  await alone(app);
  await app.press(chatRow(ONE));
  await shows(app, ONE);
  await app.press(await boxOf(app));
  app.type("a word");
  await until("the word", async () => (await boxOf(app)).text === "a word");
  await app.press(chatRow(TWO));
  await shows(app, TWO);
  await are(app, [FIRST, ONE, TWO]);
  // Closing the new one goes back to where it was opened from, with what is written there.
  app.key("ctrl+w");
  await until("the word again", async () => (await boxOf(app)).text === "a word");
  await are(app, [FIRST, ONE]);
  app.key("ctrl+a", "BackSpace");
});

check("Ctrl+click and the middle button open behind, in the order opened", async (app) => {
  await alone(app);
  await app.press(chatRow(ONE), { hold: "ctrl" });
  await are(app, [FIRST, ONE]);
  await app.press(chatRow(TWO), { button: 2 });
  await are(app, [FIRST, ONE, TWO]);
  await shows(app, "hello");
  app.key("ctrl+3");
  await shows(app, TWO);
});

check("Alt+click opens beside the chat you are in", async (app) => {
  await alone(app);
  await app.press(chatRow(ONE), { hold: "alt" });
  await shows(app, ONE);
  const [first, second] = [await shows(app, "hello"), await shows(app, ONE)];
  expect(first.x).toBeLessThan(second.x);
  await are(app, [FIRST]);
});

check("New chat leaves the chat you were in", async (app) => {
  await alone(app);
  app.key("ctrl+o");
  await app.one({ text: "What are we working on?" });
  await until("two workspaces", async () => (await workspaces(app)).length === 2);
  app.key("ctrl+1");
  await shows(app, "hello");
});

check(
  "a new chat written in and left at once is in its workspace when you go back",
  async (app) => {
    await alone(app);
    app.key("ctrl+o");
    await app.press(await boxOf(app));
    app.type("left at once");
    app.key("Return", "ctrl+o");
    await until("three workspaces", async () => (await workspaces(app)).length === 3);
    await Bun.sleep(3_000);
    app.key("ctrl+2");
    await shows(app, "left at once");
    await app.one({ kind: "Rich", text: "pong" }, 20_000);
  },
);

check("the tabs while the list is hidden: show, rename, close", async (app) => {
  await alone(app);
  await app.press(chatRow(ONE), { hold: "ctrl" });
  await are(app, [FIRST, ONE]);
  app.key("ctrl+b");
  await app.gone({ id: "chat-list" });
  const tab = (name: string): Which => ({ kind: "Rectangle", name });
  await app.press(tab(ONE));
  await shows(app, ONE);
  await app.press(tab(ONE), { times: 2 });
  await app.one({ kind: "TextField", name: "Rename the workspace" });
  app.key("ctrl+a");
  app.type("My own name");
  app.key("Return");
  await app.one(tab("My own name"));
  await app.press(tab(FIRST), { button: 2 });
  await app.gone(tab(FIRST));
  app.key("ctrl+b");
  await app.one({ id: "chat-list" });
  await are(app, ["My own name"]);
});

check("closing and starting again keeps the workspaces and the preview", async (app) => {
  await alone(app);
  await app.press(chatRow(ONE));
  await shows(app, ONE);
  await app.settle();
  await app.quit();
  await app.start();
  await shows(app, ONE);
  await are(app, [FIRST, ONE]);
  await app.press(chatRow(THREE));
  await shows(app, THREE);
  await are(app, [FIRST, THREE]);
});
