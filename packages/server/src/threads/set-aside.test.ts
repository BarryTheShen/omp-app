import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { ThreadId, type WorkThreadAuthor } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { SET_ASIDE_MS, setAsideNow } from "./set-aside";
import { WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const OVER = ThreadId.parse("chat-over");
const USED = ThreadId.parse("chat-used");
const PERSON: WorkThreadAuthor = { kind: "person" };
const by = (threadId: ThreadId): WorkThreadAuthor => ({ kind: "chat", threadId, title: "a chat" });
const START = Date.UTC(2026, 11, 1);
const HOUR = 60 * 60 * 1000;

/** A store with one asking thread of each chat; `active` says when each chat last did something. */
async function setUp() {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "set-aside-"));
  roots.push(root);
  const clock = { now: START };
  const active = new Map<ThreadId, number | null>([
    [OVER, START],
    [USED, START],
  ]);
  const store = await WorkThreadStore.open(root, { now: () => clock.now });
  const asks = async (owner: ThreadId, title: string) => {
    const thread = await store.open({ title, kind: "task", text: "work", owner }, by(owner));
    await store.post(
      thread.id,
      {
        type: "question",
        questions: [{ id: "go", question: "Approve?", options: [], multi: false }],
      },
      by(owner),
    );
    return thread.id;
  };
  const look = () =>
    setAsideNow(
      store,
      async (chat) => active.get(chat) ?? null,
      () => clock.now,
    );
  return { store, clock, active, asks, look };
}

describe("questions set aside", () => {
  test("three days after the last word in the thread and in its chat, and not while either is newer", async () => {
    const { clock, active, asks, look } = await setUp();
    const over = await asks(OVER, "Asked by a chat that is over");
    await asks(USED, "Asked by a chat still used");
    clock.now = START + SET_ASIDE_MS - 1;
    active.set(USED, clock.now);
    expect([...(await look())]).toEqual([]);
    clock.now += 1;
    expect([...(await look())]).toEqual([over]);
    // Its chat goes on: they wait again.
    active.set(OVER, clock.now - HOUR);
    expect([...(await look())]).toEqual([]);
  });

  test("a word in the thread brings them back; a thread with nothing to answer, or closed, is never aside", async () => {
    const { store, clock, asks, look } = await setUp();
    const written = await asks(OVER, "Written in");
    const closed = await asks(OVER, "Closed");
    const answered = await asks(OVER, "Answered");
    await store.post(closed, { type: "state", state: "closed" }, by(OVER));
    const ask = store.read(answered)?.entries.find((entry) => entry.type === "question")?.id ?? "";
    await store.post(
      answered,
      {
        type: "answer",
        ask,
        questionId: "go",
        answer: { picked: [], typed: "yes", skipped: false },
      },
      PERSON,
    );
    clock.now = START + SET_ASIDE_MS;
    expect([...(await look())]).toEqual([written]);
    await store.post(written, { type: "message", text: "still there?" }, PERSON);
    expect([...(await look())]).toEqual([]);
  });

  test("a chat that is gone counts as over; one whose time cannot be read counts as used", async () => {
    const { store, clock, active, asks } = await setUp();
    const gone = await asks(OVER, "Its chat is gone");
    await asks(USED, "Its chat cannot be read");
    active.set(OVER, null);
    clock.now = START + SET_ASIDE_MS;
    const aside = await setAsideNow(
      store,
      async (chat) => {
        if (chat === USED) throw new Error("the disk is busy");
        return active.get(chat) ?? null;
      },
      () => clock.now,
    );
    expect([...aside]).toEqual([gone]);
  });

  test("a question the person put away waits again for three days from its time, however old it is", async () => {
    const { store, clock, active, asks } = await setUp();
    const wanted = await asks(OVER, "Put away for a week");
    const look = (now: number) => {
      clock.now = now;
      const away = { backAt: () => START + 7 * 24 * HOUR };
      return setAsideNow(
        store,
        async (chat) => active.get(chat) ?? null,
        () => clock.now,
        away,
      );
    };
    expect([...(await look(START + 8 * 24 * HOUR))]).toEqual([]);
    expect([...(await look(START + 7 * 24 * HOUR + SET_ASIDE_MS))]).toEqual([wanted]);
  });
});
