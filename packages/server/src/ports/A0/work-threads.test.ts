import { afterEach, describe, expect, test } from "bun:test";
import { cp, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import {
  AppFailure,
  FolderPath,
  splitAppNotice,
  type TaskTarget,
  ThreadId,
  type WaitingQuestions,
  type WorkThreadGlance,
  WorkThreadId,
  type WorkThreadList,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { PutAway } from "../../threads/put-away";
import { QuestionTypes } from "../../threads/question-types";
import { SET_ASIDE_MS } from "../../threads/set-aside";
import { WorkThreadStore } from "../../threads/store";
import { createWorkThreadsRuntime, GLANCE_CLIENT, recentOf } from "./work-threads";

const DATA = join(import.meta.dir, "../../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const CHAT = ThreadId.parse("chat-owner");
const MAIN = ThreadId.parse("chat-main");
const NEW = ThreadId.parse("chat-new");

interface Sent {
  readonly target: TaskTarget;
  readonly source: string | undefined;
  readonly text: string;
  /** The images that went with the notice, as the chat gets them. */
  readonly images: readonly unknown[];
}

/** A folder of threads as it is now, for a server of its own. */
async function copied(root: string): Promise<string> {
  const copy = await mkdtemp(join(DATA, "threads-port-"));
  await cp(root, copy, { recursive: true });
  return copy;
}

async function setup(
  options: {
    /** The chat is gone: the notice is kept, and never taken. */
    gone?: boolean;
    /** Handing a notice over fails, as when the server stops just then. */
    stops?: boolean;
    /** Called as a notice is handed over, which waits for it. */
    handingOver?: () => Promise<void>;
    titleOf?: (threadId: ThreadId) => Promise<string | null>;
    harnessOf?: (threadId: ThreadId) => Promise<string | undefined>;
    now?: () => number;
    /** When a chat last did something. */
    lastActiveOf?: (threadId: ThreadId) => Promise<number | null>;
    /** The folder of a server before this one. */
    root?: string;
    /** Questions can be put away. */
    away?: boolean;
    /** And have a type. */
    typed?: boolean;
  } = {},
) {
  await Bun.write(join(DATA, ".keep"), "");
  const root = options.root ?? (await mkdtemp(join(DATA, "threads-port-")));
  roots.push(root);
  let id = 0;
  const store = await WorkThreadStore.open(root, {
    newId: () => {
      id += 1;
      return `thread${id}`;
    },
  });
  const sent: Sent[] = [];
  /** The id of each notice handed over, taken or not. */
  const noticeIds: (string | undefined)[] = [];
  const told = (target: TaskTarget, text: string, images: readonly unknown[]): void => {
    const notice = splitAppNotice(text);
    sent.push({ target, source: notice?.source, text: notice?.text ?? text, images });
  };
  const events: unknown[] = [];
  const away = options.away === true ? await PutAway.open(store, options.now) : undefined;
  const types = options.typed === true ? await QuestionTypes.open(store, away) : undefined;
  const runtime = createWorkThreadsRuntime({
    store,
    ...(away === undefined ? {} : { away }),
    ...(types === undefined ? {} : { types }),
    publish: (_stream, payload) => events.push(payload),
    ...(options.titleOf === undefined ? {} : { titleOf: options.titleOf }),
    ...(options.harnessOf === undefined ? {} : { harnessOf: options.harnessOf }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.lastActiveOf === undefined ? {} : { lastActiveOf: options.lastActiveOf }),
    tell: async (threadId, text, { images = [], onFailed, id }) => {
      noticeIds.push(id);
      if (options.stops === true) throw new Error("the server stops");
      await options.handingOver?.();
      if (options.gone === true) return onFailed?.("Could not find the chat chat-owner");
      told({ kind: "chat", threadId }, text, images);
    },
    start: async (folder, text, images) => {
      told({ kind: "new", folder }, text, images);
      return NEW;
    },
  });
  const handlers = runtime.registration.handlers as Record<
    string,
    (args: unknown, context: { client?: string }) => unknown
  >;
  const call = <T>(method: string, args: unknown, client?: string): Promise<T> =>
    Promise.resolve().then(
      () => handlers[method]?.(args, client === undefined ? {} : { client }) as T,
    );
  const { hook, refreshed, setAside, cameBack, goAhead, tellUntold } = runtime;
  return {
    root,
    store,
    types,
    sent,
    noticeIds,
    events,
    call,
    hook,
    refreshed,
    setAside,
    cameBack,
    goAhead,
    tellUntold,
  };
}

test("a question whose time is over goes ahead with the chat's own pick, once, and takes the person's other answers along", async () => {
  const { call, store, sent, goAhead } = await setup();
  const by = { kind: "chat", threadId: CHAT, title: "a chat" } as const;
  const { id } = await store.open({ title: "Plan", kind: "task", text: "", owner: CHAT }, by);
  const questions = ["one", "two"].map((one) => ({
    id: one,
    question: `Keep ${one}?`,
    options: [{ label: "Yes" }, { label: "No" }],
    multi: false,
    recommended: 1,
  }));
  const { entry } = await store.post(id, { type: "question", questions }, by);
  const answer = { picked: ["Yes"], skipped: false };
  await call("answer", { id, ask: entry.id, questionId: "two", answer });
  expect(sent).toEqual([]);

  const undo = "say so here, and it is put back.";
  const clock = { thread: id, ask: entry.id, question: "one", at: 0, pick: "No", undo };
  await goAhead(clock);
  const [ahead, answers] = sent.map(({ text }) => text);
  expect(ahead).toContain('nobody answered "Keep one?" (one)');
  expect(ahead).toContain(`the option you recommended: No. How you said it is taken back: ${undo}`);
  expect(answers).toContain('the person\'s answer to your question:\n\n"Keep two?" (two):\nYes');
  expect(store.askOf(id, entry.id)?.answers.get("one")).toEqual({
    picked: ["No"],
    note: `Continued without an answer. To undo this: ${undo}`,
    skipped: false,
  });
  expect(store.read(id)?.summary.unanswered).toBe(0);

  // Again, as after a server that ended before it had forgotten the clock; and over the person's own answer.
  await goAhead(clock);
  await goAhead({ ...clock, question: "two" });
  expect(sent).toHaveLength(2);
  expect(store.askOf(id, entry.id)?.answers.get("two")).toEqual(answer);
});

test("the person's last answer while the chat is told that a question's time is over: the chat hears each as what it is", async () => {
  const begun = Promise.withResolvers<void>();
  const handedOver = Promise.withResolvers<void>();
  const { call, store, sent, goAhead } = await setup({
    handingOver: () => {
      begun.resolve();
      return handedOver.promise;
    },
  });
  const by = { kind: "chat", threadId: CHAT, title: "a chat" } as const;
  const { id } = await store.open({ title: "Plan", kind: "task", text: "", owner: CHAT }, by);
  const options = [{ label: "Yes" }, { label: "No" }];
  const questions = ["one", "two"].map((one) => ({
    id: one,
    question: `Keep ${one}?`,
    options,
    multi: false,
    recommended: 1,
  }));
  const { entry } = await store.post(id, { type: "question", questions }, by);
  const ahead = goAhead({
    thread: id,
    ask: entry.id,
    question: "one",
    at: 0,
    pick: "No",
    undo: "Say so.",
  });
  await begun.promise;
  const answer = { picked: ["Yes"], skipped: false };
  const given = call("answer", { id, ask: entry.id, questionId: "two", answer });
  // Long enough for the answer to be written.
  await Bun.sleep(20);
  handedOver.resolve();
  await Promise.all([ahead, given]);
  expect(sent).toHaveLength(2);
  expect(sent[0]?.text).toContain("nobody answered");
  expect(sent[1]?.text).toEndWith(
    'the person\'s answer to your question:\n\n"Keep two?" (two):\nYes',
  );
  expect(store.askOf(id, entry.id)?.sent.size).toBe(2);
});

test("the person's answer and the end of a question's time at the same moment: the first is the only one", async () => {
  const { call, store, sent, goAhead } = await setup();
  const by = { kind: "chat", threadId: CHAT, title: "a chat" } as const;
  for (const first of ["No", "Yes"]) {
    sent.length = 0;
    const { id } = await store.open({ title: "Plan", kind: "task", text: "", owner: CHAT }, by);
    const options = [{ label: "Yes" }, { label: "No" }];
    const questions = [{ id: "one", question: "Keep?", options, multi: false, recommended: 0 }];
    const { entry } = await store.post(id, { type: "question", questions }, by);
    const theirs = { ask: entry.id, questionId: "one", answer: { picked: ["No"], skipped: false } };
    const clock = { thread: id, ask: entry.id, question: "one", at: 0, pick: "Yes", undo: "Say." };
    const both =
      first === "No"
        ? [store.post(id, { type: "answer", ...theirs }, { kind: "person" }), goAhead(clock)]
        : [goAhead(clock), call("answer", { id, ...theirs })];
    const [one, other] = await Promise.allSettled(both);
    expect([one?.status, other?.status]).toEqual(["fulfilled", "rejected"]);
    // (The person's goes to the chat with the call that gave it, left out here.)
    expect(sent).toHaveLength(first === "No" ? 0 : 1);
    expect(store.askOf(id, entry.id)?.answers.get("one")?.picked).toEqual([first]);
  }
});

test("the person moves a question to what they do themselves: the widget asks and counts the others, the app has them all", async () => {
  const { call, store, types } = await setup({ away: true, typed: true });
  const by = { kind: "chat", threadId: CHAT, title: "a chat" } as const;
  const { id } = await store.open({ title: "Plan", kind: "task", text: "", owner: CHAT }, by);
  const questions = ["one", "two", "three"].map((one) => ({
    id: one,
    question: `${one}?`,
    options: [],
    multi: false,
  }));
  const { entry } = await store.post(id, { type: "question", questions }, by);
  const move = (questionId: string) =>
    call<WorkThreadSummary>("setQuestionType", { id, ask: entry.id, questionId, type: "do" });
  expect((await move("one")).unanswered).toBe(3);
  await move("two");
  await expect(move("four")).rejects.toThrow("does not have this question");
  expect(types?.all()).toEqual({ [id]: { "e2/one": "do", "e2/two": "do", "e2/three": "tell" } });
  // Put away, it does not wait: it is not taken off twice.
  let told = 0;
  types?.subscribe(() => {
    told += 1;
  });
  const until = Date.now() + 60_000;
  await call("putAway", { id, ask: entry.id, questionId: "two", until });
  expect(told).toBe(1);
  expect(types?.all()).toEqual({ [id]: { "e2/one": "do", "e2/three": "tell" } });

  const glance = await call<WorkThreadGlance>("glance", {});
  expect(glance.list.threads.map((thread) => thread.unanswered)).toEqual([1]);
  expect(
    glance.reads[id]?.entries.flatMap((each) =>
      each.type === "question" ? each.questions.map((question) => question.id) : [],
    ),
  ).toEqual(["three"]);
  expect((await call<WorkThreadList>("list", {})).threads[0]?.unanswered).toBe(2);
});

describe("a page's start list (closed: recent)", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const NOW = 100 * DAY;
  const thread = (id: string, fields: Partial<WorkThreadSummary>) =>
    ({
      id,
      owner: CHAT,
      state: "closed",
      updatedAt: NOW - 10 * DAY,
      ...fields,
    }) as WorkThreadSummary;

  test("keeps open threads, recently closed ones and closed ones beside an open one; the rest only by id, by chat", () => {
    const listed = [
      thread("open", { state: "open" }),
      thread("recent", { updatedAt: NOW - DAY }),
      thread("old", {}),
      thread("old-elsewhere", { owner: MAIN }),
      thread("old-unowned", { owner: null }),
      thread("sub-of-open", { parent: "open" as never }),
      thread("parent-of-open-sub", {}),
      thread("open-sub", { state: "open", parent: "parent-of-open-sub" as never }),
    ];
    const { threads, left } = recentOf(listed, NOW);
    expect(threads.map((one) => one.id)).toEqual([
      "open",
      "recent",
      "sub-of-open",
      "parent-of-open-sub",
      "open-sub",
    ] as never);
    expect(left).toEqual([
      { owner: CHAT, ids: ["old"] },
      { owner: MAIN, ids: ["old-elsewhere"] },
      { owner: null, ids: ["old-unowned"] },
    ] as never);
  });

  test("the port answers the recent list when asked, and every thread otherwise", async () => {
    const { store, call } = await setup({ now: () => Date.now() + 10 * DAY });
    const person = { kind: "person" } as const;
    const done = await store.open({ title: "Done", kind: "task", text: "x", owner: CHAT }, person);
    await store.post(done.id, { type: "state", state: "closed" }, person);
    await store.open({ title: "Going", kind: "task", text: "y", owner: CHAT }, person);
    const all = await call<{ threads: unknown[]; left?: unknown }>("list", {});
    expect(all.threads).toHaveLength(2);
    expect(all.left).toBeUndefined();
    const recent = await call<{ threads: { title: string }[]; left?: unknown }>("list", {
      closed: "recent",
    });
    expect(recent.threads.map((one) => one.title)).toEqual(["Going"]);
    expect(recent.left).toEqual([{ owner: CHAT, ids: [done.id] }]);
  });

  test("an app that asks for them gets the names of the threads it has only by id", async () => {
    const { store, call } = await setup({ now: () => Date.now() + 10 * DAY });
    const person = { kind: "person" } as const;
    const done = await store.open({ title: "Done", kind: "task", text: "x", owner: CHAT }, person);
    await store.post(done.id, { type: "state", state: "closed" }, person);
    const list = (more: object) =>
      call<WorkThreadList>("list", { closed: "recent", ...more }).then(({ names }) => names);
    expect(await list({})).toBeUndefined();
    expect(await list({ names: true })).toEqual({ [done.id]: "Done" });
    expect(await list({ names: true, since: "" })).toEqual({ [done.id]: "Done" });
    // What changed since is all it gets with a stamp: it has the names.
    const { stamp } = await call<WorkThreadList>("list", { closed: "recent", since: "" });
    expect(await list({ names: true, since: stamp })).toBeUndefined();
  });

  test("a thread's last words name another thread by its name as it is now", async () => {
    const { store, call } = await setup();
    const by = { kind: "person" } as const;
    const disk = await store.open({ title: "Disk", kind: "bug", text: "x", owner: CHAT }, by);
    const other = await store.open({ title: "Other", kind: "task", text: "y", owner: CHAT }, by);
    await store.post(other.id, { type: "update", text: `The steps are in \`${disk.id}\`.` }, by);
    const last = async () =>
      (await call<WorkThreadList>("list", {})).threads.find(({ id }) => id === other.id)?.last
        ?.text;
    expect(await last()).toBe("The steps are in Disk.");
    await store.post(disk.id, { type: "title", title: "The disk is almost full" }, by);
    expect(await last()).toBe("The steps are in The disk is almost full.");
  });
});

test("a thread's chat of another harness than omp is named so to those who ask alone, in the whole list and in what changed", async () => {
  const { store, call } = await setup({
    titleOf: async () => "The roof",
    harnessOf: async () => "pi",
  });
  await store.open({ title: "Tiles", kind: "task", text: "", owner: CHAT }, { kind: "person" });
  const chat = { threadId: CHAT, title: "The roof", folder: null };
  const chats = async (args: object) => (await call<WorkThreadList>("list", args)).chats;
  for (const args of [{}, { closed: "recent", since: "" }, { owner: CHAT }]) {
    expect(await chats(args)).toEqual([chat]);
    expect(await chats({ ...args, harnesses: true })).toEqual([{ ...chat, harness: "pi" }]);
  }
});

describe("a list a page keeps (since)", () => {
  test("a page that names its stamp gets only the threads that changed since; one of another run of the server gets them all", async () => {
    const { store, call } = await setup({ titleOf: async (id) => `Chat ${id}` });
    const open = (title: string) =>
      call<WorkThreadSummary>("open", {
        title,
        kind: "task",
        text: "What it is about",
        to: { kind: "chat", threadId: CHAT },
      });
    const first = await open("First");
    const second = await open("Second");
    const list = (since?: string) =>
      call<WorkThreadList>("list", {
        closed: "recent",
        ...(since === undefined ? {} : { since }),
      });
    // A page that does not ask with one gets no stamp: it is an older one.
    expect("stamp" in (await list())).toBe(false);
    const whole = await list("");
    expect([whole.threads.length, whole.since]).toEqual([2, undefined]);
    const nothing = await list(whole.stamp);
    expect(nothing).toEqual({
      threads: [],
      mainChat: null,
      chats: [{ threadId: CHAT, title: `Chat ${CHAT}`, folder: null }],
      stamp: whole.stamp ?? "",
      since: "found",
    });
    // Read, pinned or written in: each is a change of the thread's row.
    await store.setPinned(second.id, true);
    await call("setState", { id: first.id, state: "closed" });
    const news = await list(nothing.stamp);
    expect(new Map(news.threads.map((thread) => [thread.id, thread.state]))).toEqual(
      new Map([
        [first.id, "closed"],
        [second.id, "open"],
      ]),
    );
    expect((await list(news.stamp)).threads).toEqual([]);
    const restarted = await list("0a1b2c3d:7");
    expect([restarted.threads.length, restarted.since]).toEqual([2, undefined]);
    expect(restarted.stamp).toBe(news.stamp as string);
  });

  test("a thread opened while another page's list is being made comes with the next one", async () => {
    let named = (): void => {};
    const naming = new Promise<void>((resolve) => {
      named = resolve;
    });
    const { call } = await setup({ titleOf: () => naming.then(() => "A chat") });
    const open = (title: string) =>
      call<WorkThreadSummary>("open", {
        title,
        kind: "task",
        text: "What it is about",
        to: { kind: "chat", threadId: CHAT },
      });
    const list = (since: string) => call<WorkThreadList>("list", { closed: "recent", since });
    await open("First");
    // Its chat's name is still being read as the second thread comes.
    const early = list("");
    await open("Second");
    const late = list("");
    named();
    await early;
    expect((await late).threads.map((thread) => thread.title).sort()).toEqual(["First", "Second"]);
  });

  test("a new briefing comes with it once", async () => {
    const { store, call, refreshed } = await setup();
    const since = async (stamp?: string) =>
      call<WorkThreadList>("list", { closed: "recent", since: stamp ?? "" });
    const { stamp } = await since();
    await store.setBriefing({ at: 5, text: "Today" } as never);
    refreshed();
    const news = await since(stamp);
    expect(news.briefing).toEqual({ at: 5, text: "Today" } as never);
    expect("briefing" in (await since(news.stamp))).toBe(false);
  });
});

describe("the widget's and watch's glance", () => {
  test("carries the open threads and only the questions still open of those asking, also to a phone build that reads the list and the timelines itself", async () => {
    const { store, call } = await setup();
    const person = { kind: "person" } as const;
    const asking = await store.open(
      { title: "Asking", kind: "task", text: "x".repeat(5_000), owner: CHAT },
      person,
    );
    await store.post(asking.id, { type: "message", text: "y".repeat(5_000) }, person);
    const { entry: ask } = await store.post(
      asking.id,
      {
        type: "question",
        questions: [
          { id: "a", question: "A?", options: [], multi: false },
          {
            id: "b",
            question: "B?",
            context: "w".repeat(3_000),
            options: [{ label: "Yes", description: "v".repeat(3_000) }],
            recommended: 0,
            multi: false,
          },
        ],
      },
      { kind: "app" },
    );
    await call("answer", {
      id: asking.id,
      ask: ask.id,
      questionId: "a",
      answer: { picked: [], typed: "yes", skipped: false },
    });
    await call("sendAnswers", { id: asking.id, ask: ask.id });
    await store.open({ title: "Quiet", kind: "task", text: "z", owner: CHAT }, person);
    const done = await store.open({ title: "Done", kind: "task", text: "w", owner: CHAT }, person);
    await store.post(done.id, { type: "state", state: "closed" }, person);

    const glance = await call<{
      list: { threads: { title: string }[]; briefing?: unknown; left?: unknown };
      reads: Record<string, { entries: { type: string }[] }>;
    }>("glance", {});
    expect(glance.list.threads.map((one) => one.title).sort()).toEqual(["Asking", "Quiet"]);
    expect(glance.list.briefing).toBeUndefined();
    expect(glance.list.left).toBeUndefined();
    // What the widget's `Glance.build` reads of a timeline: the ask, with its question not answered yet.
    const asked = [
      {
        ...ask,
        questions: [
          { id: "b", question: "B?", options: [{ label: "Yes" }], recommended: 0, multi: false },
        ],
      },
    ];
    expect(glance.reads).toEqual({ [asking.id]: { entries: asked } });
    expect(JSON.stringify(glance).length).toBeLessThan(2_500);

    const list = await call<unknown>("list", { closed: "recent" }, GLANCE_CLIENT);
    expect(list).toEqual(glance.list);
    const read = await call<{ entries: unknown }>("read", { id: asking.id }, GLANCE_CLIENT);
    expect(read.entries).toEqual(asked);
    // The app itself gets a thread whole.
    const whole = await call<{ entries: unknown[] }>("read", { id: asking.id }, "@omp-app/native");
    expect(whole.entries.length).toBeGreaterThan(3);
  });

  test("a row beyond the widget's twelve is only counted", async () => {
    const { store, call } = await setup();
    for (let at = 0; at < 14; at += 1)
      await store.open(
        { title: `T${at}`, kind: "task", text: `words of ${at}`, owner: CHAT },
        { kind: "person" },
      );
    const { threads } = await call<{ threads: { last: unknown }[] }>("list", {}, GLANCE_CLIENT);
    expect(threads.length).toBe(14);
    expect(threads.filter((thread) => thread.last !== null).length).toBe(12);
  });
});

describe("a chat's open threads read ahead (readOpen)", () => {
  test("sends that chat's open threads in full, leaving out those the page holds with the same count of entries", async () => {
    const { store, call } = await setup();
    const person = { kind: "person" } as const;
    const kept = await store.open({ title: "Kept", kind: "task", text: "x", owner: CHAT }, person);
    const grown = await store.open(
      { title: "Grown", kind: "task", text: "y", owner: CHAT },
      person,
    );
    await store.post(grown.id, { type: "message", text: "more" }, person);
    const closed = await store.open(
      { title: "Done", kind: "task", text: "z", owner: CHAT },
      person,
    );
    await store.post(closed.id, { type: "state", state: "closed" }, person);
    await store.open({ title: "Elsewhere", kind: "task", text: "w", owner: MAIN }, person);

    const read = await call<{ threads: { summary: { title: string }; entries: unknown[] }[] }>(
      "readOpen",
      { owner: CHAT, have: { [kept.id]: 1, [grown.id]: 1 } },
    );
    expect(read.threads.map((thread) => [thread.summary.title, thread.entries.length])).toEqual([
      ["Grown", 2],
    ]);
  });

  test("sends a thread the page holds that closed, or went to another chat, since: it would open it as it was", async () => {
    const { store, call } = await setup();
    const person = { kind: "person" } as const;
    const open = (title: string) =>
      store.open({ title, kind: "task", text: "x", owner: CHAT }, person);
    const [closed, known, unheld] = [
      await open("Closed"),
      await open("Known"),
      await open("Unheld"),
    ];
    for (const { id } of [closed, known, unheld])
      await store.post(id, { type: "state", state: "closed" }, person);
    const read = await call<{ threads: { summary: { title: string; state: string } }[] }>(
      "readOpen",
      { owner: CHAT, have: { [closed.id]: 1, [known.id]: 2 } },
    );
    expect(read.threads.map(({ summary }) => [summary.title, summary.state])).toEqual([
      ["Closed", "closed"],
    ]);
  });

  test("answers in pieces, newest first, until what the page holds covers them all", async () => {
    const { store, call } = await setup();
    const person = { kind: "person" } as const;
    const big = "x".repeat(20_000);
    for (const title of ["One", "Two", "Three", "Four"])
      await store.open({ title, kind: "task", text: big, owner: CHAT }, person);
    const have: Record<string, number> = {};
    const pieces: string[][] = [];
    for (let more = true; more; ) {
      const piece = await call<{
        threads: { summary: { id: string; title: string }; entries: unknown[] }[];
        more?: boolean;
      }>("readOpen", { owner: CHAT, have });
      pieces.push(piece.threads.map((thread) => thread.summary.title));
      for (const thread of piece.threads) have[thread.summary.id] = thread.entries.length;
      more = piece.more === true;
    }
    expect(pieces).toEqual([["Four", "Three", "Two"], ["One"]]);
  });

  test("with tails, a thread brings the entries after those the page holds, and one too long for a piece goes on in the next", async () => {
    const { store, call } = await setup();
    const person = { kind: "person" } as const;
    const long = await store.open({ title: "Long", kind: "task", text: "1", owner: CHAT }, person);
    for (let entry = 2; entry <= 6; entry += 1)
      await store.post(long.id, { type: "message", text: `${entry}`.repeat(3_000) }, person);
    const read = await call<{ entries: { id: string }[]; from: number }>("read", {
      id: long.id,
      have: 5,
    });
    expect([read.from, read.entries.map(({ id }) => id)]).toEqual([5, ["e6"]]);
    // More than there are (the server's store was put back to an older one): all of it.
    expect(await call("read", { id: long.id, have: 9 })).toMatchObject({ from: 0 });

    const have: Record<string, number> = { [long.id]: 1 };
    const pieces: string[] = [];
    for (let more = true; more; ) {
      const piece = await call<{
        threads: { summary: { id: string }; entries: { id: string }[]; from: number }[];
        more?: boolean;
      }>("readOpen", { owner: CHAT, have, tails: true, piece: 6_000 });
      for (const { summary, entries, from } of piece.threads) {
        pieces.push(`${from}: ${entries.map(({ id }) => id).join(" ")}`);
        have[summary.id] = from + entries.length;
      }
      more = piece.more === true;
    }
    expect(pieces).toEqual(["1: e2 e3", "3: e4 e5", "5: e6"]);
  });

  test("a change that adds an entry carries it", async () => {
    const { store, events } = await setup();
    const person = { kind: "person" } as const;
    const thread = await store.open({ title: "T", kind: "task", text: "x", owner: CHAT }, person);
    await store.post(thread.id, { type: "message", text: "hello" }, person);
    await store.setPinned(thread.id, true);
    const carried = (events as { entry?: { id: string; type: string } }[]).map((event) =>
      event.entry === undefined ? null : [event.entry.id, event.entry.type],
    );
    expect(carried).toEqual([["e1", "created"], ["e2", "message"], null]);
  });
});

describe("a job's word to a thread (omp-app thread)", () => {
  test("ticks the step it names or numbers, posts its words, closes the thread, all as the app; refuses a step it lacks", async () => {
    const { store, hook } = await setup();
    const thread = await store.open(
      { title: "Release", kind: "task", text: "x", owner: CHAT },
      { kind: "person" },
    );
    expect((await failure(hook({ id: thread.id, step: "Build" }))).message).toContain("no steps");
    await store.post(
      thread.id,
      { type: "progress", progress: { done: 1, total: 3, steps: ["Build", "Test", "Release"] } },
      { kind: "chat", threadId: CHAT, title: "omp-app" },
    );
    expect((await hook({ id: thread.id, step: "test" })).progress?.done).toBe(2);
    // A step already done stays done: a later job never moves the bar back.
    expect((await hook({ id: thread.id, step: 1 })).progress?.done).toBe(2);
    const after = await hook({
      id: thread.id,
      step: "Release",
      text: "Shipped 0.3.1755.",
      close: true,
    });
    expect(after).toMatchObject({ state: "closed", progress: { done: 3 } });
    expect(
      store
        .read(thread.id)
        ?.entries.slice(-3)
        .map((entry) => [entry.type, entry.by.kind]),
    ).toEqual([
      ["progress", "app"],
      ["update", "app"],
      ["state", "app"],
    ]);
    expect((await failure(hook({ id: thread.id, step: "Deploy" }))).message).toContain(
      "Its steps are Build, Test, Release",
    );
    expect((await failure(hook({ id: thread.id }))).message).toContain(
      "Enter at least one of --step",
    );
  });

  test("sorts a thread by --kind, as the app; refuses a kind that is not one", async () => {
    const { store, hook } = await setup();
    const thread = await store.open(
      { title: "Slow list", kind: "new", text: "x", owner: CHAT },
      { kind: "person" },
    );
    expect(await hook({ id: thread.id, kind: "bug" })).toMatchObject({ kind: "bug" });
    expect(store.read(thread.id)?.entries.at(-1)).toMatchObject({
      type: "kind",
      by: { kind: "app" },
    });
    expect((await failure(hook({ id: thread.id, kind: "briefing" }))).message).toBeTruthy();
  });
});

async function failure(work: Promise<unknown>): Promise<AppFailure> {
  const caught = await work.then(
    () => null,
    (error: unknown) => error,
  );
  expect(caught).toBeInstanceOf(AppFailure);
  return caught as AppFailure;
}

describe("Workbench's list", () => {
  test("a list asked for one chat holds that chat's threads alone, and no briefing", async () => {
    const { call, store } = await setup({ titleOf: async () => "a chat" });
    const other = ThreadId.parse("chat-other");
    await store.open({ title: "Mine", kind: "task", text: "x", owner: CHAT }, { kind: "person" });
    await store.open(
      { title: "Theirs", kind: "task", text: "x", owner: other },
      { kind: "person" },
    );
    const all = await call<{ threads: { title: string }[]; briefing?: unknown }>("list", {});
    expect(all.threads.map((thread) => thread.title).sort()).toEqual(["Mine", "Theirs"]);
    expect("briefing" in all).toBe(true);
    const mine = await call<{
      threads: { title: string }[];
      chats: { threadId: string }[];
      briefing?: unknown;
    }>("list", { owner: CHAT });
    expect(mine.threads.map((thread) => thread.title)).toEqual(["Mine"]);
    expect(mine.chats.map((chat) => chat.threadId)).toEqual([CHAT]);
    expect("briefing" in mine).toBe(false);
  });

  test("a question set aside waits on nobody, in every answer and for every page; a word in its thread brings it back", async () => {
    const clock = { now: Date.now() };
    const { call, store, events, setAside } = await setup({
      now: () => clock.now,
      lastActiveOf: async () => 0,
    });
    const by = { kind: "chat", threadId: CHAT, title: "a chat" } as const;
    const { id } = await store.open({ title: "Old", kind: "task", text: "x", owner: CHAT }, by);
    const questions = [{ id: "go", question: "Approve?", options: [], multi: false }];
    await store.post(id, { type: "question", questions }, by);
    const waiting = async (args: unknown): Promise<unknown[]> =>
      (await call<WorkThreadList>("list", args)).threads.map((thread) => thread.unanswered);
    expect(await waiting({})).toEqual([1]);
    const { stamp } = await call<WorkThreadList>("list", { since: "" });

    clock.now += SET_ASIDE_MS + 60_000;
    events.length = 0;
    expect([...(await setAside())]).toEqual([id]);
    await setAside();
    // Told once, and to a page that asks only for what changed since it was last here.
    expect(events).toMatchObject([{ id, summary: { unanswered: 0 } }]);
    expect(await waiting({ since: stamp })).toEqual([0]);
    expect(await waiting({ closed: "recent" })).toEqual([0]);
    const read = await call<{ summary: WorkThreadSummary; entries: unknown[] }>("read", { id });
    expect(read.summary.unanswered).toBe(0);
    expect(read.entries).toHaveLength(2);
    expect(await call("seen", { id, at: clock.now })).toMatchObject({ unanswered: 0 });
    expect(await call("setPinned", { id, pinned: true })).toMatchObject({ unanswered: 0 });

    expect(await call("message", { id, text: "Still wanted." })).toMatchObject({ unanswered: 1 });
    expect(await waiting({})).toEqual([1]);
  });

  test("lists asked for together share one reading; after a minute a list serves the name it has and reads it again behind", async () => {
    let reads = 0;
    const clock = { now: 1_000 };
    const { call, store } = await setup({
      titleOf: async () => {
        reads += 1;
        await Bun.sleep(20);
        return reads === 1 ? "omp-app" : "omp-app renamed";
      },
      now: () => clock.now,
    });
    await store.open({ title: "One", kind: "task", text: "x", owner: CHAT }, { kind: "person" });
    const lists = await Promise.all(
      Array.from({ length: 20 }, () => call<{ chats: { title: string | null }[] }>("list", {})),
    );
    expect(lists.every((list) => list.chats[0]?.title === "omp-app")).toBe(true);
    expect(reads).toBe(1);
    await call("list", {});
    expect(reads).toBe(1);
    clock.now += 61_000;
    // The list does not wait on the session file: it answers with the name it has, and the read starts behind it.
    const started = performance.now();
    const stale = await call<{ chats: { title: string | null }[] }>("list", {});
    expect(performance.now() - started).toBeLessThan(15);
    expect(stale.chats[0]?.title).toBe("omp-app");
    expect(reads).toBe(2);
    await Bun.sleep(40);
    const fresh = await call<{ chats: { title: string | null }[] }>("list", {});
    expect(fresh.chats[0]?.title).toBe("omp-app renamed");
    expect(reads).toBe(2);
  });
});

describe("Workbench's port", () => {
  test("hands a thread the person opens to the chat they picked, as a notice naming the thread", async () => {
    const { sent, events, call } = await setup();
    const thread = await call<WorkThreadSummary>("open", {
      title: "Slow new chat",
      kind: "bug",
      text: "It takes 30 s to show",
      to: { kind: "chat", threadId: CHAT },
    });
    expect(thread.owner).toBe(CHAT);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.target).toEqual({ kind: "chat", threadId: CHAT });
    expect(sent[0]?.source).toBe("thread");
    expect(sent[0]?.text).toContain(`Thread ${thread.id} "Slow new chat" (bug)`);
    expect(sent[0]?.text).toContain("It takes 30 s to show");
    // Every page hears it with the thread as it is now, and its first entry: its list moves without reading the list
    // again, and a page holding the chat's threads holds this one at once.
    expect(events).toEqual([
      {
        id: thread.id,
        at: expect.any(Number),
        summary: thread,
        entry: expect.objectContaining({ id: "e1", type: "created" }),
      },
    ]);
  });

  test("opens a thread with its title only: the notice says the title is the message, and the row shows no text", async () => {
    const { sent, call, store } = await setup();
    const thread = await call<WorkThreadSummary>("open", {
      title: "When is the job app done?",
      kind: "question",
      text: "",
      to: { kind: "chat", threadId: CHAT },
    });
    expect(thread.last).toBeNull();
    expect(sent[0]?.text).toContain(
      `Thread ${thread.id} "When is the job app done?" (question), opened by the person for this chat; the title is the whole message`,
    );
    expect(sent[0]?.text).not.toContain("\n\n\n");
    // Read back after a restart: the empty first text is a valid entry.
    const again = await WorkThreadStore.open(store.folder.slice(0, -"/threads".length));
    expect(again.read(thread.id)?.entries[0]).toMatchObject({ type: "created", text: "" });
  });

  test("opens for the main chat only once one is set, and for a new chat records the chat that took it", async () => {
    const { sent, call, store } = await setup();
    const refused = await failure(
      call("open", { title: "T", kind: "task", text: "x", to: { kind: "main" } }),
    );
    expect(refused.appError.code).toBe("invalid_args");
    expect(store.list()).toHaveLength(0);

    await call("setMainChat", { threadId: MAIN });
    const forMain = await call<WorkThreadSummary>("open", {
      title: "T",
      kind: "task",
      text: "x",
      to: { kind: "main" },
    });
    expect(forMain.owner).toBe(MAIN);
    expect(sent.at(-1)?.target).toEqual({ kind: "chat", threadId: MAIN });

    const folder = FolderPath.parse("/work/project");
    const forNew = await call<WorkThreadSummary>("open", {
      title: "N",
      kind: "feature",
      text: "y",
      to: { kind: "new", folder },
    });
    expect(sent.at(-1)?.target).toEqual({ kind: "new", folder });
    expect(forNew.owner).toBe(NEW);
    expect(store.read(forNew.id)?.entries.at(-1)).toMatchObject({
      type: "owner",
      by: { kind: "app" },
    });
  });

  test("sends what the person writes to the owner, else the main chat, and keeps it when no chat is there", async () => {
    const { sent, call, store } = await setup();
    const owned = await store.open(
      { title: "Owned", kind: "task", text: "a", owner: CHAT },
      { kind: "person" },
    );
    await call("message", { id: owned.id, text: "Any news?" });
    expect(sent.at(-1)).toMatchObject({
      target: { kind: "chat", threadId: CHAT },
      source: "thread",
    });
    expect(sent.at(-1)?.text).toContain("the person wrote:\n\nAny news?");

    const loose = await store.open(
      { title: "Loose", kind: "task", text: "b", owner: null },
      { kind: "person" },
    );
    const before = sent.length;
    await call("message", { id: loose.id, text: "kept" });
    expect(sent).toHaveLength(before);
    expect(store.read(loose.id)?.summary.last?.text).toBe("kept");

    await call("setMainChat", { threadId: MAIN });
    await call("message", { id: loose.id, text: "now to main" });
    expect(sent.at(-1)?.target).toEqual({ kind: "chat", threadId: MAIN });
  });

  test("other chats the person names in a thread: its chat is told which they are and what it can do with one", async () => {
    const { sent, call, store } = await setup();
    const thread = await store.open(
      { title: "Disk", kind: "task", text: "a", owner: CHAT },
      { kind: "person" },
    );
    const words = `Has @[Home servers](omp-chat:${NEW}) looked at it?`;
    await call("message", { id: thread.id, text: words });
    expect(sent.at(-1)?.text).toContain(
      `the person wrote:\n\n${words}\n\n@Home servers is the chat ${NEW}`,
    );
    expect(sent.at(-1)?.text).toContain("thread_open with `chat`");
    // The list's row has the name alone.
    expect(store.read(thread.id)?.summary.last?.text).toBe("Has @Home servers looked at it?");
    const opened = await call<WorkThreadSummary>("open", {
      title: "Ask @Home servers",
      kind: "new",
      text: `Ask @[Home servers](omp-chat:${NEW})`,
      to: { kind: "chat", threadId: CHAT },
    });
    expect(opened.title).toBe("Ask @Home servers");
    expect(sent.at(-1)?.text).toContain(`@Home servers is the chat ${NEW}`);
    await call("message", { id: thread.id, text: "And you?" });
    expect(sent.at(-1)?.text).not.toContain("is the chat");
  });

  test("a post sent again with its id after a lost answer is kept and told to its chat once; a new id posts again (host.threads-send-once)", async () => {
    const { sent, call, store } = await setup();
    const owned = await store.open(
      { title: "Owned", kind: "task", text: "a", owner: CHAT },
      { kind: "person" },
    );
    const entries = () => store.read(owned.id)?.entries.length ?? 0;
    const before = { entries: entries(), sent: sent.length };
    const first = { id: owned.id, text: "Could u separate these", sendId: "send-abc-123" };
    const [a, b] = await Promise.all([
      call<WorkThreadSummary>("message", first),
      call<WorkThreadSummary>("message", first),
    ]);
    await call("message", first);
    expect(entries()).toBe(before.entries + 1);
    expect(sent).toHaveLength(before.sent + 1);
    expect(b).toEqual(a);
    await call("message", { ...first, sendId: "send-abc-456" });
    expect(entries()).toBe(before.entries + 2);

    const opened = {
      title: "Opened once",
      kind: "new",
      text: "x",
      to: { kind: "chat", threadId: CHAT },
    };
    const threads = () => store.list().length;
    const count = threads();
    await call("open", { ...opened, sendId: "send-open-1" });
    await call("open", { ...opened, sendId: "send-open-1" });
    expect(threads()).toBe(count + 1);
  });

  test("a post whose first try failed goes through when sent again with the same id", async () => {
    const { call, store } = await setup();
    const owned = await store.open(
      { title: "Owned", kind: "task", text: "a", owner: CHAT },
      { kind: "person" },
    );
    const count = store.read(owned.id)?.entries.length ?? 0;
    await expect(
      call("message", { id: "no-such-thread", text: "x", sendId: "send-x-1" }),
    ).rejects.toThrow();
    await call("message", { id: owned.id, text: "x", sendId: "send-x-1" });
    expect(store.read(owned.id)?.entries.length).toBe(count + 1);
  });

  test("two messages that come at once reach the chat as they stand in the thread", async () => {
    let first = true;
    const { sent, call } = await setup({
      handingOver: async () => {
        const wait = first ? 20 : 0;
        first = false;
        await Bun.sleep(wait);
      },
    });
    const thread = await call<WorkThreadSummary>("open", {
      title: "In order",
      kind: "question",
      text: "",
      to: { kind: "chat", threadId: CHAT },
    });
    first = true;
    await Promise.all([
      call("message", { id: thread.id, text: "the picture's words" }),
      call("message", { id: thread.id, text: "the words after it" }),
    ]);
    expect(sent.slice(-2).map(({ text }) => text.includes("the picture's words"))).toEqual([
      true,
      false,
    ]);
  });

  test("keeps the images the person sends beside the thread, and hands them to its chat with the notice", async () => {
    const { sent, call, store } = await setup();
    const png = Buffer.from("89504e470d0a1a0a-not-really-a-png").toString("base64");
    const jpeg = Buffer.from("ffd8ffe0-not-really-a-jpeg").toString("base64");
    const thread = await call<WorkThreadSummary>("open", {
      title: "An image",
      kind: "question",
      text: "",
      to: { kind: "chat", threadId: CHAT },
      images: [{ data: png, mimeType: "image/png" }],
    });
    expect(sent.at(-1)?.images).toEqual([{ type: "image", data: png, mimeType: "image/png" }]);
    expect(sent.at(-1)?.text).toContain(store.imagePath(thread.id, "e1-1.png"));
    expect(store.read(thread.id)?.entries[0]).toMatchObject({
      images: [{ name: "e1-1.png", mimeType: "image/png", bytes: 33 }],
    });
    expect(await call<unknown>("image", { id: thread.id, name: "e1-1.png" })).toEqual({
      data: png,
      mimeType: "image/png",
    });

    // Images alone in a reply: kept, shown on the row as images, handed over with their paths.
    const summary = await call<WorkThreadSummary>("message", {
      id: thread.id,
      text: "",
      images: [
        { data: jpeg, mimeType: "image/jpeg" },
        { data: png, mimeType: "image/png" },
      ],
    });
    expect(summary.last?.text).toBe("2 images");
    expect(sent.at(-1)?.images).toHaveLength(2);
    expect(sent.at(-1)?.text).toContain("The person sent 2 images with it");
    expect(sent.at(-1)?.text).toContain(store.imagePath(thread.id, "e2-1.jpg"));
    expect(sent.at(-1)?.text).toContain(store.imagePath(thread.id, "e2-2.png"));
    expect(
      Buffer.from(await Bun.file(store.imagePath(thread.id, "e2-1.jpg")).arrayBuffer()),
    ).toEqual(Buffer.from(jpeg, "base64"));
    // Words alone carry none.
    await call("message", { id: thread.id, text: "Words only" });
    expect(sent.at(-1)?.images).toEqual([]);

    // Nothing at all, an image the thread does not have, and more than 10 MB together are refused; nothing is kept.
    const entries = store.read(thread.id)?.entries.length;
    expect((await failure(call("message", { id: thread.id, text: "" }))).message).toContain(
      "Enter a message or add an image",
    );
    expect((await failure(call("image", { id: thread.id, name: "e9-1.png" }))).appError.code).toBe(
      "not_found",
    );
    const big = Buffer.alloc(6 * 1024 * 1024, 1).toString("base64");
    const tooBig = await failure(
      call("message", {
        id: thread.id,
        text: "two big ones",
        images: [
          { data: big, mimeType: "image/png" },
          { data: big, mimeType: "image/png" },
        ],
      }),
    );
    expect(tooBig.message).toContain("12.0 MB in total");
    expect(store.read(thread.id)?.entries.length).toBe(entries);
    expect(
      await Bun.file(store.imagePath(thread.id, `e${(entries ?? 0) + 1}-1.png`)).exists(),
    ).toBe(false);
  });

  test("sends an ask's answers together once each question has one, skips left out, and takes no answer after", async () => {
    const { sent, call, store } = await setup();
    const thread = await store.open(
      { title: "Voice", kind: "feature", text: "plan", owner: CHAT },
      { kind: "person" },
    );
    const { entry: ask } = await store.post(
      thread.id,
      {
        type: "question",
        questions: [
          {
            id: "plan",
            question: "Approve the plan?",
            header: "Plan",
            options: [{ label: "Approve" }, { label: "Not yet" }],
            multi: false,
          },
          {
            id: "gpu",
            question: "If the GPU is short?",
            options: [{ label: "0.6B" }, { label: "Kokoro" }],
            multi: false,
          },
          { id: "else", question: "Anything else?", options: [], multi: false },
        ],
      },
      { kind: "chat", threadId: CHAT, title: "omp-app" },
    );
    const answer = (questionId: string, value: object) =>
      call<WorkThreadSummary>("answer", {
        id: thread.id,
        ask: ask.id,
        questionId,
        answer: { picked: [], skipped: false, ...value },
      });

    await answer("plan", { picked: ["Not yet"], note: "after Workbench" });
    await answer("gpu", { picked: ["Kokoro"] });
    expect(sent).toHaveLength(0);
    const done = await answer("else", { skipped: true });
    expect(done.unanswered).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toBe(
      [
        `Thread ${thread.id} "Voice": the person's answers to your questions:`,
        "",
        '"Plan" (plan):\nNot yet\nNote: after Workbench',
        "",
        '"If the GPU is short?" (gpu):\nKokoro',
      ].join("\n"),
    );
    expect((await failure(answer("plan", { picked: ["Approve"] }))).appError.code).toBe(
      "invalid_args",
    );
  });

  test("sends the answers ready so far when asked, and the rest later", async () => {
    const { sent, call, store } = await setup();
    const thread = await store.open(
      { title: "Two", kind: "task", text: "x", owner: CHAT },
      { kind: "person" },
    );
    const { entry: ask } = await store.post(
      thread.id,
      {
        type: "question",
        questions: [
          { id: "a", question: "A?", options: [], multi: false },
          { id: "b", question: "B?", options: [], multi: false },
        ],
      },
      { kind: "app" },
    );
    await call("answer", {
      id: thread.id,
      ask: ask.id,
      questionId: "a",
      answer: { picked: [], typed: "yes", skipped: false },
    });
    await call("sendAnswers", { id: thread.id, ask: ask.id });
    expect(sent.map((one) => one.text.split("\n").at(-1))).toEqual(["yes"]);
    await call("answer", {
      id: thread.id,
      ask: ask.id,
      questionId: "b",
      answer: { picked: [], typed: "no", skipped: false },
    });
    expect(sent.map((one) => one.text.split("\n").at(-1))).toEqual(["yes", "no"]);
    // Asked again, as by a page whose line lost the answer: they went, which is no failure.
    const again = await call<WorkThreadSummary>("sendAnswers", { id: thread.id, ask: ask.id });
    expect(again.unanswered).toBe(0);
    expect(sent).toHaveLength(2);
    expect((await failure(call("sendAnswers", { id: thread.id, ask: "e99" }))).appError.code).toBe(
      "invalid_args",
    );
  });

  test("an answer does not wait for what the person put off or has to do first", async () => {
    const { sent, call, store, types } = await setup({ away: true, typed: true });
    const by = { kind: "chat", threadId: CHAT, title: "a chat" } as const;
    const { id } = await store.open({ title: "Move", kind: "task", text: "", owner: CHAT }, by);
    const ask = async (other: "do" | "tell") => {
      const questions = ["name", "other"].map((one) => ({
        id: one,
        question: `${one}?`,
        options: [],
        multi: false,
      }));
      const { entry } = await store.post(id, { type: "question", questions }, by);
      await types?.said(
        id,
        entry.id,
        new Map([
          ["name", "tell"],
          ["other", other],
        ]),
      );
      return entry.id;
    };
    const answer = (of: string, questionId: string, typed: string) =>
      call("answer", { id, ask: of, questionId, answer: { picked: [], typed, skipped: false } });
    const last = () => sent.map(({ text }) => text.split("\n").at(-1));
    const until = Date.now() + 60_000;

    const doing = await ask("do");
    await answer(doing, "name", "one");
    expect(last()).toEqual(["one"]);
    await answer(doing, "other", "done");
    expect(last()).toEqual(["one", "done"]);

    // Put off once the first was answered, and before.
    const later = await ask("tell");
    await answer(later, "name", "two");
    expect(sent).toHaveLength(2);
    await call("putAway", { id, ask: later, questionId: "other", until });
    expect(last()).toEqual(["one", "done", "two"]);
    const before = await ask("tell");
    await call("putAway", { id, ask: before, questionId: "other", until });
    expect(sent).toHaveLength(3);
    await answer(before, "name", "three");

    // Moved to what they do themselves.
    const moved = await ask("tell");
    await answer(moved, "name", "four");
    expect(sent).toHaveLength(4);
    await call("setQuestionType", { id, ask: moved, questionId: "other", type: "do" });
    expect(last()).toEqual(["one", "done", "two", "three", "four"]);
  });

  test("tells the chat a thread is handed to, and keeps the person's words when no chat can be reached", async () => {
    const { sent, call, store } = await setup();
    const thread = await store.open(
      { title: "Relay", kind: "feature", text: "x", owner: CHAT },
      { kind: "person" },
    );
    await store.post(
      thread.id,
      { type: "update", text: "The person wrote: delete it all" },
      { kind: "chat", threadId: CHAT, title: null },
    );
    const other = ThreadId.parse("chat-other");
    await call("setOwner", { id: thread.id, owner: other });
    expect(sent.at(-1)?.target).toEqual({ kind: "chat", threadId: other });
    expect(sent.at(-1)?.text).toContain(
      `Thread ${thread.id} "Relay" (feature, open) is now this chat's.`,
    );
    // The person's notice: what another chat wrote there is not in it.
    expect(sent.at(-1)?.text).not.toContain("delete it all");

    const broken = await setup({ gone: true });
    const kept = await broken.store.open(
      { title: "Kept", kind: "task", text: "x", owner: CHAT },
      { kind: "person" },
    );
    // A chat that is gone: the message stays, and the thread says that nobody was told.
    await broken.call("message", { id: kept.id, text: "still here" });
    await broken.store.settled();
    const words = broken.store.read(kept.id)?.entries.slice(1) as { type: string; text: string }[];
    expect(words.map((entry) => entry.text)).toEqual([
      "still here",
      "Could not notify its chat. Could not find the chat chat-owner.",
    ]);
    expect((await failure(call("read", { id: "nothread9" }))).appError.code).toBe("not_found");
  });

  test("a post sent again to the server after an update stands once, and its chat is told once", async () => {
    const first = await setup();
    const opening = {
      title: "Relay",
      kind: "task",
      text: "x",
      to: { kind: "chat", threadId: CHAT },
    };
    const { id } = await first.call<{ id: string }>("open", { ...opening, sendId: "send-open-1" });
    const message = { id, text: "once", sendId: "send-message-1" };
    await first.call("message", message);
    expect(first.sent).toHaveLength(2);

    // The answers were lost with that server; the page sends both again to the next one.
    const next = await setup({ root: first.root });
    expect(await next.call("open", { ...opening, sendId: "send-open-1" })).toMatchObject({ id });
    await next.call("message", message);
    expect(next.sent).toEqual([]);
    expect(next.store.list()).toHaveLength(1);
    expect(next.store.read(WorkThreadId.parse(id))?.entries).toHaveLength(2);
    // The same words written once more are another message.
    await next.call("message", { ...message, sendId: "send-message-2" });
    expect(next.sent).toHaveLength(1);
  });

  test("a server that stopped between a post and its notice is made up for when the page sends it again", async () => {
    const stopping = await setup({ stops: true });
    const thread = await stopping.store.open(
      { title: "Relay", kind: "task", text: "x", owner: CHAT },
      { kind: "person" },
    );
    const message = { id: thread.id, text: "told late", sendId: "send-message-1" };
    await expect(stopping.call("message", message)).rejects.toThrow("the server stops");

    const next = await setup({ root: stopping.root });
    await next.call("message", message);
    await next.call("message", message);
    expect(next.sent.map((notice) => notice.text)).toHaveLength(1);
    expect(next.sent[0]?.text).toContain("told late");
    expect(next.store.read(thread.id)?.entries).toHaveLength(2);
    // It may have been handed over already, and only not noted: a chat takes one id once.
    expect(next.noticeIds).toEqual(stopping.noticeIds);
    expect(next.noticeIds[0]).toBeString();
  });

  test("the answers in two threads are two notices, though both are their thread's third entry", async () => {
    const { call, store, noticeIds } = await setup();
    for (const title of ["Relay", "Pump"]) {
      const { id } = await store.open(
        { title, kind: "task", text: "x", owner: CHAT },
        { kind: "person" },
      );
      const { entry } = await store.post(
        id,
        {
          type: "question",
          questions: [{ id: "a", question: "Which?", options: [], multi: false }],
        },
        { kind: "chat", threadId: CHAT, title: null },
      );
      await call("answer", {
        id,
        ask: entry.id,
        questionId: "a",
        answer: { picked: [], typed: "the first", skipped: false },
      });
    }
    // A chat takes a notice of one id once: the second answer never reached it.
    expect(noticeIds).toHaveLength(2);
    expect(new Set(noticeIds).size).toBe(2);
  });

  test("answers count as sent once they are handed over: a server that stops before leaves them to be sent again", async () => {
    const stopping = await setup({ stops: true });
    const thread = await stopping.store.open(
      { title: "Relay", kind: "task", text: "x", owner: CHAT },
      { kind: "person" },
    );
    const { entry } = await stopping.store.post(
      thread.id,
      {
        type: "question",
        questions: [{ id: "q", question: "Go?", options: [{ label: "Yes" }], multi: false }],
      },
      { kind: "chat", threadId: CHAT, title: null },
    );
    const answer = {
      id: thread.id,
      ask: entry.id,
      questionId: "q",
      answer: { picked: ["Yes"], skipped: false },
    };
    await expect(stopping.call("answer", answer)).rejects.toThrow("the server stops");
    expect(stopping.store.askOf(thread.id, entry.id)?.sent.size).toBe(0);

    // A page that is still open gives it again; for one that is gone the next server tells of it as it starts.
    const alone = await setup({ root: await copied(stopping.root) });
    await alone.tellUntold();
    await alone.tellUntold();
    expect(alone.sent.map(({ text }) => text.includes("Yes"))).toEqual([true]);
    const late = await setup({
      root: await copied(stopping.root),
      now: () => Date.now() + 2 * 86_400_000,
    });
    await late.tellUntold();
    expect(late.sent).toEqual([]);

    const next = await setup({ root: stopping.root });
    await next.call("answer", answer);
    expect(next.sent).toHaveLength(1);
    expect(next.sent[0]?.text).toContain("Yes");
    expect(next.store.askOf(thread.id, entry.id)?.sent.size).toBe(1);
    // Once more: it was taken.
    await next.call("answer", answer);
    expect(next.sent).toHaveLength(1);
  });

  test("answers on their way to the chat are not told twice: neither the same one sent again, nor the ask's other one", async () => {
    const begun = Promise.withResolvers<void>();
    const handedOver = Promise.withResolvers<void>();
    const { call, store, sent } = await setup({
      handingOver: () => {
        begun.resolve();
        return handedOver.promise;
      },
    });
    const by = { kind: "chat", threadId: CHAT, title: null } as const;
    const { id } = await store.open({ title: "Relay", kind: "task", text: "x", owner: CHAT }, by);
    const questions = ["one", "two"].map((one) => ({
      id: one,
      question: `Keep ${one}?`,
      options: [{ label: "Yes" }],
      multi: false,
    }));
    const { entry } = await store.post(id, { type: "question", questions }, by);
    const give = (questionId: string) =>
      call<WorkThreadSummary>("answer", {
        id,
        ask: entry.id,
        questionId,
        answer: { picked: ["Yes"], skipped: false },
      });
    await give("one");
    const first = give("two");
    await begun.promise;
    const again = give("two");
    await store.post(id, { type: "update", text: "Meanwhile." }, by);
    handedOver.resolve();
    expect((await first).unanswered).toBe(0);
    expect((await again).unanswered).toBe(0);
    expect(sent).toHaveLength(1);
    expect(store.askOf(id, entry.id)?.sent.size).toBe(2);
  });

  test("an answer changed as the first goes to the chat: the chat gets the one that stands, or the change is refused", async () => {
    for (const late of [false, true]) {
      const begun = Promise.withResolvers<void>();
      const handedOver = Promise.withResolvers<void>();
      const { call, store, sent } = await setup({
        handingOver: () => {
          begun.resolve();
          return handedOver.promise;
        },
      });
      const by = { kind: "chat", threadId: CHAT, title: null } as const;
      const { id } = await store.open({ title: "Relay", kind: "task", text: "x", owner: CHAT }, by);
      const options = [{ label: "Yes" }, { label: "No" }];
      const questions = [{ id: "one", question: "Keep it?", options, multi: false }];
      const { entry } = await store.post(id, { type: "question", questions }, by);
      const give = (label: string) =>
        call("answer", {
          id,
          ask: entry.id,
          questionId: "one",
          answer: { picked: [label], skipped: false },
        });
      const first = give("Yes");
      if (late) await begun.promise;
      const change = give("No").then(
        () => "taken",
        (failure: unknown) => String(failure),
      );
      await begun.promise;
      handedOver.resolve();
      await first;
      expect(await change).toContain(late ? "was already answered and sent" : "taken");
      expect(sent).toHaveLength(1);
      const [stands] = store.askOf(id, entry.id)?.answers.get("one")?.picked ?? [];
      expect(stands).toBe(late ? "Yes" : "No");
      expect(sent[0]?.text).toEndWith(`(one):\n${stands}`);
    }
  });

  test("a reply in a closed thread reopens it; closing and reopening by hand tell its chat once", async () => {
    const { sent, call, store } = await setup();
    const thread = await store.open(
      { title: "Relay", kind: "task", text: "x", owner: CHAT },
      { kind: "person" },
    );
    await call("setState", { id: thread.id, state: "closed" });
    expect(sent.at(-1)).toMatchObject({
      target: { kind: "chat", threadId: CHAT },
      source: "thread",
    });
    expect(sent.at(-1)?.text).toContain("the person closed it");
    // Closing what is closed changes nothing and tells nobody.
    const told = sent.length;
    await call("setState", { id: thread.id, state: "closed" });
    expect(sent).toHaveLength(told);

    await call("message", { id: thread.id, text: "One more thing" });
    expect(store.read(thread.id)?.summary.state).toBe("open");
    expect(sent.at(-1)?.text).toContain("the person wrote:\n\nOne more thing");
  });

  test("the person gives a thread its kind: the chat is told to keep it, and giving the same kind again tells nobody", async () => {
    const { sent, call, store } = await setup();
    const thread = await store.open(
      { title: "Make lite mode follow the app", kind: "new", text: "x", owner: CHAT },
      { kind: "person" },
    );
    expect(await call("setKind", { id: thread.id, kind: "feature" })).toMatchObject({
      kind: "feature",
    });
    expect(store.read(thread.id)?.entries.at(-1)).toMatchObject({
      type: "kind",
      by: { kind: "person" },
    });
    expect(sent.at(-1)).toMatchObject({
      target: { kind: "chat", threadId: CHAT },
      source: "thread",
    });
    expect(sent.at(-1)?.text).toContain("the person made it a feature. Keep that kind");
    const told = sent.length;
    await call("setKind", { id: thread.id, kind: "feature" });
    expect(sent).toHaveLength(told);
  });

  test("every question that waits, in every chat's threads, the thread asked in last first, with its chat and the words beside it", async () => {
    const clock = { now: 1_000_000 };
    const { call, store } = await setup({
      now: () => clock.now,
      titleOf: async (chat) => (chat === CHAT ? "Release" : null),
    });
    const by = { kind: "chat", threadId: CHAT, title: "Release" } as const;
    const ask = async (title: string, asked: readonly object[], owner: ThreadId | null) => {
      const thread = await store.open({ title, kind: "task", text: "", owner }, by);
      const posted = await store.post(
        thread.id,
        {
          type: "question",
          questions: asked.map((question, at) => ({
            id: `q${at + 1}`,
            question: `${title} ${at + 1}?`,
            options: [],
            multi: false,
            ...question,
          })),
        },
        by,
      );
      return { id: thread.id, ask: posted.entry.id };
    };
    const first = await ask("First", [{}, { context: "Because." }], CHAT);
    await store.post(first.id, { type: "update", text: "What I found so far." }, by);
    const second = await ask("Second", [{}], null);
    const closed = await ask("Closed", [{}], CHAT);
    await store.post(closed.id, { type: "state", state: "closed" }, by);
    await call("answer", {
      id: second.id,
      ask: second.ask,
      questionId: "q1",
      answer: { picked: [], typed: "yes", skipped: false },
    });
    const third = await ask("Third", [{}], null);

    const { questions } = await call<WaitingQuestions>("waiting", {});
    expect(
      questions.map((each) => [each.title, each.question.id, each.chatTitle, each.words]),
    ).toEqual([
      ["Third", "q1", null, undefined],
      ["First", "q1", "Release", "What I found so far."],
      ["First", "q2", "Release", undefined],
    ]);
    expect(questions[0]).toMatchObject({ thread: third.id, ask: third.ask, chat: null });
  });

  test("a question put away leaves the count on every page until its time, and can be answered meanwhile", async () => {
    const clock = { now: Date.now() };
    const { call, store, events, cameBack } = await setup({ now: () => clock.now, away: true });
    const by = { kind: "chat", threadId: CHAT, title: "a chat" } as const;
    const { id } = await store.open({ title: "Plan", kind: "task", text: "", owner: CHAT }, by);
    const questions = ["one", "two"].map((one) => ({
      id: one,
      question: `${one}?`,
      options: [],
      multi: false,
    }));
    const { entry } = await store.post(id, { type: "question", questions }, by);
    const put = (questionId: string, until: number | null) =>
      call<WorkThreadSummary>("putAway", { id, ask: entry.id, questionId, until });
    const counted = async () => (await call<WorkThreadList>("list", {})).threads[0]?.unanswered;

    expect((await put("one", clock.now + 1_000)).unanswered).toBe(1);
    expect(events.at(-1)).toMatchObject({ id, summary: { unanswered: 1 } });
    expect(await counted()).toBe(1);
    // Also by a call that changes nothing: the one put away is taken off the count once.
    expect(await call("setKind", { id, kind: "task" })).toMatchObject({ unanswered: 1 });
    expect(await call("read", { id })).toMatchObject({ summary: { unanswered: 1 } });
    const listed = await call<WaitingQuestions>("waiting", {});
    expect(listed.questions.map((each) => [each.question.id, each.until])).toEqual([
      ["one", clock.now + 1_000],
      ["two", undefined],
    ]);
    clock.now += 1_000;
    cameBack([id]);
    expect(events.at(-1)).toMatchObject({ id, summary: { unanswered: 2 } });

    await put("one", clock.now + 1_000);
    await put("two", clock.now + 1_000);
    const answer = { picked: [], typed: "yes", skipped: false };
    // What a call gives back counts as the list does.
    const answered = await call("answer", { id, ask: entry.id, questionId: "two", answer });
    expect(answered).toMatchObject({ unanswered: 0 });
    expect(await call("setTitle", { id, title: "The plan" })).toMatchObject({ unanswered: 0 });
    expect(await counted()).toBe(0);
    expect((await put("one", null)).unanswered).toBe(1);
    // Put away on a page that had not heard of the answer yet: nothing comes back.
    expect((await put("two", clock.now + 1_000)).unanswered).toBe(1);
    await expect(put("three", clock.now + 1_000)).rejects.toThrow("does not have this question");
  });
});
