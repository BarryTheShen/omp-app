/** A feature one chat asks another for is built only after the person's yes: how its plan stands, and what waits for it. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  FolderPath,
  splitAppNotice,
  ThreadId,
  type WorkThreadAnswer,
  WorkThreadId,
  type WorkThreadQuote,
} from "@omp-app/contracts";
import type { Quotes } from "../authority/quotes";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { createWorkThreadsRuntime } from "../ports/A0/work-threads";
import { answerThreadCall } from "./agent";
import { ThreadEtas } from "./etas";
import { closeIdleQuestions, QUESTION_IDLE_MS } from "./idle";
import { ThreadPlans } from "./plans";
import { SharedThreads } from "./shared";
import { WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const chat = (id: string, title: string) => ({
  threadId: ThreadId.parse(id),
  folder: FolderPath.parse("/work"),
  title,
});
const APP = chat("chat-app", "The app");
const JOBS = chat("chat-jobs", "Applications");
const HOME = chat("chat-home", "Machines");
const ALL = [APP, JOBS, HOME];
const START = Date.UTC(2027, 0, 2, 9, 0);

let root: string;
/** The notices the chats took, by their ids: they take one once, whichever server hands it over. */
const taken = new Set<string>();
const ending: (() => void)[] = [];
beforeEach(async () => {
  await Bun.write(join(DATA, ".keep"), "");
  taken.clear();
  root = await mkdtemp(join(DATA, "threads-plans-"));
});
afterEach(async () => {
  for (const end of ending.splice(0)) end();
  await removeTree(root);
});

/** The server on `root`: the chats' tools, the person's side, and what each chat was told. `vouched`: over a device; `ends`: this
 * server ends as a chat takes a notice, before it can note that. */
async function start({ at = START, vouched = true, ends = false } = {}) {
  let now = at;
  const store = await WorkThreadStore.open(root, { now: () => now });
  const shared = await SharedThreads.open(store);
  const problems: string[] = [];
  const plans = await ThreadPlans.open(
    store,
    () => now,
    (problem) => problems.push(problem),
  );
  const etas = await ThreadEtas.open(store, () => now);
  const told: Record<string, string[]> = {};
  const tell = async (threadId: ThreadId, text: string, id?: string): Promise<void> => {
    if (id !== undefined && taken.has(id)) return;
    if (id !== undefined) taken.add(id);
    told[threadId] = [...(told[threadId] ?? []), splitAppNotice(text)?.text ?? text];
    if (ends) await new Promise(() => undefined);
  };
  const asleep = new Set<ThreadId>();
  const said: { words: string; at: number }[] = [];
  const quotes = {
    find: async (places: readonly { words?: string }[], by: ThreadId) => ({
      quotes: places.map(({ words = "" }): WorkThreadQuote => {
        const found = said.find((each) => each.words.includes(words));
        if (found === undefined) throw new Error("no word of the person's");
        return { chat: by, title: null, ...found };
      }),
      places: [],
    }),
    keep: async () => undefined,
    of: async () => ({}),
  } as unknown as Pick<Quotes, "find" | "keep" | "of">;
  const titleOf = async (id: ThreadId) =>
    ALL.find(({ threadId }) => threadId === id)?.title ?? null;
  const runtime = createWorkThreadsRuntime({
    store,
    shared,
    plans,
    quotes,
    titleOf,
    tell: (threadId, text, { id }) => tell(threadId, text, id),
    start: async () => null,
    publish: () => undefined,
    sleeps: (threadId) => asleep.has(threadId),
    said: { posted: () => undefined, holds: async () => vouched },
  });
  ending.push(
    runtime.stop,
    () => shared.close(),
    () => plans.close(),
    () => etas.close(),
  );
  const agent = async (
    from: typeof APP,
    tool: string,
    params: unknown,
    call?: string,
  ): Promise<string> => {
    now += 60_000;
    const { content } = await answerThreadCall(
      store,
      from,
      { tool, agent: "main", params },
      {
        relay: {
          tell,
          news: async (threadId, text, id) => tell(threadId, text, id).then(() => false),
          titleOf,
          known: async () => true,
        },
        ...(call === undefined ? {} : { call }),
        shared,
        etas,
        plans,
        quotes,
        takesRequests: () => APP.threadId,
      },
    );
    return content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
  };
  const handlers = runtime.registration.handlers as Record<string, (args: unknown) => unknown>;
  const person = async (method: string, args: unknown): Promise<unknown> => {
    now += 60_000;
    return handlers[method]?.(args);
  };
  /** A thread one chat opened for another; its id. */
  const asked = async (kind = "feature", more: object = { request: true }) => {
    await agent(JOBS, "thread_open", { title: "Wake up", kind, text: "Each day.", ...more });
    return WorkThreadId.parse(store.list()[0]?.id);
  };
  const plan = (id: WorkThreadId, options?: unknown) =>
    agent(APP, "thread_ask", { id, questions: [{ ...PLAN, ...(options ? { options } : {}) }] });
  /** The person answers the newest plan. */
  const answer = (id: WorkThreadId, given: Partial<WorkThreadAnswer>) => {
    const ask = store.read(id)?.entries.findLast(({ type }) => type === "question")?.id;
    return person("answer", {
      id,
      ask,
      questionId: "plan",
      answer: { picked: [], skipped: false, ...given },
    });
  };
  const heard = (one: typeof APP): string => (told[one.threadId]?.splice(0) ?? []).join("\n---\n");
  const { hook, tellUntold, closedByItself } = runtime;
  const time = () => now;
  return {
    store,
    plans,
    problems,
    agent,
    person,
    asked,
    plan,
    answer,
    heard,
    hook,
    tellUntold,
    closedByItself,
    asleep,
    etas,
    said,
    time,
  };
}
type Server = Awaited<ReturnType<typeof start>>;

const PLAN = { id: "plan", type: "decide", question: "Shall I build it?", plan: true };
const TAKEN = [
  ["thread_update", { text: "One done.", progress: { done: 1, total: 2 } }, "Posted"],
  ["thread_link", { kind: "commit", sha: "6d3db1dc2" }, "Linked"],
  ["thread_link", { kind: "release", version: "1.2" }, "Linked"],
  [
    "thread_split",
    { pieces: ["One", "Two"].map((title) => ({ title, kind: "task", text: "x" })) },
    "Split",
  ],
] as const;

/** Steps, commits, releases and the close, of each chat and of a job: all refused, with nothing posted. */
async function holds({ store, agent, hook }: Server, id: WorkThreadId, why: string) {
  const before = store.read(id)?.entries.length;
  for (const [tool, params] of TAKEN)
    for (const from of [APP, JOBS])
      expect(await agent(from, tool, { id, ...params })).toContain(why);
  const part = { title: "Part", kind: "task", text: "x", parent: id };
  expect(await agent(APP, "thread_open", part)).toContain(why);
  expect(await agent(APP, "thread_state", { id, state: "closed" })).toContain(why);
  for (const word of [{ step: 1 }, { close: true }])
    expect(await hook({ id, ...word }).catch((error: Error) => error.message)).toContain(why);
  expect(store.read(id)?.entries).toHaveLength(before ?? 0);
}
/** All of it goes through. */
async function takes({ store, agent, hook }: Server, id: WorkThreadId) {
  for (const [tool, params, said] of TAKEN)
    expect(await agent(APP, tool, { id, ...params })).toContain(said);
  const part = { title: "Part", kind: "task", text: "x", parent: id };
  expect(await agent(APP, "thread_open", part)).toContain("Opened");
  expect((await hook({ id, step: 2 })).progress?.done).toBe(2);
  expect(await agent(APP, "thread_state", { id, state: "closed" })).toContain("is closed now");
  expect(store.read(id)?.summary.state).toBe("closed");
}

describe("a feature one chat asked another for", () => {
  test("takes no steps, commits or close before there is a plan; words, questions, a time and pages it takes", async () => {
    const server = await start();
    const { plans, agent, asked, heard } = server;
    const id = await asked();
    expect(heard(APP)).toContain("a question to them (thread_ask with plan: true)");
    expect(plans.all()).toEqual({});
    await holds(server, id, "its plan comes first");
    expect(await agent(APP, "thread_read", { id })).toContain("its plan comes first");

    expect(await agent(APP, "thread_update", { id, text: "I look into it." })).toContain("Posted");
    expect(await agent(APP, "thread_link", { id, kind: "url", url: "https://a.b" })).toContain(
      "Linked",
    );
    const { plan: _none, ...ordinary } = PLAN;
    expect(await agent(APP, "thread_ask", { id, questions: [ordinary] })).toContain("Asked");
    await server.answer(id, { typed: "Yes" });
    expect(plans.all()).toEqual({});
    await holds(server, id, "its plan comes first");
  });

  test("the plan waits, and the person's yes lets it be built", async () => {
    const server = await start();
    const { plans, asked, plan, answer, heard, time } = server;
    const id = await asked();
    heard(APP);
    expect(await plan(id)).toContain("build nothing of it before their yes");
    expect(heard(JOBS)).toContain("asks the user for their yes to its plan");
    expect(plans.all()).toEqual({ [id]: { stands: "waits", at: time() } });
    await holds(server, id, "wait for their answer");

    await answer(id, { picked: ["Build it"] });
    expect(plans.all()).toEqual({ [id]: { stands: "yes", at: time() } });
    expect(heard(APP)).toContain("The user said yes: build it.");
    const news = heard(JOBS);
    expect(news).toContain("Build it");
    expect(news).not.toContain("The user said yes");
    await takes(server, id);
  });

  test("changes ask for another plan, whose answer counts then", async () => {
    const server = await start();
    const { plans, asked, plan, answer, heard } = server;
    const id = await asked();
    await plan(id);
    await answer(id, { picked: ["Change it"], note: "Smaller." });
    expect(heard(APP)).toContain("The user wants changes first: post the changed plan");
    expect(plans.all()[id]?.stands).toBe("changes");
    await holds(server, id, "they asked for changes");
    await plan(id);
    expect(plans.all()[id]?.stands).toBe("waits");
    await holds(server, id, "wait for their answer");
    await answer(id, { picked: ["Build it"] });
    await takes(server, id);
  });

  test.each(["its chat", "a job"])(
    "a no takes no work, and %s closes it with why",
    async (closes) => {
      const { agent, asked, plan, answer, plans, heard, hook } = await start();
      const id = await asked();
      await plan(id);
      await answer(id, { picked: ["Don't build it"] });
      expect(plans.all()[id]?.stands).toBe("no");
      expect(heard(APP)).toContain("do not build it, and close the thread with why");
      for (const [tool, params] of TAKEN)
        expect(await agent(APP, tool, { id, ...params })).toContain("The user said no to the plan");
      heard(JOBS);
      if (closes === "its chat") {
        await agent(APP, "thread_update", { id, text: "Too dear." });
        await agent(APP, "thread_state", { id, state: "closed" });
      } else await hook({ id, text: "Too dear.", close: true });
      const end = heard(JOBS);
      expect(end).toContain("  Too dear.");
      expect(end).toContain("You had asked for:\n\n  Each day.");
    },
  );

  test("an answer in the person's own words is theirs to be read: it holds nothing back", async () => {
    const server = await start();
    const id = await server.asked();
    await server.plan(id);
    await server.answer(id, { typed: "Go on, but in blue." });
    expect(server.plans.all()[id]?.stands).toBe("answered");
    expect(server.heard(APP)).toContain("if they ask for something else than the plan, post it");
    await takes(server, id);
  });

  test("a plan taken back or skipped is none: the one before it counts", async () => {
    const server = await start();
    const { plans, agent, asked, plan, answer } = server;
    const id = await asked();
    await plan(id);
    await agent(APP, "thread_resolve", { id, text: "Something came up.", withdraw: true });
    expect(plans.all()).toEqual({});
    await holds(server, id, "its plan comes first");
    await plan(id);
    await answer(id, { skipped: true });
    expect(plans.all()).toEqual({});
    await plan(id);
    await answer(id, { picked: ["Build it"] });
    await plan(id);
    await holds(server, id, "wait for their answer");
    await agent(APP, "thread_resolve", { id, text: "Not needed.", withdraw: true });
    expect(plans.all()[id]?.stands).toBe("yes");
    await takes(server, id);
  });

  test("a yes the server took as it ended reaches the chat that builds at the next start, once", async () => {
    const first = await start();
    const id = await first.asked();
    await first.plan(id);
    const ask = first.store.read(id)?.entries.at(-1)?.id ?? "";
    const answer = { picked: ["Build it"], skipped: false };
    await first.store.post(
      id,
      { type: "answer", ask, questionId: "plan", answer },
      { kind: "person" },
    );
    const next = await start();
    await next.tellUntold();
    expect(next.heard(APP)).toContain("The user said yes: build it.");
    await next.tellUntold();
    expect(next.heard(APP)).toBe("");
  });

  test("an answer the chat took as the server ended is not told again, and one changed since is", async () => {
    const id = await (async () => {
      const first = await start();
      const id = await first.asked();
      await first.plan(id);
      return id;
    })();
    const ending = await start({ ends: true });
    void ending.answer(id, { picked: ["Build it"] });
    while (!ending.heard(APP).includes("build it")) await Bun.sleep(1);
    const changed = await start({ ends: true });
    void changed.answer(id, { picked: ["Change it"] });
    while (!changed.heard(APP).includes("Change it")) await Bun.sleep(1);
    const next = await start();
    await next.tellUntold();
    expect(next.heard(APP)).toBe("");
    // The one that asked had not been told yet.
    expect(next.heard(JOBS)).toContain("Change it");
  });

  test("a new plan takes the place of the one that waits: one of them is asked", async () => {
    const server = await start();
    const { store, asked, plan, answer, plans } = server;
    const id = await asked();
    await plan(id);
    await plan(id);
    const [left, ...others] = store.unansweredOf(id);
    expect(others).toEqual([]);
    expect(plans.all()[id]?.stands).toBe("waits");
    expect(store.read(id)?.entries.findLast(({ type }) => type === "question")?.id).toBe(
      left?.ask ?? "",
    );
    await answer(id, { picked: ["Build it"] });
    await takes(server, id);
  });

  test("a skipped plan is said to the chat that builds, which would wait for good", async () => {
    const { asked, plan, answer, heard } = await start();
    const id = await asked();
    await plan(id);
    heard(APP);
    heard(JOBS);
    await answer(id, { skipped: true });
    expect(heard(APP)).toContain("The user skipped the plan");
    expect(heard(JOBS)).toBe("");
  });

  test("the yes goes to the chat that builds, also when another one posted the plan", async () => {
    const { agent, asked, answer, heard } = await start();
    const id = await asked();
    await agent(JOBS, "thread_ask", { id, questions: [PLAN] });
    heard(APP);
    await answer(id, { picked: ["Build it"] });
    const builds = heard(APP);
    expect(builds).toContain("answer to your question");
    expect(builds).toContain("The user said yes: build it.");
    const posted = heard(JOBS);
    expect(posted).toContain('to chat "The app" (chat-app), which goes on with it');
    expect(posted).not.toContain("The user said yes");
  });

  test("the plan is asked alone, as an answer waits for the others of its ask before the chat is told", async () => {
    const { store, agent, asked } = await start();
    const id = await asked();
    const other = { id: "when", type: "do", question: "Plug it in?" };
    for (const questions of [
      [PLAN, other],
      [other, PLAN],
    ])
      expect(await agent(APP, "thread_ask", { id, questions })).toContain("an ask of its own");
    expect(store.read(id)?.entries).toHaveLength(1);
  });

  test("a yes written in the thread is recorded as the refusal says, and lets go", async () => {
    const server = await start();
    const { agent, asked, plan, person, said, time } = server;
    const id = await asked();
    await plan(id);
    await person("message", { id, text: "Yes, build it like that." });
    said.push({ words: "Yes, build it like that.", at: time() });
    const held = await agent(APP, "thread_update", {
      id,
      text: "x",
      progress: TAKEN[0][1].progress,
    });
    const ask = server.store.read(id)?.entries[1]?.id;
    expect(held).toContain(`(ask ${ask})`);
    expect(held).toContain("thread_resolve with this ask, and `quotes`");
    const words = "build it like that";
    await agent(APP, "thread_resolve", {
      id,
      ask,
      text: "Yes.",
      quotes: [{ chat: "this", words }],
    });
    await takes(server, id);
  });

  test("closed by the person, it brings the chat that asked what it had asked for", async () => {
    const { asked, person, heard } = await start();
    const id = await asked();
    heard(APP);
    await person("setState", { id, state: "closed" });
    const end = heard(JOBS);
    expect(end).toContain("the person closed it");
    expect(end).toContain("You had asked for:\n\n  Each day.");
    expect(end).toContain("finish it now");
    expect(end).not.toContain("needs nothing more from this chat");
    expect(heard(APP)).toContain("Stop work on it");
    await person("setState", { id, state: "open" });
    expect(heard(JOBS)).toContain("the person reopened it");
  });

  test("a thread that waits is asked for no time, and one that passed wakes nobody before the yes", async () => {
    const { agent, asked, plan, answer, etas, plans, time } = await start();
    const id = await asked();
    const update = () => agent(APP, "thread_update", { id, text: "I looked." });
    expect(await update()).not.toContain("has no time yet");
    const late: string[] = [];
    const look = () =>
      etas.tellLate(
        async (chat) => late.push(chat),
        (thread) => plans.heldBack(thread) !== null,
      );
    await etas.set(id, time() - 86_400_000);
    await plan(id);
    await look();
    expect(late).toEqual([]);
    await answer(id, { picked: ["Build it"] });
    await look();
    await look();
    expect(late).toEqual([APP.threadId]);
    await etas.set(id, null);
    expect(await update()).toContain("has no time yet");
  });

  test("closed before the answer, it says nothing of a plan that waits until it is open again", async () => {
    const { asked, plan, answer, person, plans } = await start();
    const id = await asked();
    await plan(id);
    let changes = 0;
    plans.subscribe(() => {
      changes += 1;
    });
    await person("setState", { id, state: "closed" });
    expect([plans.all(), changes]).toEqual([{}, 1]);
    await person("setState", { id, state: "open" });
    expect([plans.all()[id]?.stands, changes]).toEqual(["waits", 2]);
    await answer(id, { picked: ["Build it"] });
    await person("setState", { id, state: "closed" });
    expect(plans.all()[id]?.stands).toBe("yes");
  });

  test("the chat that asked may close it at any time, as the others are told", async () => {
    const { agent, asked, plan } = await start();
    const id = await asked();
    expect(await agent(APP, "thread_state", { id, state: "closed" })).toContain(
      "chat chat-jobs, which asked for it, may close it",
    );
    await plan(id);
    expect(await agent(JOBS, "thread_state", { id, state: "closed" })).toContain("is closed now");
  });

  test("a chat settles the plan only with the user's own words since it was posted", async () => {
    const server = await start();
    const { agent, asked, plan, said, time, plans } = server;
    const id = await asked();
    said.push({ words: "Can you wake up every day?", at: time() });
    await plan(id);
    const settle = (words?: string) =>
      agent(APP, "thread_resolve", {
        id,
        text: "They said yes.",
        ...(words === undefined ? {} : { quotes: [{ chat: "this", words }] }),
      });
    expect(await settle()).toContain("only the user says yes");
    expect(await settle("Can you wake up")).toContain("only the user says yes");
    await holds(server, id, "wait for their answer");
    said.push({ words: "Yes, build the wake-up.", at: time() });
    expect(await settle("build the wake-up")).toContain("Resolved");
    expect(plans.all()[id]?.stands).toBe("answered");
  });

  test("what a program may have answered is not passed on as the user's yes", async () => {
    const { asked, plan, answer, heard } = await start({ vouched: false });
    const id = await asked();
    await plan(id);
    heard(APP);
    await answer(id, { picked: ["Build it"] });
    const news = heard(APP);
    expect(news).toContain("a program may have written it");
    expect(news).not.toContain("The user said yes");
  });
});

test("only a feature asked of another chat waits, as its kind is now, and none from before the server had this", async () => {
  const server = await start();
  const { store, agent, asked, person, plans } = server;
  for (const kind of ["bug", "task"])
    await takes(server, await asked(kind, { chat: APP.threadId }));
  // What a chat asks of the one that builds the app is a feature, whatever it is called.
  const request = await asked("task");
  expect(store.read(request)?.summary.kind).toBe("feature");
  await agent(APP, "thread_open", { title: "Own", kind: "feature", text: "Mine." });
  await takes(server, WorkThreadId.parse(store.list()[0]?.id));
  const { id: theirs } = await store.open(
    { title: "Theirs", kind: "feature", text: "", owner: APP.threadId },
    { kind: "person" },
  );
  await takes(server, theirs);

  const id = await asked("task", { chat: APP.threadId });
  expect(
    await agent(APP, "thread_update", { id, kind: "feature", progress: { done: 0, total: 1 } }),
  ).toContain("its plan comes first");
  expect(store.read(id)?.summary.kind).toBe("task");
  let changes = 0;
  plans.subscribe(() => {
    changes += 1;
  });
  await server.plan(id);
  expect(plans.all()).toEqual({});
  await person("setKind", { id, kind: "feature" });
  expect(plans.all()[id]?.stands).toBe("waits");
  expect(changes).toBe(2);
  await holds(server, id, "wait for their answer");
  await person("setKind", { id, kind: "task" });
  await takes(server, id);
});

test("a job's words stand in a thread that waits, and the job hears what was not done", async () => {
  const { store, asked, plan, answer, hook, heard } = await start();
  const id = await asked();
  const ends = (words: object) => hook({ id, ...words }).catch((error: Error) => error.message);
  const both = await ends({ step: "Build", text: "The build is green.", close: true });
  expect(both).toStartWith(
    "The text was posted. The step was not marked as completed. The thread was not closed. Thread",
  );
  expect(store.read(id)?.entries.at(-1)).toMatchObject({ text: "The build is green." });
  expect(store.read(id)?.summary.state).toBe("open");
  expect(await ends({ close: true })).toStartWith("The thread was not closed. Thread");
  // After a no the end goes through, and the step alone does not.
  await plan(id);
  await answer(id, { picked: ["Don't build it"] });
  heard(JOBS);
  expect(await ends({ step: 1, text: "Dropped.", close: true })).toStartWith(
    "The text was posted. The step was not marked as completed. The user said no",
  );
  expect(store.read(id)?.summary.state).toBe("closed");
  expect(heard(JOBS)).toContain("Dropped.");
});

describe("a close the server took as it ended", () => {
  const ends = {
    person: (server: Server, id: WorkThreadId) =>
      server.person("setState", { id, state: "closed" }),
    job: (server: Server, id: WorkThreadId) => server.hook({ id, text: "All green.", close: true }),
  };
  test.each(["person", "job"] as const)(
    "by a %s, is told at the next start, once a chat",
    async (who) => {
      const before = await start();
      const id = await before.asked("task", { chat: APP.threadId });
      await before.agent(APP, "thread_update", { id, share_with: HOME.threadId });
      const ending = await start({ ends: true });
      void ends[who](ending, id);
      const first = who === "person" ? APP : JOBS;
      while (!ending.heard(first).includes("closed it")) await Bun.sleep(1);
      const next = await start();
      await next.tellUntold();
      expect(next.heard(first)).toBe("");
      expect(next.heard(HOME)).toContain("closed it");
      await next.tellUntold();
      const last = await start();
      await last.tellUntold();
      for (const server of [next, last]) expect(server.heard(HOME)).toBe("");
    },
  );

  test("is not told of a thread that is open again", async () => {
    const id = await (await start()).asked("task", { chat: APP.threadId });
    const ending = await start({ ends: true });
    void ends.person(ending, id);
    while (!ending.heard(APP).includes("closed it")) await Bun.sleep(1);
    const next = await start();
    await next.person("setState", { id, state: "open" });
    for (const one of [APP, JOBS]) next.heard(one);
    await next.tellUntold();
    expect(next.heard(JOBS)).toBe("");
  });
});

test("what a chat posts, told as the server ended, reaches the other once when the call is asked again", async () => {
  const id = await (await start()).asked("task", { chat: APP.threadId });
  const ending = await start({ ends: true });
  const post = (server: Server) =>
    server.agent(APP, "thread_update", { id, text: "The first half is in." }, "call-1");
  void post(ending);
  while (!ending.heard(JOBS).includes("first half")) await Bun.sleep(1);
  const next = await start();
  await post(next);
  expect(next.heard(JOBS)).toBe("");
});

test("a question that closes by itself wakes the chat that asked it only where the answer did not", async () => {
  const { store, agent, asked, heard, asleep, closedByItself, time } = await start();
  const id = await asked("question", { chat: APP.threadId });
  await agent(APP, "thread_update", { id, text: "Yes." });
  heard(APP);
  expect(heard(JOBS)).toContain("Yes.");
  expect(await closeIdleQuestions(store, time() + QUESTION_IDLE_MS)).toEqual([id]);
  await closedByItself(id);
  expect(heard(JOBS)).toBe("");
  asleep.add(JOBS.threadId).add(APP.threadId);
  await closedByItself(id);
  expect(heard(JOBS)).toContain("it is answered, and closed by itself");
  expect(heard(APP)).toBe("");
});

test("the moment of the first start is kept, and what was a plan is one after the next", async () => {
  const old = await WorkThreadStore.open(root, { now: () => START - 60_000 });
  const { id: before } = await old.open(
    { title: "Before", kind: "feature", text: "", owner: APP.threadId },
    { kind: "chat", threadId: JOBS.threadId, title: null },
  );
  const first = await start();
  const id = await first.asked();
  await first.plan(id);
  const next = await start({ at: START + 86_400_000 });
  expect(next.plans.all()[id]?.stands).toBe("waits");
  await holds(next, id, "wait for their answer");
  await takes(next, before);
  const kept = JSON.parse(await readFile(join(root, "threads", "plans.json"), "utf8"));
  expect(kept).toEqual([
    { since: START },
    { thread: id, ask: expect.any(String), question: "plan" },
  ]);
});

test("with its file cut off, what waited for a yes still does, and the log says so", async () => {
  const first = await start();
  const early = await first.asked("task", { chat: APP.threadId });
  await first.plan(await first.asked());
  const waiting = WorkThreadId.parse(first.store.list().find(({ id }) => id !== early)?.id);
  expect(first.problems).toEqual([]);
  const file = join(root, "threads", "plans.json");
  await Bun.write(file, (await readFile(file, "utf8")).slice(0, -5));

  const next = await start({ at: START + 86_400_000 });
  expect(next.problems).toEqual([
    expect.stringContaining("could not be read and lies beside it as plans.json.unreadable-"),
  ]);
  await holds(next, waiting, "its plan comes first");
  // The file is whole again: the start after that has nothing to say.
  const last = await start({ at: START + 2 * 86_400_000 });
  expect(last.problems).toEqual([]);
  await holds(last, waiting, "its plan comes first");
});

describe("the plan's question", () => {
  const options = async (server: Server, id: WorkThreadId, given?: unknown) => {
    await server.plan(id, given);
    const asked = server.store.read(id)?.entries.findLast(({ type }) => type === "question");
    return asked?.type === "question"
      ? asked.questions[0]?.options.map(({ label }) => label)
      : undefined;
  };
  test("has the three options, those the chat left out after its own, and any that begins with Build it says yes", async () => {
    const server = await start();
    const id = await server.asked();
    expect(await options(server, id)).toEqual(["Build it", "Change it", "Don't build it"]);
    const two = [{ label: "Build it" }, { label: "Build it, for tasks too" }];
    expect(await options(server, id, [...two, { label: "Don’t build it" }])).toEqual([
      "Build it",
      "Build it, for tasks too",
      "Don’t build it",
      "Change it",
    ]);
    await server.answer(id, { picked: ["Build it, for tasks too"] });
    expect(server.plans.all()[id]?.stands).toBe("yes");
  });

  test("is one choice that waits for its answer, with options it is clear about", async () => {
    const { agent, asked } = await start();
    const id = await asked();
    const ask = (...questions: object[]) => agent(APP, "thread_ask", { id, questions });
    expect(await ask({ ...PLAN, type: "tell" })).toContain('of type "decide"');
    expect(await ask({ ...PLAN, multi: true })).toContain("takes one option");
    expect(await ask(PLAN, { ...PLAN, id: "b" })).toContain("an ask of its own");
    expect(await ask({ ...PLAN, options: [{ label: "Later" }] })).toContain('"Later" does not');
    const after = {
      after: "24h",
      undo: "Say so.",
      recommended: 0,
      options: [{ label: "Build it" }],
    };
    expect(await ask({ ...PLAN, ...after })).toContain("nothing is built without the user's yes");
  });
});
