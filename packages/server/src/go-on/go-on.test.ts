import { expect, test } from "bun:test";
import {
  FolderPath,
  firstPromptTextOf,
  type GoOnArgs,
  HarnessId,
  type SessionFile,
  SessionFilePath,
  ThreadId,
  WorkThreadId,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { withAppNotice } from "@omp-app/contracts/app-notice";
import type { QueuedMessage, SummedUpForAnother } from "@omp-app/contracts/chat-host";
import type { TaskDelivery } from "../ports/A0/tasks";
import { createGoOn, type GoOnContext } from "./runtime";

const chat = (name: string) => ThreadId.parse(name);
const [ROOF, NEXT, JOB] = [chat("chat-roof"), chat("chat-next"), chat("chat-job")];
const PI = HarnessId.parse("pi");
const LAST = "The user, 2026-12-29 10:00 UTC:\n\n  Which nails?";

const thread = (id: string, title: string): WorkThreadSummary =>
  ({ id: WorkThreadId.parse(id), title, kind: "task", state: "open" }) as WorkThreadSummary;

/** A server with one chat to go on with; what it does is written down in order. */
function rig(
  is: {
    readonly written?: () => Promise<SummedUpForAnother>;
    readonly begins?: TaskDelivery;
    readonly waiting?: readonly QueuedMessage[];
    /** What waits with the server for its time. */
    readonly later?: readonly string[];
    readonly working?: boolean;
    readonly fails?: string;
    /** The feature requests come to it. */
    readonly requests?: boolean;
    /** For each wake-up whether it is on. */
    readonly wakeUps?: readonly boolean[];
  } = {},
) {
  const did: string[] = [];
  let first = "";
  let left = "";
  const { waiting = [], working = false } = is;
  const doing = (what: string): void => {
    did.push(what);
    if (is.fails !== undefined && what.startsWith(is.fails)) throw new Error("no");
  };
  const row = {
    displayTitle: "The roof",
    cwd: FolderPath.parse("/house"),
    sessionFile: SessionFilePath.parse("/s/chat-roof.jsonl"),
  } as SessionFile;
  const { handlers } = createGoOn({
    rowOf: async (id) => (id === ROOF ? row : id === JOB ? null : undefined),
    isJob: (id) => id === JOB,
    harnessOf: () => undefined,
    nameOf: (harness) => harness ?? "omp",
    chats: {
      read: (async (_chat: ThreadId, method: string) =>
        method === "get_state"
          ? {
              isStreaming: working,
              queuedMessages: { steering: waiting.map(({ text }) => text), followUp: [] },
            }
          : {
              jobs: { running: working ? [{}, {}] : [], recent: [] },
            }) as never as GoOnContext["chats"]["read"],
      sumUp: is.written ?? (async () => ({ summary: "## Goal\nA dry house", last: LAST })),
      takeWaiting: async (_chat, goes) => waiting.filter(({ text }) => goes(text)),
      start: async (folder, harness, text) => {
        did.push(`starts in ${folder} on ${harness}`);
        first = text;
        return is.begins ?? { outcome: "sent", threadId: NEXT };
      },
      name: async (id, title) => doing(`names ${id} ${title}`),
      tell: async (id, text, images) => doing(`tells ${id}: ${text} (${images.length})`),
      leave: (id, { source, text }) => {
        did.push(`leaves ${source} in ${id}`);
        left = text;
      },
    },
    queue: {
      waitingFor: () => is.later ?? [],
      goOver: async (from, to, goes) =>
        doing(`later from ${from} to ${to}: ${(is.later ?? []).filter(goes).join(", ")}`),
    },
    threads: {
      openIn: () => [thread("nails1", "Buy nails"), thread("tiles2", 'The "old" tiles')],
      goOver: async (id, from, to) => doing(`${id} from ${from} to ${to}`),
    },
    wakeUps: {
      of: () =>
        (is.wakeUps ?? []).map((on) => ({ on, line: `- pull1: every day, ${on ? "on" : "off"}` })),
      hold: (id) => {
        did.push(`holds the wake-ups of ${id}`);
        return () => did.push("lets them ring");
      },
      goOver: async (from, to) => doing(`wake-ups from ${from} to ${to}`),
    },
    keepNamed: async (from, to) => doing(`named to ${from}: ${to}`),
    keepPersistent: (from, to) => doing(`persistent as ${from}: ${to}`),
    requests: {
      comeTo: () => is.requests === true,
      goOver: (from, to) => doing(`requests from ${from} to ${to}`),
    },
    mayTellAll: () => true,
    counts: (connection) => connection === "their phone",
  });
  const call = (method: string, args: object, connectionId = "their phone") =>
    (handlers[method] as (args: unknown, call: unknown) => Promise<unknown>)(args, {
      connectionId,
    });
  const begin = (args: Partial<GoOnArgs> = {}, connection?: string) =>
    call(
      "begin",
      {
        id: "p1",
        chat: ROOF,
        harness: PI,
        threads: true,
        messages: true,
        wakeUps: false,
        ...args,
      },
      connection,
    );
  return { did, begin, call, first: () => first, left: () => left };
}

test("a chat goes on in another program: told what it is about, with its threads and what waited", async () => {
  const mark = withAppNotice("persistent", "The user made this chat a persistent agent.");
  const answer = withAppNotice("thread", "Thread nails1: 40 mm.");
  const at = rig({
    waiting: [{ text: mark }, { text: "Copper ones" }, { text: answer }],
    later: ["At noon", mark],
    working: true,
    wakeUps: [true, false],
  });
  expect(await at.call("look", { chat: ROOF })).toEqual({
    threads: 2,
    requests: false,
    messages: 2,
    wakeUps: 2,
    working: true,
    jobs: 2,
    toAll: true,
  });
  expect(await at.begin()).toEqual({ chat: NEXT });
  expect(at.did).toEqual([
    "starts in /house on pi",
    "names chat-next The roof",
    "named to chat-roof: chat-next",
    "persistent as chat-roof: chat-next",
    "nails1 from chat-roof to chat-next",
    "tiles2 from chat-roof to chat-next",
    "tells chat-next: Copper ones (0)",
    `tells chat-next: ${answer} (0)`,
    "later from chat-roof to chat-next: At noon",
    "leaves later-chat in chat-roof",
  ]);
  const first = at.first();
  expect(first).toContain('source="earlier-chat"');
  // Until it has its name the chats list says this of it, not the words for its AI.
  expect(firstPromptTextOf(first)).toBe("The roof");
  expect(first).toContain('the chat "The roof" (chat-roof), which runs on omp.');
  expect(first).toContain("\n# Its summary\n\n  ## Goal\n  A dry house\n\n#");
  expect(first).toContain("Which nails?");
  expect(first).toContain("/s/chat-roof.jsonl");
  expect(first).toContain('- tiles2: "The \\"old\\" tiles" (task)');
  expect(first).toContain("reporting there\n\na reply, 2 jobs in the background, 1 wake-up.");
  expect(first).toContain("follows as the next message here");
  expect(at.left()).toContain('"The roof" (chat-next), which runs on pi.');
  expect(at.left()).toContain('- nails1: "Buy nails" (task)');
});

test("without its threads and messages both stay; what does not come about keeps nothing from the rest", async () => {
  const answer = withAppNotice("thread", "Thread nails1: 40 mm.");
  const at = rig({ waiting: [{ text: "Copper ones" }, { text: answer }] });
  await at.begin({ threads: false, messages: false, harness: undefined });
  expect(at.did).toEqual([
    "starts in /house on undefined",
    "names chat-next The roof",
    "named to chat-roof: chat-next",
    "persistent as chat-roof: chat-next",
    "later from chat-roof to chat-next: ",
    "leaves later-chat in chat-roof",
  ]);
  expect(at.first()).not.toContain("Workbench threads");
  expect(at.first()).toContain("Begin nothing yet");
  expect(at.left()).not.toContain("Workbench threads");

  const failing = rig({ fails: "nails1", waiting: [{ text: "Copper ones" }] });
  expect(await failing.begin()).toEqual({ chat: NEXT });
  expect(failing.did).toContain("tiles2 from chat-roof to chat-next");
  expect(failing.did).toContain("tells chat-next: Copper ones (0)");
});

test("the feature requests go along with its threads, by the person's word alone; both chats are told", async () => {
  const at = rig({ requests: true });
  expect(await at.call("look", { chat: ROOF })).toMatchObject({ requests: true });
  await at.begin();
  const over = "requests from chat-roof to chat-next";
  // To an agent only: the new chat is one by then.
  expect(at.did.slice(3, 5)).toEqual(["persistent as chat-roof: chat-next", over]);
  expect(at.first()).toContain("# Feature requests");
  expect(at.left()).toContain("The feature requests for the app come to that chat");

  const without = rig({ requests: true });
  await without.begin({ threads: false });
  const program = rig({ requests: true });
  expect(await program.call("look", { chat: ROOF }, "a program")).toMatchObject({
    requests: false,
  });
  await program.begin({}, "a program");
  for (const { did, first, left } of [without, program]) {
    expect(did).not.toContain(over);
    expect(first()).not.toContain("# Feature requests");
    expect(left()).not.toContain("feature requests");
  }
});

test("its wake-ups go along where the person wants it, with one that waits; none rings until the new chat has them", async () => {
  const rang = withAppNotice("wake-up", "This chat's wake-up for Thu, Dec 31, 09:00.");
  const has = { wakeUps: [true, false], later: [rang] };
  const at = rig(has);
  await at.begin({ wakeUps: true });
  expect(at.did[0]).toBe("holds the wake-ups of chat-roof");
  expect(at.did.slice(-4)).toEqual([
    "wake-ups from chat-roof to chat-next",
    `later from chat-roof to chat-next: ${rang}`,
    "leaves later-chat in chat-roof",
    "lets them ring",
  ]);
  for (const words of [at.first(), at.left()])
    expect(words).toContain("- pull1: every day, on\n- pull1: every day, off");
  expect(at.first()).not.toContain("reporting there");

  // Without a new chat the first has them still, and what was due meanwhile.
  const failing = rig({ ...has, begins: { outcome: "gone", problem: "pi is not installed." } });
  await failing.begin({ wakeUps: true }).catch(() => undefined);
  expect(failing.did).toEqual([
    "holds the wake-ups of chat-roof",
    "starts in /house on pi",
    "lets them ring",
  ]);
});

test("no summary: the new chat hears why, and what there is", async () => {
  const problem = "429 The plan is used up.";
  const none = rig({ written: async () => ({ summary: null, problem, last: LAST }) });
  await none.begin();
  expect(none.first()).not.toContain("# Its summary");
  expect(none.first()).toContain(`No summary of it could be written (${problem}).`);
  const old = rig({ written: async () => ({ summary: "The roof leaks.", problem, last: LAST }) });
  await old.begin();
  expect(old.first()).toContain("  The roof leaks.\n");
  expect(old.first()).toContain("It is an earlier one");
});

test("one press begins one chat, however often its answer is asked for", async () => {
  const at = rig();
  const [one, two] = await Promise.all([at.begin(), at.begin()]);
  expect([one, two, await at.begin()]).toEqual([{ chat: NEXT }, { chat: NEXT }, { chat: NEXT }]);
  expect(at.did.filter((each) => each.startsWith("starts")).length).toBe(1);
  await at.begin({ id: "p2" });
  expect(at.did.filter((each) => each.startsWith("starts")).length).toBe(2);
});

test("taken back while the summary is written, nothing begins; later it is too late", async () => {
  const { promise, resolve } = Promise.withResolvers<SummedUpForAnother>();
  const at = rig({ written: () => promise });
  const going = at.begin();
  await Bun.sleep(1);
  expect(await at.call("cancel", { id: "p1" })).toEqual({ cancelled: true });
  resolve({ summary: "x", last: LAST });
  expect(going).rejects.toThrow("Not gone on.");
  await going.catch(() => undefined);
  expect(at.did).toEqual([]);
  const done = rig();
  await done.begin();
  expect(await done.call("cancel", { id: "p1" })).toEqual({ cancelled: false });
  expect(await done.call("cancel", { id: "never" })).toEqual({ cancelled: false });
});

test("refused: a chat that is gone, an agent's job, one in which nothing was said; and a start that fails", async () => {
  const at = rig({ written: async () => ({ summary: null, last: "" }) });
  expect(at.begin({ id: "a", chat: chat("gone") })).rejects.toThrow("no longer exists");
  expect(at.begin({ id: "b", chat: JOB })).rejects.toThrow("one job of an agent");
  expect(at.begin({ id: "c" })).rejects.toThrow("has no messages yet");
  const problem = "pi is not installed.";
  const no = rig({ begins: { outcome: "gone", problem } });
  expect(no.begin()).rejects.toThrow(problem);
  await no.begin().catch(() => undefined);
  // The chat it was to go on from has lost nothing by it.
  expect(no.did).toEqual(["starts in /house on pi"]);
});
