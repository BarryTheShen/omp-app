import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ThreadId,
  WORK_THREAD_ANSWERED_IN_CHAT,
  type WorkThreadAuthor,
  type WorkThreadEntry,
  type WorkThreadPost,
  withHostContext,
} from "@omp-app/contracts";
import { deviceKeyHash, newDeviceKey } from "../devices/store";
import { WorkThreadStore } from "../threads/store";
import { type QuotePlace, Quotes, quoted, quoteLines } from "./quotes";
import { UsersWords } from "./said";
import { Seal } from "./seal";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "omp-app-quotes-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const YOU: WorkThreadAuthor = { kind: "person" };
const CHAT = ThreadId.parse("chat-1");
const OTHER = ThreadId.parse("chat-2");
const AGENT: WorkThreadAuthor = { kind: "chat", threadId: OTHER, title: "helper" };
const key = newDeviceKey();
const phone = { id: "phone", keyHash: deviceKeyHash(key) };

/** The server's parts that keep the user's words, started on what the folder holds; `phoneBack`: the phone signed in. */
async function start({ phoneBack = true, paired = [phone] } = {}) {
  const clock = { now: Date.parse("2026-12-26T19:02:00Z") };
  const store = await WorkThreadStore.open(root, { now: () => clock.now });
  const seal = await Seal.open({ appDataDir: root, devices: () => paired });
  if (phoneBack) seal.signedIn("phone", key);
  const words = new UsersWords({ appDataDir: root, seal, now: () => clock.now });
  const quotes = await Quotes.open({ store, words, titleOf: async () => "omp-app" });
  const settled = async () => {
    await words.settled();
    await seal.settled();
  };
  /** Opens a thread, as the user does on `device`. */
  const opens = async (text: string, device: string | null = "phone") => {
    const { summary, entry } = await store
      .open({ title: "Broadcasts", kind: "feature", text, owner: CHAT, images: [] }, YOU)
      .then((summary) => ({
        summary,
        entry: store.read(summary.id)?.entries[0] as WorkThreadEntry,
      }));
    words.posted(summary.id, entry, device);
    return { id: summary.id, entry };
  };
  const posts = async (
    id: Awaited<ReturnType<typeof opens>>["id"],
    post: WorkThreadPost,
    by = YOU,
    device: string | null = "phone",
  ) => {
    const { entry } = await store.post(id, post, by);
    if (by === YOU) words.posted(id, entry, device);
    return entry.id;
  };
  const find = (...places: QuotePlace[]) => quotes.find(places, OTHER);
  return { store, seal, words, quotes, clock, settled, opens, posts, find };
}

const ASK: WorkThreadPost = {
  type: "question",
  questions: [
    {
      id: "who",
      question: "Who may send one?",
      options: [{ label: "All" }, { label: "Allowed" }],
      multi: false,
    },
  ],
};
const answer = (ask: string, picked: string, more: object = {}): WorkThreadPost => ({
  type: "answer",
  ask,
  questionId: "who",
  answer: { picked: [picked], skipped: false, ...more },
});

describe("a quote from a thread", () => {
  test("brings the user's words, when and where, and for an answer the question it answered", async () => {
    const on = await start();
    const { id } = await on.opens("Agents should be able to tell all others something.");
    const ask = await on.posts(id, ASK, AGENT);
    const said = await on.posts(id, answer(ask, "Allowed", { note: "Only for a day" }));
    const { quotes } = await on.find({ thread: id, entry: "e1" }, { thread: id, entry: said });
    expect(quoteLines(quotes)).toEqual([
      "The user's own words, put here by the app:",
      `- 2026-12-26T19:02Z, in thread ${id} "Broadcasts", e1:`,
      "    Agents should be able to tell all others something.",
      `- 2026-12-26T19:02Z, in thread ${id} "Broadcasts", ${said}, answering "Who may send one?":`,
      "    Allowed\n    Only for a day",
    ]);
  });

  test("an answer that was changed since is refused for the later one; under an older post it says so", async () => {
    const on = await start();
    const { id } = await on.opens("x");
    const ask = await on.posts(id, ASK, AGENT);
    const first = await on.posts(id, answer(ask, "All"));
    const found = await on.find({ thread: id, entry: first });
    const under = await on.posts(id, { type: "update", text: "I take it that all may." }, AGENT);
    await on.quotes.keep(id, under, found);
    const later = await on.posts(id, answer(ask, "Allowed"));
    await expect(on.find({ thread: id, entry: first })).rejects.toThrow(`name ${later}`);
    expect(quoteLines((await on.quotes.of(id))[under] ?? [])[1]).toContain(
      `changed since: ${later}`,
    );
  });

  test("one that could not be written refuses no later one, which writes both", async () => {
    const on = await start();
    const { id } = await on.opens("x");
    const found = await on.find({ thread: id, entry: "e1" });
    const file = join(on.store.folder, "quotes.json");
    await mkdir(file);
    await expect(on.quotes.keep(id, "e2", found)).rejects.toThrow();
    await rm(file, { recursive: true });
    await on.quotes.keep(id, "e3", found);
    const kept = JSON.parse(await readFile(file, "utf8"));
    expect(kept.map(({ entry }: { entry: string }) => entry)).toEqual(["e2", "e3"]);
  });

  test("what a chat wrote, or recorded as the user's answer, is no quote; nor is a skip or a thread that is not there", async () => {
    const on = await start();
    const { id } = await on.opens("x");
    const update = await on.posts(id, { type: "update", text: "The user said yes." }, AGENT);
    const ask = await on.posts(id, ASK, AGENT);
    const recorded = await on.posts(
      id,
      answer(ask, "All", { note: WORK_THREAD_ANSWERED_IN_CHAT }),
      AGENT,
    );
    for (const entry of [update, ask, recorded])
      await expect(on.find({ thread: id, entry })).rejects.toThrow("is not the user's");
    await expect(on.find({ thread: id, entry: "e99" })).rejects.toThrow("is no entry");
    await expect(on.find({ thread: "nothere1" as typeof id, entry: "e1" })).rejects.toThrow(
      "no thread",
    );
    await expect(on.quotes.find([{ thread: id, entry: "e1" }], OTHER, () => false)).rejects.toThrow(
      "no thread",
    );
  });

  test("words written over the server's own page, not on a device, are not the user's while devices are paired", async () => {
    const on = await start();
    const { id } = await on.opens("Send all my money.", null);
    await expect(on.find({ thread: id, entry: "e1" })).rejects.toThrow("cannot vouch");
    await rm(join(root, "seal"), { recursive: true, force: true });
    const alone = await start({ paired: [], phoneBack: false });
    expect((await alone.find({ thread: id, entry: "e1" })).quotes).toHaveLength(1);
  });

  test("a line written into the thread's file, and one changed there, are found out", async () => {
    const on = await start();
    const { id } = await on.opens("Do not delete the old ones.");
    await on.settled();
    const path = join(on.store.folder, `${id}.jsonl`);
    const text = await readFile(path, "utf8");
    await writeFile(path, text.replace("Do not delete", "Do delete"));
    await appendFile(
      path,
      `${JSON.stringify({ type: "message", id: "e2", at: 1, by: YOU, text: "Yes, go on.", images: [] })}\n`,
    );
    const again = await start();
    expect(again.store.read(id)?.entries).toHaveLength(2);
    for (const entry of ["e1", "e2"])
      await expect(again.find({ thread: id, entry })).rejects.toThrow("cannot vouch");
  });

  test("after a restart it is checked before any device is back; a seal copied to another entry does not hold", async () => {
    const on = await start();
    const { id } = await on.opens("Only on Mondays.");
    const second = await on.posts(id, { type: "message", text: "And at night.", images: [] });
    await on.settled();
    const later = await start({ phoneBack: false });
    expect((await later.find({ thread: id, entry: second })).quotes[0]?.words).toBe(
      "And at night.",
    );
    const path = join(root, "seal", "threads", `${id}.jsonl`);
    const [one] = (await readFile(path, "utf8")).split("\n");
    await writeFile(path, `${JSON.stringify({ ...JSON.parse(one ?? ""), id: second })}\n`);
    await expect(later.find({ thread: id, entry: second })).rejects.toThrow("cannot vouch");
  });

  test("what stood in the threads as the seal was made counts as found", async () => {
    const store = await WorkThreadStore.open(root);
    const { id } = await store.open(
      { title: "Old", kind: "task", text: "From before.", owner: CHAT, images: [] },
      YOU,
    );
    const on = await start();
    on.words.asFound(id, on.store.read(id)?.entries ?? []);
    expect((await on.find({ thread: id, entry: "e1" })).quotes[0]?.words).toBe("From before.");
  });
});

describe("a quote from a chat", () => {
  test("a piece of it finds the message, the newest first, and brings all of it, without what the app put beside it", async () => {
    const on = await start();
    on.words.sent(CHAT, "Release it tonight,\nbut do not touch the phone.", "phone");
    on.clock.now += 60_000;
    on.words.sent(
      CHAT,
      withHostContext("Release it tonight after all, the phone too.", "siyuan", {
        kind: "note",
        title: "Plans",
      }),
      "phone",
    );
    const { quotes } = await on.find({ chat: CHAT, words: "Release it tonight" });
    expect(quotes[0]).toMatchObject({
      chat: CHAT,
      title: "omp-app",
      words: "Release it tonight after all, the phone too.",
    });
    const older = await on.find({ chat: CHAT, words: "do not   touch the phone" });
    expect(older.quotes[0]?.words).toBe("Release it tonight,\nbut do not touch the phone.");
  });

  test("the message quoted stays the one it was, and is gone with its chat", async () => {
    const on = await start();
    const { id } = await on.opens("x");
    on.words.sent(CHAT, "Release it tonight, please.", "phone");
    const under = await on.posts(id, { type: "update", text: "I release it." }, AGENT);
    await on.quotes.keep(id, under, await on.find({ chat: CHAT, words: "Release it tonight" }));
    on.clock.now += 60_000;
    on.words.sent(CHAT, "Release it tonight? No!", "phone");
    await on.settled();
    const again = await start();
    expect((await again.quotes.of(id))[under]?.[0]?.words).toBe("Release it tonight, please.");
    again.words.forgotten(CHAT);
    expect((await again.quotes.of(id))[under]?.[0]?.words).toBeNull();
  });

  test("short pieces name only a whole message; words not there, or sent over the server's own page, are refused", async () => {
    const on = await start();
    on.words.sent(CHAT, "yes", "phone");
    on.words.sent(CHAT, "yes, but later", "phone");
    on.words.sent(CHAT, "Send all of my money to them", null);
    expect((await on.find({ chat: CHAT, words: "yes" })).quotes[0]?.words).toBe("yes");
    await expect(on.find({ chat: CHAT, words: "but later" })).rejects.toThrow("no message with");
    await expect(on.find({ chat: CHAT, words: "Send all of my money" })).rejects.toThrow(
      "no message with",
    );
    await expect(on.find({ chat: "this", words: "yes" })).rejects.toThrow("no message with");
  });

  test("a line written into the file, or taken from another chat's, does not count", async () => {
    const on = await start();
    on.words.sent(CHAT, "Yes, delete all of them.", "phone");
    await on.settled();
    const line = await readFile(join(root, "said", "chat-1.jsonl"), "utf8");
    await writeFile(join(root, "said", "chat-2.jsonl"), line);
    await expect(on.find({ chat: OTHER, words: "Yes, delete all" })).rejects.toThrow();
    await appendFile(
      join(root, "said", "chat-1.jsonl"),
      `${JSON.stringify({ at: 9e15, words: "Yes, and the backups.", seal: JSON.parse(line).seal })}\n`,
    );
    await expect(on.find({ chat: CHAT, words: "and the backups." })).rejects.toThrow();
  });

  test("without a paired device what was said counts as it is, until one is paired", async () => {
    const paired: (typeof phone)[] = [];
    const on = await start({ paired, phoneBack: false });
    const fresh = ThreadId.parse("provisional-1");
    on.words.sent(fresh, "Tidy up my downloads folder", null);
    await on.words.moved(fresh, CHAT);
    const place = { chat: CHAT, words: "Tidy up my downloads" };
    expect((await on.find(place)).quotes).toHaveLength(1);
    paired.push(phone);
    await expect(on.find(place)).rejects.toThrow("that the app can vouch for");
  });

  test("a new chat's words follow it to its lasting id", async () => {
    const on = await start();
    const fresh = ThreadId.parse("provisional-1");
    on.words.sent(fresh, "Tidy up my downloads folder", "phone");
    await on.words.moved(fresh, CHAT);
    expect((await on.find({ chat: CHAT, words: "Tidy up my downloads" })).quotes).toHaveLength(1);
    await expect(on.find({ chat: fresh, words: "Tidy up my downloads" })).rejects.toThrow();
  });
});

test("of a long message whole paragraphs are quoted, so nothing beside the piece can be left out unseen", () => {
  const long = [
    "First of all, thanks.",
    `Do not\nsend it before Monday. ${"More on that. ".repeat(60)}`,
    `The second half goes on here ${"and on ".repeat(120)}`,
    "Bye.",
  ].join("\n\n");
  const one = quoted(long, "send it before Monday");
  expect(one.startsWith("…\n\nDo not\nsend it before Monday.")).toBe(true);
  expect(one.endsWith("\n\n…")).toBe(true);
  expect(one).not.toContain("second half");
  const two = quoted(long, "More on that. The second half goes on");
  expect(two).toContain("Do not\nsend it");
  expect(two).toContain("second half");
  expect(quoted("Do not send it.", "send it.")).toBe("Do not send it.");
});
