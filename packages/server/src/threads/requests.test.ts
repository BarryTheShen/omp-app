import { afterEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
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
import { answerThreadCall } from "./agent";
import { ThreadPlans } from "./plans";
import { SharedThreads } from "./shared";
import { WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const chat = (id: string, title: string) => ({
  threadId: ThreadId.parse(id),
  folder: FolderPath.parse("/work"),
  title,
});
const APP = chat("chat-app", "The app");
const JOBS = chat("chat-jobs", "Applications");
const HOME = chat("chat-home", "Machines");
const MAIL = chat("chat-mail", "Mail");
const TRIP = chat("chat-trip", "Trip");
const ALL = [APP, JOBS, HOME, MAIL, TRIP];

/** What the person wrote, by a piece of it; what no one wrote is refused, as the app does. */
const SAID = ["Can you wake up every day?", "Look at the disks each morning."];

/** `agents`: the chats that are persistent agents. */
async function setup(
  taker: ThreadId | null = APP.threadId,
  agents: readonly ThreadId[] = ALL.map(({ threadId }) => threadId),
) {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "threads-requests-"));
  roots.push(root);
  let made = 0;
  const store = await WorkThreadStore.open(root, {
    newId: () => {
      made += 1;
      return `thread${made}`;
    },
  });
  const shared = await SharedThreads.open(store);
  const plans = await ThreadPlans.open(store);
  const told: Record<string, string[]> = {};
  const tell = async (threadId: ThreadId, text: string): Promise<void> => {
    told[threadId] = [...(told[threadId] ?? []), splitAppNotice(text)?.text ?? text];
  };
  const kept = new Map<string, WorkThreadQuote[]>();
  const quotes = {
    find: async (places: readonly { words?: string }[], by: ThreadId) => ({
      quotes: places.map(({ words = "" }): WorkThreadQuote => {
        const said = SAID.find((each) => each.includes(words));
        if (said === undefined) throw new Error("no word of the person's");
        return { chat: by, title: null, at: 0, words: said };
      }),
      places: [],
    }),
    keep: async (thread: WorkThreadId, entry: string, found: { quotes: WorkThreadQuote[] }) =>
      kept.set(`${thread} ${entry}`, found.quotes),
    of: async (thread: WorkThreadId) =>
      Object.fromEntries(
        [...kept].flatMap(([key, found]) => {
          const [of, entry = ""] = key.split(" ");
          return of === thread ? [[entry, found]] : [];
        }),
      ),
  } as unknown as Pick<Quotes, "find" | "keep" | "of">;
  const agent = async (from: typeof APP, tool: string, params: unknown, own?: () => boolean) => {
    const answer = await answerThreadCall(
      store,
      from,
      { tool, agent: "main", params },
      {
        relay: {
          tell,
          news: async (threadId, text) => {
            await tell(threadId, text);
            return false;
          },
          titleOf: async (threadId) => ALL.find((one) => one.threadId === threadId)?.title ?? null,
          known: async (threadId) => ALL.some((one) => one.threadId === threadId),
        },
        shared,
        plans,
        quotes,
        takesRequests: () => taker,
        mayWake: (other) => !agents.includes(from.threadId) || agents.includes(other),
        ...(own === undefined ? {} : { own }),
      },
    );
    return answer.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
  };
  /** What a chat was told since the last look. */
  const heard = (one: typeof APP): string => (told[one.threadId]?.splice(0) ?? []).join("\n---\n");
  /** The person said yes to the plan of the first request. */
  const saidYes = async (): Promise<void> => {
    const plan = { id: "plan", type: "decide", question: "Shall I build it?", plan: true };
    await agent(APP, "thread_ask", { id: T1, questions: [plan] });
    const ask = store.read(T1)?.entries.at(-1)?.id ?? "";
    const answer: WorkThreadAnswer = { picked: ["Build it"], skipped: false };
    await store.post(T1, { type: "answer", ask, questionId: "plan", answer }, { kind: "person" });
  };
  /** The person has another chat take them. */
  const takes = (one: typeof APP): void => {
    taker = one.threadId;
  };
  return { store, shared, agent, heard, saidYes, takes };
}

const T1 = WorkThreadId.parse("thread1");
const WAKES = {
  title: "Wake a chat at a time",
  kind: "feature",
  text: "Nothing in the guide does it. Done: a chat is woken at a time each day.",
  request: true,
  quotes: [{ chat: "this", words: "wake up every day" }],
};

test("a request goes to the chat that takes them, which asks the person before it builds, and its end brings back what was wanted", async () => {
  const { store, agent, heard, saidYes } = await setup();
  const opened = await agent(JOBS, "thread_open", WAKES);
  expect(opened).toContain('for chat "The app" (chat-app), which builds the app');
  expect(opened).toContain("asks the user for their yes to its plan before it builds");
  expect(opened).toContain("Once it is closed, finish what the user wanted.");
  expect(store.read(T1)?.summary.owner).toBe(APP.threadId);
  const asked = heard(APP);
  expect(asked).toContain('by chat "Applications" (chat-jobs) as a feature request');
  expect(asked).toContain("Can you wake up every day?");
  expect(asked).toContain("Before their yes build nothing");

  await saidYes();
  await agent(APP, "thread_update", { id: T1, text: "It is there: say “wake up at 9”." });
  await agent(APP, "thread_state", { id: T1, state: "closed" });
  const back = heard(JOBS);
  expect(back).toContain("It is there: say “wake up at 9”.");
  expect(back).toContain("it closed the thread");
  expect(back).toContain("You asked for it as the user had said:");
  expect(back.lastIndexOf("Can you wake up every day?")).toBeGreaterThan(
    back.indexOf("it closed the thread"),
  );
  expect(back).toContain("finish it now, or tell them why it cannot be");
});

test("each piece of a split thread brings the person's words for it; a place that is not there opens none of them", async () => {
  const { store, agent } = await setup();
  await agent(JOBS, "thread_open", { title: "Two things", kind: "task", text: "Both." });
  const piece = (title: string, words?: string) => ({
    title,
    kind: "task",
    text: "A piece.",
    ...(words === undefined ? {} : { quotes: [{ chat: "this", words }] }),
  });
  const split = (...pieces: object[]) => agent(JOBS, "thread_split", { id: T1, pieces });
  await split(piece("Waking", "wake up every day"), piece("Disks", "never said")).catch(() => "");
  expect(store.list()).toHaveLength(1);
  await split(piece("Waking", "wake up every day"), piece("The rest"));
  expect(store.list()).toHaveLength(3);
  const [waking, rest] = await Promise.all(
    ["thread2", "thread3"].map((id) => agent(JOBS, "thread_read", { id })),
  );
  expect(waking).toContain("Can you wake up every day?");
  expect(rest).not.toContain("Can you wake up every day?");
});

test("a chat that wants the same joins the open request, and is told of the end with its own words", async () => {
  const { store, shared, agent, heard, saidYes } = await setup();
  await agent(JOBS, "thread_open", WAKES);
  heard(APP);
  const joined = await agent(HOME, "thread_open", {
    ...WAKES,
    text: "For the disks, each morning.",
    same: T1,
    quotes: [{ chat: "this", words: "Look at the disks" }],
  });
  expect(joined).toContain("Joined thread thread1");
  expect(store.list()).toHaveLength(1);
  expect(shared.with(T1)).toEqual([JOBS.threadId, HOME.threadId]);
  for (const one of [APP, JOBS]) {
    const news = heard(one);
    expect(news).toContain("it asks for the same:");
    expect(news).toContain("Look at the disks each morning.");
  }
  await saidYes();
  await agent(APP, "thread_state", { id: T1, state: "closed" });
  expect(heard(HOME)).toContain("Look at the disks each morning.");
  const first = heard(JOBS);
  expect(first).toContain("Can you wake up every day?");
  expect(first).not.toContain("Look at the disks");

  // What is closed may be there by now.
  expect(await agent(HOME, "thread_open", { ...WAKES, same: T1 })).toContain("is closed");
});

test("a persistent agent that joins a request wakes no normal chat that asked for the same", async () => {
  const { agent, heard, saidYes } = await setup(APP.threadId, [APP.threadId, HOME.threadId]);
  await agent(JOBS, "thread_open", WAKES);
  heard(APP);
  await agent(HOME, "thread_open", { ...WAKES, text: "For the disks.", same: T1 });
  await agent(HOME, "thread_update", { id: T1, text: "Also on Sundays." });
  const news = heard(APP);
  expect(news).toContain("For the disks.");
  expect(news).toContain("Also on Sundays.");
  expect(heard(JOBS)).toBe("");

  // A normal chat is heard by all, and the end reaches everyone that waits for it.
  await agent(MAIL, "thread_open", { ...WAKES, text: "For the mail.", same: T1 });
  expect(heard(JOBS)).toContain("For the mail.");
  await saidYes();
  await agent(APP, "thread_state", { id: T1, state: "closed" });
  expect(heard(JOBS)).toContain("it closed the thread");
});

test("a request is joined where it is built, also once another chat takes them, while there is room", async () => {
  const { shared, agent, heard, takes } = await setup();
  await agent(JOBS, "thread_open", WAKES);
  takes(HOME);
  heard(APP);
  expect(await agent(MAIL, "thread_open", { ...WAKES, same: T1 })).toContain("Joined thread");
  expect(heard(APP)).toContain("it asks for the same:");
  takes(APP);
  expect(await agent(HOME, "thread_open", { ...WAKES, same: T1 })).toContain("Joined thread");
  expect(await agent(TRIP, "thread_open", { ...WAKES, same: T1 })).toContain(
    "name thread thread1 in its text",
  );
  expect(shared.with(T1)).toEqual([JOBS.threadId, MAIL.threadId, HOME.threadId]);
  expect(await agent(MAIL, "thread_open", { ...WAKES, same: T1 })).toContain("Joined thread");
  expect(await agent(TRIP, "thread_open", { ...WAKES, same: "nothere" })).toContain(
    "There is no thread nothere",
  );
});

test("a fault of the app is a bug for the chat that takes them, which waits for no yes and can be joined", async () => {
  const { store, agent, heard } = await setup();
  const fault = { ...WAKES, title: "Wakes an hour late", kind: "bug", text: "In summer time." };
  const opened = await agent(JOBS, "thread_open", fault);
  expect(opened).toContain("which builds the app");
  expect(opened).not.toContain("their yes");
  expect(store.read(T1)?.summary).toMatchObject({ kind: "bug", owner: APP.threadId });
  const asked = heard(APP);
  expect(asked).toContain("the app itself has this fault:");
  expect(asked).toContain("do the work");
  expect(asked).not.toContain("plan");
  expect(await agent(HOME, "thread_open", { ...fault, same: T1 })).toContain("Joined thread");
  expect(await agent(APP, "thread_link", { id: T1, kind: "commit", sha: "6d3db1dc2" })).toContain(
    "Linked",
  );
  await agent(APP, "thread_state", { id: T1, state: "closed" });
  for (const one of [JOBS, HOME]) expect(heard(one)).toContain("finish it now");
  await agent(JOBS, "thread_open", { ...WAKES, kind: "question" });
  expect(
    store
      .list()
      .map(({ kind }) => kind)
      .toSorted(),
  ).toEqual(["bug", "feature"]);
});

test("a chat that joined without the person's words is told of the end with its own; one that helps is not", async () => {
  const { agent, heard, saidYes } = await setup();
  await agent(JOBS, "thread_open", WAKES);
  const { quotes: _none, ...same } = { ...WAKES, text: "For the disks, each morning.", same: T1 };
  await agent(HOME, "thread_open", same);
  await agent(APP, "thread_update", { id: T1, share_with: MAIL.threadId });
  await agent(MAIL, "thread_update", { id: T1, text: "I take the clock." });
  await saidYes();
  for (const one of [HOME, MAIL]) heard(one);
  await agent(APP, "thread_state", { id: T1, state: "closed" });
  const end = heard(HOME);
  expect(end).toContain("You had asked for:\n\n  For the disks, each morning.");
  expect(end).toContain("finish it now");
  expect(heard(MAIL)).not.toContain("You had asked for");
});

test("without a chat that takes them nothing is opened, and the person is told that it cannot be", async () => {
  for (const nobody of [null, ThreadId.parse("chat-gone")]) {
    const { store, agent } = await setup(nobody);
    expect(await agent(JOBS, "thread_open", WAKES)).toContain("Nothing was opened");
    expect(store.list()).toEqual([]);
  }
});

test("the chat that takes them, an agent's chat, and a call that names a chat too are refused", async () => {
  const { store, agent } = await setup();
  expect(await agent(APP, "thread_open", WAKES)).toContain("come to this chat");
  expect(await agent(JOBS, "thread_open", { ...WAKES, chat: HOME.threadId })).toContain("leave");
  expect(await agent(JOBS, "thread_open", { ...WAKES, request: false, same: T1 })).toContain(
    "give it with `request`",
  );
  expect(await agent(JOBS, "thread_open", WAKES, () => true)).toContain(
    "opens threads for itself only",
  );
  expect(store.list()).toEqual([]);
});

test("the end reaches the chat that asked, also when a chat that has no part in it closes it", async () => {
  const { store, agent, heard } = await setup();
  const task = { title: "Mend the clock", kind: "task", text: "It is an hour off." };
  await agent(JOBS, "thread_open", { ...task, chat: HOME.threadId });
  heard(HOME);
  await agent(MAIL, "thread_state", { id: T1, state: "closed" });
  const end = heard(JOBS);
  expect(end).toContain('chat "Mail" (chat-mail) closed the thread');
  expect(end).toContain("You had asked for:\n\n  It is an hour off.");
  expect(heard(HOME)).toContain('which is this chat\'s too: chat "Mail"');
  // Nobody waits for the end of a chat's own thread.
  await agent(HOME, "thread_open", task);
  await agent(MAIL, "thread_state", { id: store.list()[0]?.id, state: "closed" });
  expect(heard(HOME)).toBe("");
});

test("the end of any thread a chat opened for another says what it had asked for", async () => {
  const { agent, heard } = await setup();
  await agent(JOBS, "thread_open", {
    title: "Mend the clock",
    kind: "task",
    text: "It is an hour off.",
    chat: HOME.threadId,
  });
  expect(heard(HOME)).toContain("do the work");
  await agent(HOME, "thread_state", { id: T1, state: "closed" });
  expect(heard(JOBS)).toContain("You had asked for:\n\n  It is an hour off.");
  // The chat that did it asked for nothing.
  await agent(HOME, "thread_state", { id: T1, state: "open" });
  await agent(JOBS, "thread_state", { id: T1, state: "closed" });
  expect(heard(HOME)).not.toContain("had asked for");
});
