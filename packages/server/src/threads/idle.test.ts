import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { ThreadId, type WorkThreadAuthor } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { closeIdleQuestions, IDLE_CLOSED_TEXT, QUESTION_IDLE_MS } from "./idle";
import { WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const CHAT = ThreadId.parse("chat-1");
const AGENT: WorkThreadAuthor = { kind: "chat", threadId: CHAT, title: "omp-app" };

describe("quick questions close by themselves", () => {
  test("a Question thread 15 minutes quiet with nothing waiting closes; work threads, unsorted ones and waiting questions stay open", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const root = await mkdtemp(join(DATA, "idle-"));
    roots.push(root);
    const clock = { now: 1_000 };
    const store = await WorkThreadStore.open(root, { now: () => clock.now });
    const open = (title: string, kind: "question" | "bug" | "new") =>
      store.open({ title, kind, text: "x", owner: CHAT }, AGENT);
    const quiet = await open("When is it done?", "question");
    const bug = await open("Slow list", "bug");
    // Not sorted yet (opened from Workbench's box): it may be real work, so no timer closes it.
    const unsorted = await open("Make the list faster", "new");
    const waiting = await open("Which limit?", "question");
    await store.post(
      waiting.id,
      { type: "question", questions: [{ id: "q", question: "30 s?", options: [], multi: false }] },
      AGENT,
    );
    clock.now = 1_000 + QUESTION_IDLE_MS / 2;
    const recent = await open("Just asked", "question");

    // An agent's job is still at it: its chat has not come to answer yet.
    expect(await closeIdleQuestions(store, 1_000 + QUESTION_IDLE_MS, () => true)).toEqual([]);

    // Not 15 minutes yet: nothing closes.
    expect(await closeIdleQuestions(store, 1_000 + QUESTION_IDLE_MS - 1)).toEqual([]);

    clock.now = 1_000 + QUESTION_IDLE_MS;
    expect(await closeIdleQuestions(store, clock.now)).toEqual([quiet.id]);
    const closed = store.read(quiet.id);
    expect(closed?.summary.state).toBe("closed");
    expect(closed?.entries.at(-2)).toMatchObject({
      type: "update",
      text: IDLE_CLOSED_TEXT,
      by: { kind: "app" },
    });
    // Its row keeps the thread's own last words, not the closing note every closed question would share.
    expect(closed?.summary.last?.text).toBe("x");
    for (const id of [bug.id, unsorted.id, waiting.id, recent.id])
      expect(store.read(id)?.summary.state).toBe("open");
    // Closed ones are left alone after.
    expect(await closeIdleQuestions(store, clock.now + QUESTION_IDLE_MS * 3)).not.toContain(
      quiet.id,
    );
  });

  test("the person's word last keeps a question open until the chat answers; the chat's reply starts the 15 minutes", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const root = await mkdtemp(join(DATA, "idle-"));
    roots.push(root);
    const clock = { now: 1_000 };
    const store = await WorkThreadStore.open(root, { now: () => clock.now });
    const PERSON: WorkThreadAuthor = { kind: "person" };
    // Opened by the person and never answered: no timer closes it.
    const asked = await store.open(
      { title: "Update less often?", kind: "question", text: "x", owner: CHAT },
      PERSON,
    );
    clock.now += QUESTION_IDLE_MS * 3;
    expect(await closeIdleQuestions(store, clock.now)).toEqual([]);
    // The chat answers: 15 minutes after its reply it closes, not before.
    await store.post(asked.id, { type: "update", text: "Yes, done." }, AGENT);
    const answeredAt = clock.now;
    clock.now = answeredAt + QUESTION_IDLE_MS - 1;
    expect(await closeIdleQuestions(store, clock.now)).toEqual([]);
    // The person writes again before then: open until the chat answers that too.
    await store.post(asked.id, { type: "message", text: "One more thing" }, PERSON);
    clock.now = answeredAt + QUESTION_IDLE_MS * 4;
    expect(await closeIdleQuestions(store, clock.now)).toEqual([]);
    await store.post(asked.id, { type: "update", text: "Done too." }, AGENT);
    clock.now += QUESTION_IDLE_MS;
    expect(await closeIdleQuestions(store, clock.now)).toEqual([asked.id]);
  });

  test("a question another chat asks stays open until the chat it was put to answers", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const root = await mkdtemp(join(DATA, "idle-"));
    roots.push(root);
    const clock = { now: 1_000 };
    const store = await WorkThreadStore.open(root, { now: () => clock.now });
    const OTHER: WorkThreadAuthor = {
      kind: "chat",
      threadId: ThreadId.parse("chat-2"),
      title: "Trip",
    };
    const asked = await store.open(
      { title: "Is this right?", kind: "question", text: "x", owner: CHAT },
      OTHER,
    );
    clock.now += QUESTION_IDLE_MS * 3;
    expect(await closeIdleQuestions(store, clock.now)).toEqual([]);
    await store.post(asked.id, { type: "update", text: "Yes." }, AGENT);
    await store.post(asked.id, { type: "message", text: "And this?" }, OTHER);
    clock.now += QUESTION_IDLE_MS;
    expect(await closeIdleQuestions(store, clock.now)).toEqual([]);
    await store.post(asked.id, { type: "update", text: "That, too." }, AGENT);
    clock.now += QUESTION_IDLE_MS;
    expect(await closeIdleQuestions(store, clock.now)).toEqual([asked.id]);
  });
});
