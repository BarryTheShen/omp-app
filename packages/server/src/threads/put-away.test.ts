import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { ThreadId, type WorkThreadAuthor, type WorkThreadId } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { type Away, backMessage, PutAway } from "./put-away";
import { WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const roots: string[] = [];
const open: PutAway[] = [];
afterEach(async () => {
  for (const away of open.splice(0)) away.close();
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const CHAT = ThreadId.parse("chat-owner");
const BY: WorkThreadAuthor = { kind: "chat", threadId: CHAT, title: "a chat" };
const PERSON: WorkThreadAuthor = { kind: "person" };
const NOW = Date.UTC(2026, 11, 24, 3, 0);
const DAY = 24 * 60 * 60_000;
const YES = { picked: ["Yes"], skipped: false };

/** A store with a thread that asks two questions in its entry `e2`, and what a start of the server reads of it. */
async function setUp() {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "put-away-"));
  roots.push(root);
  const clock = { now: NOW };
  const store = await WorkThreadStore.open(root, { now: () => clock.now });
  const asks = async (title: string): Promise<WorkThreadId> => {
    const thread = await store.open({ title, kind: "task", text: "", owner: CHAT }, BY);
    const questions = ["one", "two"].map((id) => ({
      id,
      question: `${title}, ${id}?`,
      options: [{ label: "Yes" }, { label: "No" }],
      multi: false,
    }));
    await store.post(thread.id, { type: "question", questions }, BY);
    return thread.id;
  };
  /** The server starts: what is put away, and what it tells of questions that are back. */
  const start = async () => {
    const away = await PutAway.open(store, () => clock.now);
    open.push(away);
    const told: string[] = [];
    const listen = () =>
      away.start((back) => told.push(...back.map((each: Away) => each.question)));
    return { away, told, listen };
  };
  const waiting = (away: PutAway, id: WorkThreadId) => {
    const summary = store.read(id)?.summary;
    return summary === undefined ? null : away.waitingIn(summary);
  };
  /** Until the file holds that many, `told` once each was: the next start reads it. */
  const kept = async (count: number, told = false) => {
    for (const end = Date.now() + 10_000; Date.now() < end; await moment()) {
      const away = await Bun.file(join(store.folder, "away.json"))
        .json()
        .catch(() => null);
      if (!Array.isArray(away) || away.length !== count) continue;
      if (!told || away.every((each: Away) => each.told === true)) return;
    }
    throw new Error(`the file does not hold ${count}`);
  };
  return { store, clock, asks, start, waiting, kept };
}
const moment = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("a question put away", () => {
  test("does not wait before its time; then it waits again and is told once, whichever run of the server it is", async () => {
    const { clock, asks, start, waiting, kept } = await setUp();
    const id = await asks("Plan");
    const first = await start();
    first.listen();
    await first.away.set(id, "e2", "one", NOW + DAY);
    expect(first.away.until(id, "e2", "one")).toBe(NOW + DAY);
    expect(first.away.until(id, "e2", "two")).toBeUndefined();
    expect(waiting(first.away, id)).toBe(1);
    await moment();
    expect(first.told).toEqual([]);
    first.away.close();

    // The server was down at that time.
    clock.now = NOW + DAY + 1;
    const second = await start();
    expect(waiting(second.away, id)).toBe(2);
    expect(second.away.backAt(id)).toBe(NOW + DAY);
    second.listen();
    await moment();
    expect(second.told).toEqual(["one"]);
    await kept(1, true);
    second.away.close();

    const third = await start();
    third.listen();
    await moment();
    expect(third.told).toEqual([]);
    // Its thread still counts as one the person wanted back.
    expect(third.away.backAt(id)).toBe(NOW + DAY);
  });

  test("comes back when its time comes while the server runs, and at once when the person says so", async () => {
    const { clock, asks, start, waiting } = await setUp();
    const id = await asks("Plan");
    const { away, told, listen } = await start();
    listen();
    await away.set(id, "e2", "one", NOW + 30);
    await away.set(id, "e2", "two", NOW + DAY);
    expect(waiting(away, id)).toBe(0);
    clock.now = NOW + 30;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(told).toEqual(["one"]);
    expect(waiting(away, id)).toBe(1);
    await away.set(id, "e2", "two", null);
    expect(waiting(away, id)).toBe(2);
    // Put away again, it is told again.
    await away.set(id, "e2", "one", clock.now + 30);
    clock.now += 30;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(told).toEqual(["one", "one"]);
  });

  test("answered, or its thread closed, is not told and leaves nothing behind", async () => {
    const { store, clock, asks, start, kept } = await setUp();
    const [answered, closed] = [await asks("Answered"), await asks("Closed")];
    const { away } = await start();
    await away.set(answered, "e2", "one", NOW + DAY);
    await away.set(closed, "e2", "one", NOW + DAY);
    await store.post(
      answered,
      { type: "answer", ask: "e2", questionId: "one", answer: YES },
      PERSON,
    );
    await store.post(closed, { type: "state", state: "closed" }, BY);
    await kept(0);
    clock.now = NOW + 2 * DAY;
    const next = await start();
    next.listen();
    await moment();
    expect(next.told).toEqual([]);
    expect(next.away.backAt(answered)).toBe(0);
  });

  test("the notification says the question, or for several their threads", async () => {
    const { store, asks } = await setUp();
    const [plan, look] = [await asks("Plan"), await asks("Look")];
    const back = (thread: WorkThreadId, question: string): Away => ({
      thread,
      ask: "e2",
      question,
      until: NOW,
    });
    expect(backMessage(store, [back(plan, "two")])).toEqual({
      title: "Waiting again: Plan",
      body: "Plan, two?",
    });
    expect(backMessage(store, [back(plan, "one"), back(plan, "two"), back(look, "one")])).toEqual({
      title: "3 questions are waiting again",
      body: "Plan, Look",
    });
  });
});
