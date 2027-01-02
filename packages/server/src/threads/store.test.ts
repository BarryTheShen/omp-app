import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ThreadId,
  type WorkThreadAuthor,
  WorkThreadId,
  type WorkThreadPost,
  withAttached,
} from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { WorkThreadRefused, WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

async function folder(): Promise<string> {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "threads-"));
  roots.push(root);
  return root;
}

const YOU: WorkThreadAuthor = { kind: "person" };
const CHAT = ThreadId.parse("chat-1");
const AGENT: WorkThreadAuthor = { kind: "chat", threadId: CHAT, title: "omp-app" };

function open(root: string, clock = { now: 1_000 }): Promise<WorkThreadStore> {
  let id = 0;
  return WorkThreadStore.open(root, {
    now: () => clock.now,
    newId: () => {
      id += 1;
      return `thread${id}`;
    },
  });
}

const ASK: WorkThreadPost = {
  type: "question",
  questions: [
    {
      id: "order",
      question: "Build it before or after?",
      options: [{ label: "Before" }, { label: "After" }],
      multi: false,
      recommended: 1,
    },
    { id: "why", question: "Anything to change?", options: [], multi: false },
  ],
};

describe("Workbench threads", () => {
  test("what a call posted is let go days after, in a server that runs on as at a start", async () => {
    const clock = { now: 1_000 };
    const root = await folder();
    const store = await open(root, clock);
    const about = { kind: "bug", text: "It takes 30 s", owner: null } as const;
    const { id } = await store.open({ title: "Slow", ...about }, YOU, [], "call-open");
    const day = 24 * 60 * 60 * 1000;
    clock.now += 4 * day;
    await store.post(id, { type: "message", text: "Still so" }, YOU, [], "call-later");
    for (const each of [store, await open(root, clock)])
      expect(["call-open", "call-later"].map((call) => each.taken(call)?.entry)).toEqual([
        undefined,
        "e2",
      ]);
  });

  test("keep their timeline in their files, read back the same after a restart, newest activity first", async () => {
    const root = await folder();
    const clock = { now: 1_000 };
    const store = await open(root, clock);
    const relay = await store.open(
      { title: "Browser relay", kind: "feature", text: "Drive the laptop's browser", owner: CHAT },
      AGENT,
    );
    clock.now = 2_000;
    const slow = await store.open(
      { title: "Slow new chat", kind: "bug", text: "It takes 30 s", owner: null },
      YOU,
    );
    clock.now = 3_000;
    await store.post(
      relay.id,
      {
        type: "update",
        text: "M3 done",
        progress: { done: 3, total: 4, steps: ["a", "b", "c", "d"] },
      },
      AGENT,
    );
    await store.post(relay.id, { type: "link", link: { kind: "commit", sha: "c3f173da8" } }, AGENT);
    await store.post(relay.id, { type: "link", link: { kind: "commit", sha: "c3f173da8" } }, AGENT);
    clock.now = 4_000;
    await store.post(slow.id, { type: "state", state: "closed" }, AGENT);
    await store.post(slow.id, { type: "owner", owner: CHAT }, AGENT);

    const listed = store.list();
    expect(listed.map((thread) => thread.title)).toEqual(["Slow new chat", "Browser relay"]);
    expect(listed[0]).toMatchObject({
      state: "closed",
      owner: CHAT,
      updatedAt: 4_000,
      entries: 3,
    });
    expect(listed[0]?.last).toEqual({ type: "created", text: "It takes 30 s", at: 2_000 });
    expect(listed[1]).toMatchObject({
      progress: { done: 3, total: 4 },
      links: [{ kind: "commit", sha: "c3f173da8" }],
      last: { type: "update", text: "M3 done", at: 3_000 },
      entries: 4,
    });

    const again = await open(root);
    expect(again.list()).toEqual(listed);
    expect(again.read(relay.id)?.entries).toEqual(store.read(relay.id)?.entries ?? []);
    expect(again.read(relay.id)?.entries.map((entry) => entry.id)).toEqual([
      "e1",
      "e2",
      "e3",
      "e4",
    ]);
  });

  test("keep the step names given once when a later progress gives only its count, while they name every step", async () => {
    const root = await folder();
    const store = await open(root);
    const work = await store.open(
      { title: "Native app", kind: "feature", text: "Port it", owner: CHAT },
      AGENT,
    );
    const steps = ["box", "list", "keys"];
    await store.post(
      work.id,
      { type: "update", text: "Plan", progress: { done: 0, total: 3, steps } },
      AGENT,
    );
    await store.post(
      work.id,
      { type: "update", text: "Box done", progress: { done: 1, total: 3 } },
      AGENT,
    );
    await store.post(work.id, { type: "progress", progress: { done: 2, total: 3 } }, AGENT);
    expect(store.read(work.id)?.summary.progress).toEqual({ done: 2, total: 3, steps });
    expect((await open(root)).read(work.id)?.summary.progress).toEqual({
      done: 2,
      total: 3,
      steps,
    });

    // Another number of steps: the old names no longer fit, so the count stands alone until new names come.
    await store.post(work.id, { type: "progress", progress: { done: 2, total: 4 } }, AGENT);
    expect(store.read(work.id)?.summary.progress).toEqual({ done: 2, total: 4 });
    const renamed = ["box", "list", "keys", "settings"];
    await store.post(
      work.id,
      { type: "progress", progress: { done: 3, total: 4, steps: renamed } },
      AGENT,
    );
    expect(store.read(work.id)?.summary.progress).toEqual({ done: 3, total: 4, steps: renamed });
  });

  test("keep a thread's tags as its last tags entry set them, once each, and after a restart", async () => {
    const root = await folder();
    const store = await open(root);
    const thread = await store.open(
      { title: "Scroll jumps", kind: "bug", text: "On the phone", owner: CHAT },
      AGENT,
    );
    expect(thread.tags).toBeUndefined();
    await store.post(thread.id, { type: "tags", tags: ["iOS", "phone", "ios"] }, YOU);
    expect(store.read(thread.id)?.summary.tags).toEqual(["ios", "phone"]);
    await store.post(thread.id, { type: "tags", tags: [] }, YOU);
    expect(store.read(thread.id)?.summary.tags).toEqual([]);
    await store.post(thread.id, { type: "tags", tags: ["scroll"] }, AGENT);
    expect((await open(root)).read(thread.id)?.summary.tags).toEqual(["scroll"]);
    await expect(
      store.post(thread.id, { type: "tags", tags: ["two words"] }, YOU),
    ).rejects.toThrow();
  });

  test("are found by every word of a search in their title, tags or any entry, newest activity first", async () => {
    const root = await folder();
    const clock = { now: 1_000 };
    const store = await open(root, clock);
    const scroll = await store.open(
      { title: "Scroll jumps", kind: "bug", text: "The chat jumps while reading", owner: CHAT },
      YOU,
    );
    clock.now = 2_000;
    const release = await store.open(
      { title: "Release 0.3", kind: "task", text: "Build and install", owner: CHAT },
      AGENT,
    );
    clock.now = 3_000;
    await store.post(release.id, { type: "update", text: "The iPhone build passed" }, AGENT);
    await store.post(scroll.id, { type: "tags", tags: ["iphone"] }, YOU);
    clock.now = 4_000;
    await store.post(release.id, ASK, AGENT);

    expect(store.search("IPHONE")).toEqual([release.id, scroll.id]);
    expect(store.search("iphone jumps")).toEqual([scroll.id]);
    expect(store.search("build passed")).toEqual([release.id]);
    // A question's words and its choices count too ("Build it before or after?").
    expect(store.search("before")).toEqual([release.id]);
    expect(store.search("nothing-like-this")).toEqual([]);
    expect(store.search("   ")).toEqual([]);
  });

  test("read the states older releases wrote as open or closed", async () => {
    const root = await folder();
    const store = await open(root);
    const ids = [];
    for (const title of ["Was in progress", "Was waiting", "Was done"])
      ids.push((await store.open({ title, kind: "task", text: "x", owner: CHAT }, AGENT)).id);
    const by = JSON.stringify(AGENT);
    for (const [index, word] of ["in_progress", "waiting", "done"].entries())
      await appendFile(
        join(root, "threads", `${ids[index]}.jsonl`),
        `{"id":"e2","at":2000,"by":${by},"type":"state","state":"${word}"}\n`,
      );
    const again = await open(root);
    expect(ids.map((id) => again.read(id)?.summary.state)).toEqual(["open", "open", "closed"]);
  });

  test("drop a last line cut short, so the next entry is a line of its own and reads back", async () => {
    const root = await folder();
    const store = await open(root);
    const thread = await store.open(
      { title: "Torn", kind: "task", text: "first", owner: null },
      YOU,
    );
    await store.post(thread.id, { type: "message", text: "second" }, YOU);
    const path = join(store.folder, `${thread.id}.jsonl`);
    await appendFile(path, '{"id":"e3","at":5,"by":{"kind":"person"},"type":"mess');

    const reopened = await open(root);
    expect(reopened.read(thread.id)?.summary.entries).toBe(2);
    expect((await readFile(path, "utf8")).endsWith("}\n")).toBe(true);
    await reopened.post(thread.id, { type: "message", text: "third" }, YOU);

    const third = await open(root);
    expect(
      third.read(thread.id)?.entries.map((entry) => entry.type === "message" && entry.text),
    ).toEqual([false, "second", "third"]);
  });

  test("take a post that did not get to the disk whole out again, and never give an entry's id twice", async () => {
    const root = await folder();
    const store = await open(root);
    const thread = await store.open(
      { title: "Full disk", kind: "task", text: "first", owner: null },
      YOU,
    );
    await store.post(thread.id, { type: "message", text: "second" }, YOU);
    const path = join(store.folder, `${thread.id}.jsonl`);
    const whole = await readFile(path, "utf8");
    // A kind of entry a newer server wrote: this one skips it, and leaves its number alone.
    await appendFile(path, `${JSON.stringify({ id: "e3", at: 5, by: YOU, type: "from-later" })}\n`);
    const reopened = await open(root);
    const { entry } = await reopened.post(thread.id, { type: "message", text: "fourth" }, YOU);
    expect(entry.id).toBe("e4");
    expect(reopened.read(thread.id)?.entries.map((each) => each.id)).toEqual(["e1", "e2", "e4"]);
    expect((await readFile(path, "utf8")).startsWith(whole)).toBe(true);
  });

  test("skip a line they cannot read and a file that does not start with its opening", async () => {
    const root = await folder();
    const store = await open(root);
    const thread = await store.open(
      { title: "Kept", kind: "task", text: "first", owner: null },
      YOU,
    );
    await appendFile(join(store.folder, `${thread.id}.jsonl`), "not json\n");
    await store.settled();
    await writeFile(
      join(store.folder, "headless1.jsonl"),
      `${JSON.stringify({ id: "e1", at: 1, by: YOU, type: "message", text: "no opening" })}\n`,
    );
    const reopened = await open(root);
    expect(reopened.list().map((summary) => summary.title)).toEqual(["Kept"]);
    await reopened.post(thread.id, { type: "message", text: "after" }, YOU);
    expect(reopened.read(thread.id)?.summary.entries).toBe(2);
  });

  test("count the questions that wait, take answers until they are sent, and refuse what does not fit", async () => {
    const root = await folder();
    const store = await open(root);
    const thread = await store.open(
      { title: "Voice", kind: "feature", text: "plan", owner: CHAT },
      AGENT,
    );
    const { entry: ask } = await store.post(thread.id, ASK, AGENT);
    expect(store.read(thread.id)?.summary.unanswered).toBe(2);
    expect(store.read(thread.id)?.summary.last).toMatchObject({
      type: "question",
      text: "Build it before or after?",
    });

    const answer = (questionId: string, picked: string[], extra: object = {}) =>
      store.post(
        thread.id,
        { type: "answer", ask: ask.id, questionId, answer: { picked, skipped: false, ...extra } },
        YOU,
      );
    const refused = async (change: Promise<unknown>, words: string) => {
      const error = await change.then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(WorkThreadRefused);
      expect((error as Error).message).toContain(words);
    };

    await refused(answer("order", ["Sideways"]), 'no choice "Sideways"');
    await refused(answer("order", ["Before", "After"]), "allows only one choice");
    await refused(answer("nope", ["Before"]), 'no question "nope"');
    await refused(answer("why", []), "is empty");
    await refused(
      store.post(thread.id, { type: "sent", ask: ask.id, questionIds: ["order"] }, YOU),
      "has no answer to send",
    );

    await answer("order", ["Before"]);
    await answer("order", ["After"]);
    expect(store.read(thread.id)?.summary.unanswered).toBe(1);
    await store.post(
      thread.id,
      { type: "answer", ask: ask.id, questionId: "why", answer: { picked: [], skipped: true } },
      YOU,
    );
    expect(store.read(thread.id)?.summary.unanswered).toBe(0);
    await store.post(thread.id, { type: "sent", ask: ask.id, questionIds: ["order", "why"] }, YOU);
    await refused(answer("order", ["Before"]), "was already answered and sent");
    await refused(
      store.post(thread.id, { type: "sent", ask: ask.id, questionIds: ["order"] }, YOU),
      "was already sent",
    );

    const reopened = await open(root);
    expect(reopened.read(thread.id)?.summary.unanswered).toBe(0);
    await refusedIn(reopened, thread.id, ask.id);
  });

  test("refuse a thread that is not there and a question that recommends a choice it lacks", async () => {
    const root = await folder();
    const store = await open(root);
    const missing = await store
      .post(WorkThreadId.parse("nothread1"), { type: "message", text: "hi" }, YOU)
      .then(
        () => null,
        (caught: unknown) => caught,
      );
    expect(missing).toBeInstanceOf(WorkThreadRefused);
    const thread = await store.open({ title: "Ask", kind: "task", text: "x", owner: null }, AGENT);
    const bad = await store
      .post(
        thread.id,
        {
          type: "question",
          questions: [
            {
              id: "q",
              question: "Which?",
              options: [{ label: "A" }],
              multi: false,
              recommended: 3,
            },
          ],
        },
        AGENT,
      )
      .then(
        () => null,
        (caught: unknown) => caught,
      );
    expect(bad).toBeInstanceOf(WorkThreadRefused);
    expect(store.read(thread.id)?.summary.entries).toBe(1);
  });

  test("tell listeners each change only once it is in the file", async () => {
    const root = await folder();
    const store = await open(root);
    const heard: Array<{ entries: number; linesOnDisk: number }> = [];
    store.subscribe((summary) => {
      // Read at once, as the listener is told: the entry it hears of is in the file already.
      const onDisk = readFileSync(join(store.folder, `${summary.id}.jsonl`), "utf8");
      heard.push({ entries: summary.entries, linesOnDisk: onDisk.trim().split("\n").length });
    });
    const thread = await store.open(
      { title: "Heard", kind: "task", text: "first", owner: null },
      YOU,
    );
    await store.post(thread.id, { type: "message", text: "second" }, YOU);
    expect(heard).toEqual([
      { entries: 1, linesOnDisk: 1 },
      { entries: 2, linesOnDisk: 2 },
    ]);
  });

  test("mark what a chat adds as new to the person until they read it, kept across a restart", async () => {
    const root = await folder();
    const clock = { now: 1_000 };
    const store = await open(root, clock);
    const isNew = (summary: { heardAt?: number | null; seenAt?: number }) =>
      summary.heardAt != null && summary.heardAt > (summary.seenAt ?? 0);
    // The person's own thread and words are never news to them.
    const mine = await store.open({ title: "Mine", kind: "task", text: "do it", owner: CHAT }, YOU);
    expect(mine.heardAt).toBeNull();
    clock.now = 2_000;
    expect(isNew((await store.post(mine.id, { type: "message", text: "more" }, YOU)).summary)).toBe(
      false,
    );
    // A chat's update is; a close by the chat, an answer handed over, or the app's idle note is not.
    clock.now = 3_000;
    const told = (
      await store.post(mine.id, { type: "update", text: "Done the first part." }, AGENT)
    ).summary;
    expect(told.heardAt).toBe(3_000);
    expect(isNew(told)).toBe(true);
    clock.now = 4_000;
    const closed = (await store.post(mine.id, { type: "state", state: "closed" }, AGENT)).summary;
    expect(closed.heardAt).toBe(3_000);
    // A thread a chat opens is news at once.
    const theirs = await store.open(
      { title: "Theirs", kind: "question", text: "", owner: CHAT },
      AGENT,
    );
    expect(isNew(theirs)).toBe(true);
    // Read: not new; a time before the kept one moves nothing back, one ahead of now is kept as now.
    clock.now = 5_000;
    const read = await store.seen(mine.id, 3_000);
    expect(read.seenAt).toBe(3_000);
    expect(isNew(read)).toBe(false);
    expect((await store.seen(mine.id, 2_000)).seenAt).toBe(3_000);
    expect((await store.seen(theirs.id, 9_999_999)).seenAt).toBe(5_000);
    // News after the read lights it again.
    clock.now = 6_000;
    expect(
      isNew(
        (await store.post(mine.id, { type: "progress", progress: { done: 1, total: 2 } }, AGENT))
          .summary,
      ),
    ).toBe(true);
    await store.settled();
    const again = await open(root, clock);
    const byId = new Map(again.list().map((summary) => [summary.id, summary]));
    expect(byId.get(mine.id)).toMatchObject({ heardAt: 6_000, seenAt: 3_000 });
    expect(byId.get(theirs.id)).toMatchObject({ heardAt: 4_000, seenAt: 5_000 });
    await expect(again.seen(WorkThreadId.parse("nosuch1"), 1)).rejects.toBeInstanceOf(
      WorkThreadRefused,
    );
  });

  test("keep a pin across new entries and a restart; unpin; pinning again keeps the first time", async () => {
    const root = await folder();
    const clock = { now: 1_000 };
    const store = await open(root, clock);
    const first = await store.open({ title: "First", kind: "task", text: "", owner: CHAT }, AGENT);
    const second = await store.open({ title: "Second", kind: "bug", text: "", owner: CHAT }, AGENT);
    clock.now = 2_000;
    expect((await store.setPinned(second.id, true)).pinnedAt).toBe(2_000);
    clock.now = 3_000;
    expect((await store.setPinned(second.id, true)).pinnedAt).toBe(2_000);
    expect((await store.setPinned(first.id, true)).pinnedAt).toBe(3_000);
    // A new entry keeps the pin.
    const posted = await store.post(second.id, { type: "update", text: "More." }, AGENT);
    expect(posted.summary.pinnedAt).toBe(2_000);
    expect("pinnedAt" in (await store.setPinned(first.id, false))).toBe(false);
    await store.settled();
    const again = await open(root, clock);
    const byId = new Map(again.list().map((summary) => [summary.id, summary]));
    expect(byId.get(second.id)?.pinnedAt).toBe(2_000);
    expect(byId.get(first.id)?.pinnedAt).toBeUndefined();
    await expect(again.setPinned(WorkThreadId.parse("nosuch1"), true)).rejects.toBeInstanceOf(
      WorkThreadRefused,
    );
  });

  test("count every thread as read on the first start after the update, so nothing lights up at once", async () => {
    const root = await folder();
    const clock = { now: 1_000 };
    const before = await open(root, clock);
    const thread = await before.open({ title: "Old", kind: "task", text: "", owner: CHAT }, AGENT);
    clock.now = 2_000;
    await before.post(thread.id, { type: "update", text: "News from before the update." }, AGENT);
    await before.settled();
    // As a server from before it left the folder: no seen file.
    await rm(join(before.folder, "seen.json"));
    const after = await open(root, clock);
    expect(after.list()[0]).toMatchObject({ heardAt: 2_000, seenAt: 2_000 });
    expect(JSON.parse(await readFile(join(after.folder, "seen.json"), "utf8"))).toEqual({
      [thread.id]: 2_000,
    });
  });

  test("show a row's latest words as plain text: Markdown's marks off, its lines joined", async () => {
    const store = await open(await folder());
    const thread = await store.open(
      {
        title: "Memory recall setting",
        kind: "question",
        text: "**Problem:** Hindsight's `recall` took 9–18 s.\n\n- **Open / Closed tabs**, see [the plan](PLAN.md)\n> keep *300*",
        owner: CHAT,
      },
      AGENT,
    );
    expect(store.read(thread.id)?.summary.last?.text).toBe(
      "Problem: Hindsight's recall took 9–18 s. Open / Closed tabs, see the plan keep 300",
    );
    const posted = await store.post(
      thread.id,
      {
        type: "update",
        text: "## Done\n1. `thread_open` and snake_case names stay\n```ts\nx * y * z\n```",
      },
      AGENT,
    );
    expect(posted.summary.last?.text).toBe("Done thread_open and snake_case names stay x * y * z");
    const files = [{ name: "notes.txt", size: "2 KB" }];
    const message = { type: "message", text: withAttached("Read **these**", files) } as const;
    const sent = await store.post(thread.id, message, { kind: "person" });
    expect(sent.summary.last?.text).toBe("Read these (+ notes.txt)");
    // A row holds 160 letters: an emoji that stands across the cut is left out whole.
    const long = { type: "update", text: `${"x".repeat(158)}🕵️ and more` } as const;
    const cut = await store.post(thread.id, long, AGENT);
    expect(cut.summary.last?.text).toBe(`${"x".repeat(158)}…`);
  });

  test("read complete once closed: steps a chat left unticked show done, also after a restart", async () => {
    const root = await folder();
    const store = await open(root);
    const work = await store.open(
      { title: "Release", kind: "task", text: "Ship it", owner: CHAT },
      AGENT,
    );
    await store.post(
      work.id,
      { type: "progress", progress: { done: 5, total: 6, steps: ["a", "b", "c", "d", "e", "f"] } },
      AGENT,
    );
    const closed = await store.post(work.id, { type: "state", state: "closed" }, AGENT);
    expect(closed.summary.progress).toMatchObject({ done: 6, total: 6 });
    expect((await open(root)).read(work.id)?.summary.progress).toMatchObject({ done: 6, total: 6 });
  });
});

/** An answer to a sent question is refused after a restart too: what was sent stays sent. */
async function refusedIn(store: WorkThreadStore, id: WorkThreadId, ask: string): Promise<void> {
  const error = await store
    .post(
      id,
      { type: "answer", ask, questionId: "order", answer: { picked: ["Before"], skipped: false } },
      YOU,
    )
    .then(
      () => null,
      (caught: unknown) => caught,
    );
  expect(error).toBeInstanceOf(WorkThreadRefused);
}
