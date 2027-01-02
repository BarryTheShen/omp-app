import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionFilePath, ThreadId } from "@omp-app/contracts";
import type { ChatEvent, HelpersEvent } from "@omp-app/contracts/chat-host";
import { ChatHelpersBook } from "./chat-helpers";
import { removeTree } from "./modules/A1/fs/remove-tree";

const HOUR = 60 * 60 * 1000;
const chat = ThreadId.parse("chat-one");
const file = SessionFilePath.parse("/sessions/-w/chat-one.jsonl");
const said = (working: string[], ended: HelpersEvent["ended"] = []): HelpersEvent => ({
  type: "helpers",
  working,
  ended,
});

const books: ChatHelpersBook[] = [];
const folders: string[] = [];
afterEach(async () => {
  await Promise.all(books.splice(0).map((book) => book.close()));
  await Promise.all(folders.splice(0).map((folder) => removeTree(folder)));
});

/** A book on a file of its own, and the next server's on the same file. */
async function kept() {
  const folder = await mkdtemp(join(tmpdir(), "omp-helpers-"));
  folders.push(folder);
  const path = join(folder, "helpers.json");
  const clock = { now: Date.now() };
  const open = async (): Promise<ChatHelpersBook> => {
    const book = await ChatHelpersBook.open(path, { now: () => clock.now });
    books.push(book);
    return book;
  };
  return { path, clock, open };
}

/** How many of the chat's work, as its row in the chat list has it, and how many ends are kept. */
const counts = (book: ChatHelpersBook, threadId = chat, at = file) => {
  const row = book.list().find((each) => each.threadId === threadId);
  return [row?.working ?? 0, book.endsOf(at).size];
};

test("two helpers at once count as they start and end, and one that is woken counts once", async () => {
  const { open, clock } = await kept();
  const book = await open();
  let told = 0;
  book.subscribe(() => {
    told += 1;
  });
  expect(book.list()).toEqual([]);
  book.onEvent(chat, file, said(["a"]));
  book.onEvent(chat, file, said(["a", "b"]));
  const row = { threadId: chat, sessionFile: file, working: 2, recent: 2, at: clock.now };
  expect(book.list()).toEqual([row]);
  clock.now += 1;
  book.onEvent(chat, file, said(["b"], [{ id: "a", at: clock.now, name: "Reads" }]));
  expect(counts(book)).toEqual([1, 1]);
  // An app from before reads the ended ones again as this moves against `working`.
  expect(book.list()[0]?.recent).toBe(2);
  expect(book.endsOf(file).get("a")?.name).toBe("Reads");
  book.onEvent(chat, file, said(["b", "a"]));
  expect(counts(book)).toEqual([2, 0]);
  expect(told).toBe(4);
});

test("a chat of which none works any more is not in the list, and one that takes another's place is told", async () => {
  const { open, clock } = await kept();
  const book = await open();
  const at = () => book.list()[0]?.at;
  book.onEvent(chat, file, said(["a"]));
  const began = clock.now;
  clock.now += 1;
  // Said again as it was: nothing changed.
  book.onEvent(chat, file, said(["a"]));
  expect(at()).toBe(began);
  book.onEvent(chat, file, said(["b"], [{ id: "a", at: clock.now }]));
  expect(at()).toBe(clock.now);
  book.onEvent(chat, file, said([], [{ id: "b", at: clock.now }]));
  expect(book.list()).toEqual([]);
});

test("the ends outlast the server, and what worked as the computer went down has ended, until its host says it works", async () => {
  const { open, clock } = await kept();
  const before = await open();
  before.onEvent(chat, file, said(["a", "b"]));
  before.onEvent(chat, file, said(["b"], [{ id: "a", at: clock.now, name: "Reads" }]));
  await before.close();

  clock.now += HOUR;
  const after = await open();
  expect(counts(after)).toEqual([0, 2]);
  expect(after.endsOf(file).get("a")?.name).toBe("Reads");
  // Its omp outlived the server: it says what it has at work, and what ended while nobody listened.
  after.onEvent(chat, file, said(["b"], [{ id: "c", at: clock.now }]));
  expect(counts(after)).toEqual([1, 2]);
});

test("an end is kept for a day, and a chat without one is gone from the file too", async () => {
  const { open, clock, path } = await kept();
  const book = await open();
  book.onEvent(chat, file, said([], [{ id: "a", at: clock.now }]));
  clock.now += 23 * HOUR;
  const other = ThreadId.parse("chat-two");
  book.onEvent(other, SessionFilePath.parse("/sessions/-w/chat-two.jsonl"), said(["b"]));
  expect(counts(book)).toEqual([0, 1]);
  clock.now += 2 * HOUR;
  book.onEvent(other, file, said(["b", "c"]));
  await book.close();
  expect(Object.keys(JSON.parse(await readFile(path, "utf8")).chats)).toEqual([other]);
});

test("a chat whose omp goes on to another session leaves its helpers behind, ended; what else a host may send changes nothing", async () => {
  const book = await (await kept()).open();
  book.onEvent(chat, file, said(["a"], [{ id: "b", at: Date.now() }]));
  book.left(chat);
  // The host lets its helpers go as the session changes, and says so when the chat has its new id already.
  const next = ThreadId.parse("chat-next");
  const nextFile = SessionFilePath.parse("/sessions/-w/chat-next.jsonl");
  book.onEvent(next, nextFile, said([]));
  expect(counts(book, next, nextFile)).toEqual([0, 0]);
  expect(counts(book)).toEqual([0, 2]);
  for (const event of [
    { type: "helpers", working: "a" },
    { type: "helpers", working: [], ended: [{ id: 1 }] },
    { type: "agent_start" },
  ])
    book.onEvent(chat, file, event as unknown as ChatEvent);
  expect(counts(book)).toEqual([0, 2]);
});

test("a host that names a thousand new ends again and again does not grow the book: the latest stay", async () => {
  const { open, clock } = await kept();
  const book = await open();
  for (let round = 0; round < 5; round += 1) {
    clock.now += 1;
    const ends = Array.from({ length: 1_000 }, (_, n) => ({ id: `${round}-${n}`, at: clock.now }));
    book.onEvent(chat, file, said([], ends));
  }
  expect(counts(book)).toEqual([0, 1_000]);
  expect([...book.endsOf(file).keys()].every((id) => id.startsWith("4-"))).toBe(true);
});
