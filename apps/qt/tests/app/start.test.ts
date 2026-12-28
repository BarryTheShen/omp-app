import { expect } from "bun:test";
import type { Desktop } from "./desktop";
import { FRONT } from "./front";
import { saidOnServer } from "./line";
import { until } from "./server";
import { world } from "./world";

/** Starting, being offline, and coming back: what is kept shows at once, and nothing written is lost or sent twice. */
const check = world({ size: [1600, 900] });

/** The window with its last words, this long after it was started, at most (on the test machine). */
const START_MS = 2_000;
const CONNECTED = { name: /Connection: Connected/ };
const OFF = { name: /Connection: (?:Reconnecting|Disconnected)/ };
const startedIn = async (app: Desktop, words: string): Promise<number> => {
  await app.start({ settled: false });
  await app.one({ kind: "Rich", text: words }, 20_000);
  return Date.now() - app.began;
};

check(
  "the first message goes, however soon after the start it is written",
  async ({ app, server }) => {
    await app.newChat();
    await app.say("the first words");
    await app.one({ kind: "Rich", text: "pong" }, 20_000);
    expect(saidOnServer(server, "the first words")).toBe(1);
    // The list is read again a moment after a turn ends: nobody quits sooner.
    await Bun.sleep(1_500);
  },
);

check(
  "the first start after the pairing shows the chats begun since, with no server",
  async ({ app, server }) => {
    await app.quit();
    await server.halt();
    const took = await startedIn(app, "the first words");
    // Its row, under its name, and the folder: from what the app kept as the chat came, not only as it connected.
    await app.one({ kind: "ChatListRow", at: 0 }, 1_000);
    expect((await app.all({ text: /^No chats here/ })).length).toBe(0);
    expect((await app.one({ id: "folder" })).name).toContain("workspace");
    await server.run();
    await app.one(CONNECTED, 40_000);
    // Last, for all checks after this one need the server.
    expect(took).toBeLessThan(START_MS);
  },
);

check("a start shows the last chat at once, and its box takes words", async ({ app }) => {
  await app.quit();
  expect(await startedIn(app, "the first words")).toBeLessThan(START_MS);
  await app.one({ kind: "ChatListRow", at: 0 });
  await app.one(CONNECTED);
  await app.say("and more words");
  await until(
    "two answers",
    async () => (await app.all({ kind: "Rich", text: "pong" })).length === 2,
    20_000,
  );
});

check("the link is begun while the window is still being made", async ({ app }) => {
  // A server at this computer's own address is looked for first.
  if (FRONT === undefined) return;
  await app.quit();
  await app.start();
  await app.one(CONNECTED);
  const told = (what: string): { ms: number; begun?: number } =>
    JSON.parse(app.log().split(`omp.probe: ${what} `).at(-1)?.split("\n")[0] ?? "");
  expect(told("connected").begun).toBeLessThan(told("shown").ms);
});

check("a new chat asked for at the start takes the first message", async ({ app, server }) => {
  await app.quit();
  await app.start({ settled: false });
  await app.newChat();
  await app.say("words of the start");
  await app.one({ kind: "Rich", text: "pong" }, 20_000);
  expect(saidOnServer(server, "words of the start")).toBe(1);
});

check("words begun are there after a start", async ({ app }) => {
  await app.press(await app.box());
  app.type("half a thought");
  await until("the words in the box", async () => (await app.box()).text === "half a thought");
  await Bun.sleep(1_500);
  await app.quit("SIGKILL");
  await app.start();
  expect((await app.box()).text).toBe("half a thought");
  await app.press(await app.box());
  app.key("ctrl+a", "BackSpace");
});

check(
  "with the server gone it shows what it has, says so, and takes a message for later",
  async ({ app, server }) => {
    await app.quit();
    await server.halt();
    expect(await startedIn(app, "words of the start")).toBeLessThan(START_MS);
    await app.one(OFF);
    await app.one({ kind: "ChatListRow", at: 1 });
    await app.press(await app.box());
    app.type("written while it was gone");
    app.key("Return");
    await app.one({ kind: "Rich", text: "written while it was gone" });
    await server.run();
    await app.one(CONNECTED, 40_000);
    await until(
      "it to arrive",
      () => saidOnServer(server, "written while it was gone") > 0,
      40_000,
    );
    await until(
      "its answer",
      async () => (await app.all({ kind: "Rich", text: "pong" })).length === 2,
      20_000,
    );
    await Bun.sleep(2_000);
    expect(saidOnServer(server, "written while it was gone")).toBe(1);
    expect((await app.all({ kind: "Rich", text: "written while it was gone" })).length).toBe(1);
  },
  120_000,
);

check(
  "a server that starts again under it goes unnoticed: the words in the box, the chat and its next message",
  async ({ app, server }) => {
    await app.press(await app.box());
    app.type("still here");
    await until("the words in the box", async () => (await app.box()).text === "still here");
    await server.halt("SIGKILL");
    await app.one(OFF, 20_000);
    await server.run();
    await app.one(CONNECTED, 40_000);
    expect((await app.box()).text).toBe("still here");
    await app.press(await app.box());
    const answers = (await app.all({ kind: "Rich", text: "pong" })).length;
    app.key("Return");
    await until("it to arrive", () => saidOnServer(server, "still here") > 0, 40_000);
    await until(
      "its answer",
      async () => (await app.all({ kind: "Rich", text: "pong" })).length > answers,
      20_000,
    );
    expect(saidOnServer(server, "still here")).toBe(1);
  },
  120_000,
);

check(
  "words written while the connection is away stay in the box when it is back, and go once",
  async ({ app, server }) => {
    for (const words of ["written in the gap", "written in another one"]) {
      await server.halt("SIGKILL");
      await app.one(OFF, 20_000);
      await app.press(await app.box());
      app.type(words);
      await until("the words in the box", async () => (await app.box()).text === words);
      await Bun.sleep(1_000);
      await server.run();
      await app.one(CONNECTED, 40_000);
      await Bun.sleep(4_000);
      expect((await app.box()).text).toBe(words);
      app.key("Return");
      await until("it to arrive", () => saidOnServer(server, words) > 0, 40_000);
      await until("an empty box", async () => (await app.box()).text === "");
      // Nor do they come back once they are sent.
      await Bun.sleep(3_000);
      expect((await app.box()).text).toBe("");
      expect(saidOnServer(server, words)).toBe(1);
    }
  },
  180_000,
);

check(
  "a reply that ran while the app was closed is there after a start",
  async ({ app }) => {
    await app.newChat();
    await app.say("stream_steady");
    await app.one({ text: /Steady line 5:/ }, 30_000);
    await app.quit();
    await Bun.sleep(3_000);
    await app.start();
    const lines = async () =>
      [
        ...((await app.all({ text: /Steady line/ })).at(-1)?.text ?? "").matchAll(
          /Steady line (\d+)/g,
        ),
      ].length;
    const there = await until("the reply", async () => (await lines()) || undefined, 20_000);
    await until("the reply to go on", async () => (await lines()) > there, 20_000);
    await app.press({ name: /^Stop/, at: -1 });
    await app.one({ id: "send-button", name: "Send" }, 20_000);
  },
  120_000,
);
