import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { type Desktop, keep } from "./desktop";
import { attach, boxOf, STOP } from "./features";
import {
  chatFiles,
  chatRow,
  close,
  type LineName,
  type OverLine,
  overLine,
  saidOnServer,
} from "./line";
import { until } from "./server";

/**
 * No message is lost, and none goes twice, whatever the person does right after Enter: on the owner's line of an evening,
 * where a new chat takes seconds to open and all of this comes in between.
 */
let world: OverLine | undefined;
beforeAll(async () => {
  world = await overLine((process.env.OMP_TEST_LINE as LineName | undefined) ?? "evening");
}, 240_000);
afterAll(async () => {
  if (world !== undefined) await close(world);
}, 60_000);

/** Writes in the message box of the window you are in, and Enter. */
async function send(app: Desktop, words: string): Promise<void> {
  await app.press(await boxOf(app));
  app.type(words);
  await until("the words in the box", async () => (await boxOf(app)).text === words, 30_000);
  app.key("Return");
}
/** In place of the chat in front: each new one gets a workspace, and a list full of them has no room for chats. */
const newChat = async (app: Desktop): Promise<void> => {
  app.key("ctrl+shift+w", "ctrl+o");
  await app.one({ text: "What are we working on?" }, 60_000);
};

function arrives(
  after: string,
  before: (app: Desktop) => Promise<void>,
  then: (world: OverLine, words: string) => Promise<void> | void,
): void {
  test(`a message arrives, once, when ${after}`, async () => {
    if (world === undefined) throw new Error("the app did not open");
    const { app, server } = world;
    const words = `sent before ${after}`;
    try {
      await before(app);
      await send(app, words);
      await then(world, words);
      await until("it to arrive", () => saidOnServer(server, words) > 0, 90_000);
      await Bun.sleep(4_000);
      expect(saidOnServer(server, words)).toBe(1);
    } catch (failure) {
      await keep(app, after);
      if (app.ended !== undefined) await app.start();
      throw failure;
    }
  }, 240_000);
}

arrives("another new chat is asked for at once", newChat, async ({ app }, words) => {
  await newChat(app);
  expect((await app.all({ kind: "Rich", text: words })).length).toBe(0);
});
arrives("another chat is opened at once", newChat, async ({ app }) => {
  await app.press(chatRow("Seeded chat 30"));
  await app.one({ kind: "Rich", text: "Seeded chat 30" }, 60_000);
});
const windows = async (app: Desktop): Promise<number> =>
  // The only window has no header.
  Math.max(1, (await app.windows()).length);
let before = 0;
arrives(
  "its window is closed at once",
  async (app) => {
    before = await windows(app);
    app.key("ctrl+shift+o");
    await until("one more window", async () => (await windows(app)) === before + 1);
  },
  async ({ app }) => {
    app.key("ctrl+shift+w");
    await until("its window gone", async () => (await windows(app)) === before);
  },
);
arrives("the app is quit at once", newChat, async ({ app }) => {
  await app.quit();
  await app.start();
});
arrives("the app is quit while the server is away", newChat, async ({ app, server }) => {
  await app.quit();
  await server.halt();
  await app.start();
  await Bun.sleep(3_000);
  await app.quit();
  await server.run();
  await app.start();
});
arrives(
  "the server starts again under it",
  async (app) => {
    await app.press(chatRow("Seeded chat 29"));
    await app.one({ kind: "Rich", text: "Seeded chat 29" }, 60_000);
  },
  async ({ server }) => {
    await server.halt("SIGKILL");
    await server.run();
  },
);

test("a Stop right after a message whose picture is still on its way brings both back, and it goes once when sent", async () => {
  if (world === undefined) throw new Error("the app did not open");
  const { app, server } = world;
  try {
    await newChat(app);
    await send(app, "a chat to stop in");
    await app.one({ kind: "Rich", text: "pong" }, 60_000);
    // 300 KB, 10 s on this line.
    await attach(world, "416x240");
    app.key("ctrl+End");
    app.type("stream_steady");
    app.key("Return");
    await app.press(STOP, { withinMs: 5_000 });
    await until("it back in the box", async () =>
      ((await boxOf(app)).text ?? "").endsWith("stream_steady"),
    );
    await app.one({ name: "Remove Image 1" });
    // Longer than its picture takes.
    await Bun.sleep(15_000);
    expect(saidOnServer(server, "stream_steady")).toBe(0);
    expect(await app.all(STOP)).toEqual([]);
    app.key("Return");
    await until("it to arrive", () => saidOnServer(server, "stream_steady") > 0, 90_000);
    await Bun.sleep(4_000);
    expect(saidOnServer(server, "stream_steady")).toBe(1);
  } catch (failure) {
    await keep(app, "stop behind a picture");
    throw failure;
  }
}, 240_000);

test("a message arrives with its picture, once, when the server that had the picture was replaced", async () => {
  if (world === undefined) throw new Error("the app did not open");
  const { app, server, line } = world;
  try {
    await newChat(app);
    await send(app, "a chat with a picture");
    await app.one({ kind: "Rich", text: "pong" }, 60_000);
    const before = line.bytes.up;
    await attach(world);
    const all = (Bun.file(join(server.root, "copied.png")).size * 4) / 3;
    await until("the picture's way up", () => line.bytes.up > before + all, 60_000);
    await Bun.sleep(3_000);
    await server.halt("SIGKILL");
    await server.run();
    app.key("ctrl+End");
    app.type("the picture is with it");
    app.key("Return");
    const said = (): string[] =>
      chatFiles(server)
        .flatMap(({ text }) => text.split("\n"))
        .filter((one) => one.includes("the picture is with it") && one.includes('"role":"user"'));
    await until("it to arrive", () => said().length > 0, 90_000);
    await Bun.sleep(4_000);
    expect(said()).toHaveLength(1);
    expect(said()[0]).toContain('"type":"image"');
    expect(said()[0]).not.toContain('"ahead:');
  } catch (failure) {
    await keep(app, "a replaced server");
    throw failure;
  }
}, 240_000);
