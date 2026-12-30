import { afterAll, expect, test } from "bun:test";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { ThreadId } from "@omp-app/contracts";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { type KeptWaiting, WaitingMessages } from "./waiting-messages";

const scratch = join(globalThis.process.cwd(), ".data", `waiting-messages-${crypto.randomUUID()}`);
afterAll(async () => {
  await removeTree(scratch);
});

const chat = (name: string) => ThreadId.parse(name);
const one = (text: string): KeptWaiting => ({
  steering: [text],
  followUp: [],
  pausedAt: null,
  goal: false,
});

test("what a chat keeps last is what the next server finds, however fast it changes", async () => {
  const dir = join(scratch, "fast");
  const messages = new WaitingMessages(dir, () => undefined);
  for (let at = 0; at < 20; at += 1) {
    messages.keep(chat("a"), one(`a${at}`));
    messages.keep(chat("b"), at % 2 === 0 ? one(`b${at}`) : null);
    if (at === 10) await Bun.sleep(5);
  }
  await messages.written();
  const next = new WaitingMessages(dir, () => undefined);
  await next.read;
  expect([...next.left]).toEqual([
    [chat("a"), { ...one("a19"), cuts: 0, at: expect.any(Number) as number }],
  ]);
  expect(await readdir(dir)).toEqual(["a.json"]);
});

test("what waits, waits since it was kept, not since its file was written", async () => {
  const dir = join(scratch, "since");
  const messages = new WaitingMessages(dir, () => undefined);
  const before = Date.now();
  messages.keep(chat("a"), one("hello"));
  const kept = Date.now();
  // The first write is still under way: a busy machine.
  Bun.sleepSync(30);
  await messages.written();
  const next = new WaitingMessages(dir, () => undefined);
  await next.read;
  const at = next.left.get(chat("a"))?.at ?? 0;
  expect(at >= before && at <= kept).toBe(true);
});

test("a file this version cannot make out is set aside, not lost, and keeps none of the others back", async () => {
  const dir = join(scratch, "unread");
  await mkdir(dir, { recursive: true });
  await Bun.write(join(dir, "newer.json"), JSON.stringify({ version: 2, waiting: ["later"] }));
  const first = new WaitingMessages(dir, () => undefined);
  first.keep(chat("a"), one("hello"));
  await first.written();

  const failed: (ThreadId | null)[] = [];
  await Bun.write(join(dir, "newer.json"), JSON.stringify({ version: 2, waiting: ["later"] }));
  const next = new WaitingMessages(dir, (threadId) => failed.push(threadId));
  await next.read;
  expect([...next.left.keys()]).toEqual([chat("a")]);
  expect(failed).toEqual([chat("newer")]);
  const aside = (await readdir(dir)).find((name) => name.startsWith("newer.json.unreadable-"));
  expect(await readFile(join(dir, String(aside)), "utf8")).toContain("later");
});

test("a start of the chat's omp counts once however often it is tried, and not in a paused chat", async () => {
  const dir = join(scratch, "starts");
  const before = new WaitingMessages(dir, () => undefined);
  before.keep(chat("a"), one("hello"));
  before.keep(chat("paused"), { ...one("later"), pausedAt: 1_234 });
  await before.written();
  for (const cuts of [1, 2]) {
    const next = new WaitingMessages(dir, () => undefined);
    for (let tried = 0; tried < 3; tried += 1) {
      await next.starts(chat("a"));
      await next.starts(chat("paused"));
    }
    const after = new WaitingMessages(dir, () => undefined);
    await after.read;
    // The server after it finds that an omp has a part of it by now.
    expect(after.left.get(chat("a"))).toMatchObject({ steering: ["hello"], cuts, giving: true });
    expect(after.left.get(chat("paused"))).toMatchObject({ steering: ["later"], cuts: 0 });
  }
});
