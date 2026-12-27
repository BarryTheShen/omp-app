import { afterEach, describe, expect, jest, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { questionTypeKey, ThreadId, type WorkThreadAuthor } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { PutAway } from "./put-away";
import { QuestionClocks, readAfter } from "./question-clocks";
import { WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const HOUR = 60 * 60_000;
const ends: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});

const CHAT = ThreadId.parse("chat-owner");
const BY: WorkThreadAuthor = { kind: "chat", threadId: CHAT, title: "a chat" };
const PERSON: WorkThreadAuthor = { kind: "person" };

/** Waits until something is so, as long as a busy computer may take. */
async function until(so: () => boolean): Promise<void> {
  for (const end = Date.now() + 4_000; !so(); await Bun.sleep(5))
    if (Date.now() > end) throw new Error(`never so: ${so}`);
}

/** A thread that asks some questions, the clocks as a start of the server reads them, and those that went ahead. */
async function setUp(...names: string[]) {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "question-clocks-"));
  ends.push(() => removeTree(root));
  const store = await WorkThreadStore.open(root);
  const away = await PutAway.open(store);
  const { id } = await store.open({ title: "Keep it?", kind: "task", text: "", owner: CHAT }, BY);
  const questions = names.map((name) => ({
    id: name,
    question: `Keep ${name}?`,
    options: [{ label: "Yes" }, { label: "No" }],
    multi: false,
    recommended: 0,
  }));
  const { entry } = await store.post(id, { type: "question", questions }, BY);
  const went: string[] = [];
  const start = async (
    goAhead?: () => Promise<void>,
    now?: () => number,
  ): Promise<QuestionClocks> => {
    const clocks = await QuestionClocks.open(store, away, now);
    ends.push(async () => {
      // One write more, behind those still under way: the folder is taken away after them.
      await clocks.set([clock(names[0] ?? "", HOUR)]);
      clocks.close();
    });
    clocks.start(async ({ question }) => {
      await goAhead?.();
      went.push(question);
    });
    return clocks;
  };
  const clock = (question: string, inMs: number) => {
    const at = Date.now() + inMs;
    return { thread: id, ask: entry.id, question, at, pick: "Yes", undo: "Say so." };
  };
  const left = (clocks: QuestionClocks): string[] =>
    names.filter((name) => clocks.all()[id]?.[questionTypeKey(entry.id, name)] !== undefined);
  return { store, away, id, ask: entry.id, went, start, clock, left };
}

describe("a question that goes ahead by itself", () => {
  test("goes when its time comes, once, also one whose time came while the server was off", async () => {
    const { went, start, clock, left } = await setUp("soon", "later", "off");
    const clocks = await start();
    const waiting = [clock("later", 3 * HOUR), clock("off", HOUR)];
    await clocks.set([clock("soon", 30), ...waiting]);
    await until(() => left(clocks).length < 3);
    expect(went).toEqual(["soon"]);
    expect(left(clocks)).toEqual(["later", "off"]);
    // Written after what was forgotten: the file is as it stays.
    await clocks.set(waiting);
    clocks.close();

    const after = await start(undefined, () => Date.now() + 2 * HOUR);
    await until(() => left(after).length < 2);
    expect(went).toEqual(["soon", "off"]);
    expect(left(after)).toEqual(["later"]);
  });

  test("does not once it is answered, put away or stopped, or its thread is closed", async () => {
    const { store, away, id, ask, start, clock, left } = await setUp("a", "b", "c", "d");
    const clocks = await start();
    let told = 0;
    clocks.subscribe(() => {
      told += 1;
    });
    await clocks.set(["a", "b", "c", "d"].map((name) => clock(name, HOUR)));
    const answer = { picked: ["No"], skipped: false };
    await store.post(id, { type: "answer", ask, questionId: "a", answer }, PERSON);
    await away.set(id, ask, "b", Date.now() + HOUR);
    await clocks.stop(id, ask, "c");
    expect(left(clocks)).toEqual(["d"]);
    expect(told).toBe(4);
    await store.post(id, { type: "state", state: "closed" }, PERSON);
    expect(clocks.all()).toEqual({});
  });

  test("does not once the person wrote in its thread; what a chat writes there does not hold it", async () => {
    const { store, id, start, clock, left } = await setUp("one");
    const clocks = await start();
    await clocks.set([clock("one", HOUR)]);
    await store.post(id, { type: "update", text: "Working on the rest." }, BY);
    expect(left(clocks)).toEqual(["one"]);
    await store.post(id, { type: "message", text: "No, leave it out." }, PERSON);
    expect(left(clocks)).toEqual([]);
  });

  test("goes within a minute of its time also when the computer slept meanwhile", async () => {
    const { store, went, clock } = await setUp("one");
    let now = Date.now();
    jest.useFakeTimers();
    try {
      const clocks = await QuestionClocks.open(store, undefined, () => now);
      clocks.start(async ({ question }) => void went.push(question));
      await clocks.set([clock("one", 24 * HOUR)]);
      now += 25 * HOUR;
      jest.advanceTimersByTime(60_000);
      expect(went).toEqual(["one"]);
      clocks.close();
    } finally {
      jest.useRealTimers();
    }
  });

  test("keeps its clock when it could not go ahead", async () => {
    const { went, start, clock, left } = await setUp("one", "two");
    let tried = 0;
    const clocks = await start(() => {
      tried += 1;
      return Promise.reject(new Error("the disk is full"));
    });
    await clocks.set([clock("one", 10), clock("two", 10)]);
    await until(() => tried === 2);
    expect(went).toEqual([]);
    expect(left(clocks)).toEqual(["one", "two"]);
  });

  test("goes an hour from now at the soonest, two weeks at the latest", () => {
    const now = Date.parse("2026-12-26T08:00:00Z");
    expect(readAfter("24h", now)).toBe(now + 24 * HOUR);
    expect(readAfter("1h", now)).toBe(now + HOUR);
    for (const wrong of ["30m", "15d", "none", "soon"])
      expect(() => readAfter(wrong, now)).toThrow('after: from "1h" to "14d"');
  });
});
