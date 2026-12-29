import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FolderPath,
  type PersistentChatsResult,
  type SessionFile,
  SessionFilePath,
  ThreadId,
} from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { NEWS_MAX, PersistentBook } from "./book";
import { createPersistentChats } from "./runtime";

let appDataDir: string;
beforeEach(async () => {
  appDataDir = await mkdtemp(join(tmpdir(), "persistent-"));
});
afterEach(() => removeTree(appDataDir));

const file = () => join(appDataDir, "persistent-chats.json");
const chat = (name: string) => ThreadId.parse(name);
const [NET, LIST] = [chat("chat-net"), chat("chat-list")];

const rowNamed = (id: ThreadId): SessionFile => ({
  id,
  sessionFile: SessionFilePath.parse(`/s/${id}.jsonl`),
  version: 3,
  title: `Title of ${id}`,
  displayTitle: `Title of ${id}`,
  firstPrompt: null,
  cwd: FolderPath.parse("/work"),
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  parentSession: null,
  messageCount: 2,
  assistantTurns: 1,
  sizeBytes: 100,
  status: "complete",
  liveness: { lease: "free", serverProcess: false },
  subagents: [],
  parseWarnings: [],
});

async function rig() {
  const clock = { now: 1_000 };
  let ids = 0;
  const book = await PersistentBook.open({
    appDataDir,
    now: () => clock.now,
    newId: () => {
      ids += 1;
      return `n${ids}`;
    },
  });
  /** What there is of each chat: its file, or only a first reply that runs. */
  const there = new Map<ThreadId, "file" | "starting">([
    [NET, "file"],
    [LIST, "file"],
  ]);
  let looks = 0;
  let told = 0;
  const events: unknown[] = [];
  let rowChanged: (chat: ThreadId, gone: boolean) => void = () => undefined;
  const persistent = createPersistentChats({
    book,
    rowOf: async (id) => {
      looks += 1;
      const has = there.get(id);
      return has === undefined ? undefined : has === "starting" ? null : rowNamed(id);
    },
    harnessOf: (file) => (file.includes(LIST) ? "pi" : undefined),
    onRowChange: (listener) => {
      rowChanged = listener;
      return () => undefined;
    },
    isJob: (id) => id === "chat-job",
    counts: (connection) => connection === "phone",
    tellAtWork: () => {
      told += 1;
    },
    publish: (_stream, payload) => events.push(payload),
    now: () => clock.now,
  });
  const { handlers } = persistent.registration;
  const set = async (id: ThreadId, on: boolean): Promise<void> => {
    clock.now += 1;
    await (handlers.set as (args: unknown) => Promise<null>)({ chat: id, persistent: on });
  };
  const allow = (id: ThreadId, toAll: boolean, connection = "phone"): unknown =>
    (handlers.allow as (args: unknown, context: unknown) => unknown)(
      { chat: id, toAll },
      { connectionId: connection },
    );
  const takes = (id: ThreadId, requests: boolean, connection = "phone"): unknown =>
    (handlers.takeRequests as (args: unknown, context: unknown) => unknown)(
      { chat: id, requests },
      { connectionId: connection },
    );
  const says = async (id: ThreadId, call: unknown) => {
    const answer = await persistent.marks.agentCall({ threadId: id, folder: null }, call, "c");
    return {
      text: answer.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
      isError: answer.isError === true,
    };
  };
  return {
    book,
    there,
    events,
    set,
    allow,
    takes,
    says,
    rowChanged: (id: ThreadId, gone = false) => rowChanged(id, gone),
    list: async (): Promise<PersistentChatsResult["chats"]> => (await persistent.list()).chats,
    names: async () => (await persistent.list()).chats.map(({ chat: id }) => id),
    waits: (id: ThreadId) => book.toTell.waiting(id).map(({ text }) => text),
    told: () => told,
    looks: () => looks,
  };
}

test("the person makes a chat one and a normal chat again; it is told with its next turn, unless they changed it back", async () => {
  const { set, names, waits, list, book, events } = await rig();
  await set(NET, true);
  await set(LIST, true);
  expect(await names()).toEqual([NET, LIST]);
  // The one that another program runs names it; its row, which older apps read too, does not.
  const no = { toAll: false, requests: false };
  expect(await list()).toEqual([
    { chat: NET, since: 1_001, session: rowNamed(NET), ...no },
    { chat: LIST, since: 1_002, session: rowNamed(LIST), harness: "pi", ...no },
  ]);
  expect(waits(NET)).toEqual([
    "The user made this chat a persistent agent: its work goes on for good, and it stands under Agents in their chat list. Once that work has ended you may make it a normal chat again (persistent_agent).",
  ]);
  expect(events).toHaveLength(2);
  // Again: nothing changes.
  await set(NET, true);
  expect(events).toHaveLength(2);
  await set(NET, false);
  expect(await names()).toEqual([LIST]);
  expect(waits(NET)).toEqual([]);
  // One that was told is told of the way back too.
  for (const { id } of book.toTell.waiting(LIST)) book.toTell.told(LIST, id);
  await set(LIST, false);
  expect(waits(LIST)).toEqual(["The user made this chat a normal chat again."]);
});

test("a chat that begins as one has a row before its file and is told nothing; a job of an agent's is none", async () => {
  const { set, list, waits, there, rowChanged, events } = await rig();
  const begins = chat("chat-new");
  there.set(begins, "starting");
  await set(begins, true);
  expect(await list()).toEqual([
    { chat: begins, since: 1_001, session: null, toAll: false, requests: false },
  ]);
  expect(waits(begins)).toEqual([]);
  there.set(begins, "file");
  rowChanged(begins);
  expect(events).toHaveLength(2);
  expect((await list())[0]?.session?.id).toBe(begins);
  await expect(set(chat("chat-job"), true)).rejects.toMatchObject({
    appError: { code: "invalid_args" },
  });
});

test("a chat switches itself, and a line in it says so at once", async () => {
  const { says, names, waits, told } = await rig();
  expect(await says(NET, { persistent: true })).toEqual({
    text: "This chat is a persistent agent now: it stands under Agents in the user's chat list.",
    isError: false,
  });
  expect(await names()).toEqual([NET]);
  expect(waits(NET)).toEqual([
    "This chat made itself a persistent agent. It stands under Agents in the chat list.",
  ]);
  expect(told()).toBe(1);
  expect((await says(NET, { persistent: true })).text).toBe(
    "This chat is a persistent agent already.",
  );
  expect(told()).toBe(1);
  expect(await says(NET, { persistent: false })).toMatchObject({
    text: "This chat is a normal chat again.",
  });
  expect(await names()).toEqual([]);
  expect((await says(NET, { persistent: "yes" })).isError).toBe(true);
  expect((await says(chat("chat-job"), { persistent: true })).isError).toBe(true);
});

test("only the person allows one messages to all, and it goes with the mark", async () => {
  const { set, allow, list, book } = await rig();
  expect(() => allow(NET, true)).toThrow("Only a persistent agent");
  await set(NET, true);
  expect(() => allow(NET, true, "a program")).toThrow("on one of your devices");
  expect(book.mayTellAll(NET)).toBe(false);
  allow(NET, true);
  expect((await list())[0]?.toAll).toBe(true);
  await book.saved();
  const next = await rig();
  expect(next.book.mayTellAll(NET)).toBe(true);
  await next.set(NET, false);
  await next.set(NET, true);
  expect(next.book.mayTellAll(NET)).toBe(false);
});

test("the feature requests go to one agent at most, the person's choice, which goes with the mark", async () => {
  const { set, takes, list, book, events } = await rig();
  const taking = async () => (await list()).map(({ requests }) => requests);
  expect(() => takes(NET, true)).toThrow("Only a persistent agent");
  await set(NET, true);
  await set(LIST, true);
  expect(() => takes(NET, true, "a program")).toThrow("on one of your devices");
  expect(book.takesRequests()).toBeNull();
  takes(NET, true);
  expect(await taking()).toEqual([true, false]);
  const before = events.length;
  takes(LIST, true);
  expect(await taking()).toEqual([false, true]);
  expect(events).toHaveLength(before + 1);
  // Taken off one that has it not: the other keeps it.
  takes(NET, false);
  expect(book.takesRequests()).toBe(LIST);
  await book.saved();
  const next = await rig();
  expect(next.book.takesRequests()).toBe(LIST);
  next.takes(LIST, false);
  expect(next.book.takesRequests()).toBeNull();
  next.takes(LIST, true);
  await next.set(LIST, false);
  expect(next.book.takesRequests()).toBeNull();
});

test("a deleted chat is out of the list, is not looked for at every look, and is back in it with its file", async () => {
  const { set, names, there, rowChanged, looks, events } = await rig();
  await set(NET, true);
  await set(LIST, true);
  there.delete(NET);
  const said = events.length;
  rowChanged(NET, true);
  expect(events.length).toBe(said + 1);
  // Its file was taken away beside the app, which has not heard of it.
  there.delete(LIST);
  expect(await names()).toEqual([]);
  const before = looks();
  await names();
  expect(looks()).toBe(before);
  for (const each of [LIST, NET]) {
    there.set(each, "file");
    rowChanged(each);
  }
  expect(await names()).toEqual([NET, LIST]);
});

test("news waits for the next turn of one that sleeps, the newest of it", async () => {
  const { set, book, waits } = await rig();
  await set(NET, true);
  for (const { id } of book.toTell.waiting(NET)) book.toTell.told(NET, id);
  expect(book.sleeps(NET)).toBe(false);
  book.setAsleep(NET, true);
  expect(book.sleeps(NET)).toBe(true);
  for (let each = 1; each <= NEWS_MAX + 2; each += 1)
    book.keepNews(NET, { source: "chat-thread", text: `News ${each}` });
  expect(waits(NET)).toHaveLength(NEWS_MAX);
  expect(waits(NET)[0]).toBe("News 3");
  // Its turn begins: it reads them, once.
  const read = book.toTell.waiting(NET);
  expect(read[0]).toEqual({ id: expect.any(String), source: "chat-thread", text: "News 3" });
  book.setAsleep(NET, false);
  for (const { id } of read) book.toTell.told(NET, id);
  expect(waits(NET)).toEqual([]);
  expect(book.sleeps(NET)).toBe(false);
  // Only a persistent agent sleeps.
  book.setAsleep(LIST, true);
  expect(book.sleeps(LIST)).toBe(false);
});

test("all of it is there again after a restart, and goes with a chat whose id changes", async () => {
  const { set, book } = await rig();
  await set(NET, true);
  await set(LIST, true);
  book.setAsleep(NET, true);
  book.keepNews(NET, { source: "slow", text: "Slow today." });
  await book.saved();
  const next = await rig();
  expect(await next.names()).toEqual([NET, LIST]);
  expect(next.book.sleeps(NET)).toBe(true);
  expect(next.waits(NET)).toHaveLength(2);
  const moved = chat("chat-moved");
  next.there.set(moved, "file");
  next.book.move(NET, moved);
  expect(await next.names()).toEqual([moved, LIST]);
  expect(next.book.sleeps(moved)).toBe(true);
  expect(next.waits(moved)).toHaveLength(2);
  expect(next.waits(NET)).toEqual([]);
});

test("a chat that goes on under the id of one that is marked too is one agent, with what it may do", async () => {
  const { set, book, names } = await rig();
  await set(NET, true);
  await set(LIST, true);
  book.allow(NET, true);
  book.move(NET, LIST);
  expect(await names()).toEqual([LIST]);
  expect(book.mayTellAll(LIST)).toBe(true);
  // Made a normal chat again, nothing of the other mark is left.
  await set(LIST, false);
  expect(book.has(LIST)).toBe(false);
});

test("an entry this version cannot read costs only itself, and the file as it was stays beside it", async () => {
  const { set, book } = await rig();
  await set(NET, true);
  await book.saved();
  const kept = JSON.parse(await readFile(file(), "utf8")) as { chats: unknown[] };
  kept.chats.push({ chat: 7 });
  await writeFile(file(), JSON.stringify(kept));
  const next = await rig();
  expect(await next.names()).toEqual([NET]);
  expect((await readdir(appDataDir)).some((name) => name.includes(".unreadable-"))).toBe(true);
});
