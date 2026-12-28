import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Desktop, keep } from "./desktop";
import { chatFiles } from "./line";
import { PATIENCE, Server, until } from "./server";

/** How the app begins: not paired, with a key the server has let go of, and by a link, also while it runs. */
let server: Server;
let app: Desktop;
beforeAll(async () => {
  server = await Server.start();
  app = await Desktop.installed({ size: [1600, 900] });
}, 60_000);
afterAll(async () => {
  await app?.quit();
  await server?.stop();
}, 30_000);

const check = (name: string, run: () => Promise<void>): void => {
  test(
    name,
    async () => {
      try {
        await run();
        expect(app.complaints()).toEqual([]);
      } catch (failure) {
        await keep(app, name).catch(() => undefined);
        throw failure;
      }
    },
    90_000 * PATIENCE,
  );
};

/** As in `start.test.ts`. */
const START_MS = 2_000;
const ADDRESS = { name: "Server address" };
const CONNECTED = { name: /Connection: Connected/ };
const said = (text: string) => ({ kind: "Rich", text });

/** The app's links to the server that stand now. */
const links = (): number => {
  const port = `:${server.door.toString(16).toUpperCase().padStart(4, "0")}`;
  return readFileSync("/proc/net/tcp", "utf8")
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([, , to, state]) => to?.endsWith(port) && state === "01").length;
};
const told = (since: number, what: string): number =>
  app.log().slice(since).split(`omp.probe: ${what} `).length - 1;

/** The chat's link, by what was said in it. */
const linkTo = (words: string): string => {
  const file = chatFiles(server).find(({ text }) => text.includes(words))?.path ?? "";
  const id = /([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/.exec(file)?.[1];
  if (id === undefined) throw new Error(`no chat says ${words}`);
  return `omp-app://chat/${id}?server=${encodeURIComponent(server.origin)}`;
};

check("not paired, it asks for the server at once and goes nowhere", async () => {
  await app.start({ settled: false });
  await app.one(ADDRESS);
  expect(Date.now() - app.began).toBeLessThan(START_MS);
  await Bun.sleep(2_000);
  expect(links()).toBe(0);
  expect(told(0, "connected")).toBe(0);
  expect(app.log()).not.toMatch(/panicked|could not be reached|keyring/i);
  app.picture("unpaired");
  // Nobody is at that address.
  await app.enter("http://127.0.0.1:9", "ABCD-EFGH");
  await app.one({ text: /could not be reached|did not answer|not reach/i }, 20_000);
  app.picture("unpaired-nobody-there");
  await app.pair(server.origin, server.code());
  await app.one(CONNECTED);
  for (const words of ["the first chat", "the second chat"]) {
    await app.newChat();
    await app.say(words);
    await app.one(said("pong"), 20_000);
  }
  await Bun.sleep(1_500);
});

check("a link starts it in that chat, over one link to the server", async () => {
  await app.quit();
  await app.start();
  await app.one(CONNECTED);
  await Bun.sleep(3_000);
  const usual = links();
  expect(usual).toBeGreaterThan(0);
  await app.quit();
  const before = app.log().length;
  await app.start({ settled: false, link: linkTo("the first chat") });
  await app.one(said("the first chat"), 20_000);
  await app.one(CONNECTED);
  await Bun.sleep(3_000);
  expect(await app.all(said("the first chat"))).toHaveLength(1);
  expect(await app.all(said("the second chat"))).toEqual([]);
  expect(told(before, "connected")).toBe(1);
  expect(links()).toBe(usual);
  app.picture("started-by-a-link");
});

check("a link while it runs goes to the app that runs, which opens it once", async () => {
  const usual = links();
  const before = app.log().length;
  expect(await app.launch(linkTo("the second chat"))).toBe(0);
  await app.one(said("the second chat"), 20_000);
  await Bun.sleep(3_000);
  expect(await app.all(said("the second chat"))).toHaveLength(1);
  expect(told(before, "connected")).toBe(0);
  expect(links()).toBe(usual);
  app.picture("a-link-while-it-runs");
});

check("a server that is gone: it says so over what it kept", async () => {
  await app.quit();
  await server.halt();
  await app.start({ settled: false });
  await app.one({ kind: "ChatListRow", at: 1 });
  expect(Date.now() - app.began).toBeLessThan(START_MS);
  await app.one({ name: /Connection: (?:Reconnecting|Disconnected)/ });
  await server.run();
  await app.one(CONNECTED, 40_000);
});

check("a key the server no longer knows: it asks to pair again, and pairs", async () => {
  await app.quit();
  await server.halt();
  const devices = join(server.root, "data/devices.json");
  expect(existsSync(devices)).toBe(true);
  rmSync(devices);
  await server.run();
  await app.start({ settled: false });
  await app.one({ text: "The server no longer knows this computer: pair it again." }, 20_000);
  await app.one(ADDRESS);
  await Bun.sleep(2_000);
  expect(links()).toBe(0);
  app.picture("unknown-key");
  // The chat shown last is open again, so no new one.
  await app.enter(server.origin, server.code());
  await app.one(CONNECTED, 20_000);
  await app.one({ kind: "ChatListRow", at: 1 }, 20_000);
});
