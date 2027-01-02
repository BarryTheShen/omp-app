/**
 * `NativeChat` against a fake link (the calls it makes, answered at once or held): the open, sends, reconnects and
 * resyncs that went wrong on the phone, checked in milliseconds without a server, simulator or phone.
 */
import { describe, expect, test } from "bun:test";
import {
  type AppClient,
  type ConnectionStateEvent,
  LinkLost,
  type ResyncEvent,
} from "@omp-app/client";
import {
  AppFailure,
  ChatSessionPort,
  DraftStore,
  lightEntry,
  SessionFileStore,
  TasksPort,
} from "@omp-app/contracts";
import { ChatDraft, keepDraftsIn } from "../../ui/src/chat/drafts";
import { fakeKeeper } from "../../ui/src/chat/fakeKeeper";
import { noteHarnesses } from "../../ui/src/chat/harness";
import { unsentMessages } from "../../ui/src/chat/unsent";
import { TakenBack } from "../../ui/src/perf/sends";
import type { NativeChat as Chat } from "../src/chat";
import { files } from "./fakeFiles";

const { boxAttachments } = await import("../src/boxAttachments");
const { NativeChat } = await import("../src/chat");
const { chatCache, forgetLoadedChatCache } = await import("../src/chatCache");
const { forgetLoadedHistory } = await import("../src/chatHistory");
const { chooseProgram, programChosen } = await import("../src/newChatPrograms");
type NativeChat = Chat;

const IDLE = {
  queuedMessages: { steering: [], followUp: [] },
  isStreaming: false,
  isCompacting: false,
};

const notFound = (what: string) =>
  new AppFailure({ code: "not_found", message: `${what} was not found`, retryable: false });

/** One of omp's questions, as the server holds it. */
const question = (id: string) => ({ id, method: "ui.confirm", params: { title: id } });

const refuses = async (): Promise<never> => {
  throw new Error("not here");
};

interface Call {
  readonly what: string;
  readonly args: Record<string, unknown>;
}

/** The chat's event stream of the newest fake link: what the chat subscribed with, and the last event's number. */
let deliver: (payload: unknown, seq: number) => void = () => {};
let seq = 0;

const MODEL_LINE = {
  type: "model_change",
  id: "e-1",
  parentId: null,
  timestamp: "2026-11-18T00:00:00.000Z",
  model: "fake/one",
} as const;

/**
 * A link whose `open` answers `opens` in turn; the first `windowFailures` file reads fail (the link dropping in the middle
 * of an open). Every call is recorded.
 */
function fakeLink(options: {
  opens: (() => Promise<{ threadId: string; sessionFile: string }>)[];
  prompt?: (threadId: string) => Promise<unknown>;
  /** What `navigate_tree` (Edit) answers. */
  navigate?: unknown;
  windowFailures?: number;
  /** The chats the server continues by itself after a usage limit (`listContinuing`). */
  continuing?: { id: string; continuesAt: number }[];
  /** The chats with a usage pause (`listUsagePauses`). */
  paused?: { id: string; percent: number; hold: null }[];
  /** What a file read answers (none: no entries). */
  windowEntries?: Record<string, unknown>[];
  /** What each file read waits for before it answers. */
  windowsWait?: () => Promise<void>;
  /** The server has only the last of the chat's events: what goes on until the phone hears of those, told to nobody. */
  historyGone?: () => Promise<void>;
  /** Whether a file read says older entries remain. */
  windowHasOlder?: boolean;
  /** The server lets a chat's requests go beside its open (`host.open-early`). */
  openEarly?: boolean;
  /** What `readEntryOutput` answers, by entry id. */
  wholeEntries?: Record<string, Record<string, unknown>>;
  /**
   * The server takes a request with an id once (`host.send-once`): each of these methods is done, its answer lost with
   * the link the first time, and a repeat with the same id gets that answer. Without the id it finds nothing to do.
   */
  answerLost?: Record<string, { readonly done: unknown; readonly nothing: unknown }>;
  /** The questions omp waits on now, by id (`openRequests`); an answer to any other finds nothing. */
  waiting?: { ids: string[] };
  /** The subagents that have ended, the newest first; the server gives the newest alone too (`host.helpers`). */
  ended?: { agentId: string }[];
  /** What `wake_subagent` answers with. */
  wake?: () => Promise<unknown>;
  /** What other requests to omp answer with, by method. */
  answers?: Record<string, () => Promise<unknown>>;
  /** The programs other than omp that the server runs chats with (`AppClient.harnesses`). */
  harnesses?: { id: string; name: string; version: string; methods?: string[] }[];
}) {
  let windowFailures = options.windowFailures ?? 0;
  const calls: Call[] = [];
  /** Who follows each of the server's other events (the continue changes, the usage pauses), by event name. */
  const followers = new Map<string, Set<(change: unknown) => void>>();
  const states = new Set<(event: ConnectionStateEvent) => void>();
  const links = new Set<() => void>();
  const resyncs = new Set<(event: ResyncEvent) => void>();
  const outages = new Set<() => void>();
  let opened = 0;
  /** Each subscription to the chat's stream, in order: whether it was let go. */
  const unsubscribed: boolean[] = [];
  const chatPort = {
    open: (args: Record<string, unknown>) => {
      calls.push({ what: "open", args });
      const next = options.opens[Math.min(opened++, options.opens.length - 1)];
      if (next === undefined) throw new Error("no open answer");
      return next();
    },
    close: async (args: Record<string, unknown>) => {
      calls.push({ what: "close", args });
      return {};
    },
    setEventOptions: async () => ({}),
    setSubagentSubscription: async () => ({}),
    openRequests: async () =>
      (options.waiting?.ids ?? []).map((id, at) => ({ seq: at + 1, request: question(id) })),
    answer: async (args: Record<string, unknown>) => {
      calls.push({ what: "answer", args });
      if (options.waiting?.ids.includes(String(args.id)) === false)
        throw notFound("The waiting request");
      return {};
    },
    request: async (args: {
      threadId: string;
      method: string;
      params: unknown;
      sendId?: string;
    }) => {
      const lost = options.answerLost?.[args.method];
      const before = calls.filter((call) => call.what === args.method);
      calls.push({ what: args.method, args: { threadId: args.threadId, sendId: args.sendId } });
      if (lost !== undefined) {
        if (before.length === 0) throw new LinkLost("The connection to the server was closed");
        const repeat = args.sendId !== undefined && before[0]?.args.sendId === args.sendId;
        return repeat ? lost.done : lost.nothing;
      }
      const answer = options.answers?.[args.method];
      if (answer !== undefined) return answer();
      if (args.method === "get_state") return IDLE;
      if (args.method === "get_subagents") return { subagents: [] };
      if (args.method === "wake_subagent" && options.wake !== undefined) return options.wake();
      if (args.method === "navigate_tree") return options.navigate;
      if (args.method === "prompt")
        return options.prompt === undefined
          ? { resultFollows: true }
          : options.prompt(args.threadId);
      return {};
    },
  };
  const client = {
    harnesses: options.harnesses ?? [],
    noteSend: () => undefined,
    noteEvent: () => undefined,
    noteTrace: () => undefined,
    // Never quiet: what a chat reads ahead then is not these tests', and its error fell on the test that ran by then.
    callsWaiting: 0,
    quietMs: () => 0,
    port: (port: unknown) => {
      if (port === ChatSessionPort) return chatPort;
      if (port === SessionFileStore)
        return {
          readEntryWindow: async (args: Record<string, unknown>) => {
            calls.push({ what: "readEntryWindow", args });
            if (windowFailures > 0) {
              windowFailures -= 1;
              throw new Error("The connection to the server was closed");
            }
            await options.windowsWait?.();
            return {
              entries: options.windowEntries ?? [],
              hasOlder: options.windowHasOlder ?? false,
            };
          },
          readEntryOutput: async (args: { entryId?: string; toolCallId?: string }) => {
            calls.push({ what: "readEntryOutput", args });
            const entry = options.wholeEntries?.[args.entryId ?? args.toolCallId ?? ""];
            if (entry === undefined) throw notFound(`Entry ${args.entryId}`);
            return { entry };
          },
          listContinuing: async (args: Record<string, unknown>) => {
            calls.push({ what: "listContinuing", args });
            return { chats: options.continuing ?? [] };
          },
          listSubagents: async (args: { newest?: number }) => {
            calls.push({ what: "listSubagents", args });
            const ended = (options.ended ?? []).map((each, at) => ({
              sessionFile: `/chats/t-1/${each.agentId}.jsonl`,
              status: "completed",
              endedAt: new Date(1_000_000 - at).toISOString(),
              agent: "task",
              ...each,
            }));
            return args.newest === undefined
              ? { transcripts: ended }
              : { transcripts: ended.slice(0, args.newest), total: ended.length };
          },
          readSessionRow: async (args: Record<string, unknown>) => {
            calls.push({ what: "readSessionRow", args });
            return { cwd: "/its/own" };
          },
          listUsagePauses: async () => ({ chats: options.paused ?? [] }),
        };
      if (port === TasksPort)
        return {
          add: async (args: Record<string, unknown>) => {
            calls.push({ what: "addTask", args });
            return { id: "task-1" };
          },
        };
      // The boxes' texts stay on the phone here.
      if (port === DraftStore) return { get: refuses, save: refuses, clear: refuses };
      throw new Error("unexpected port");
    },
    subscribe: async (
      port: unknown,
      event: string,
      subscribing?: { onEvent?: (payload: unknown, seq: number) => void },
    ) => {
      // The chat's own stream; any other is followed through `onEvent`.
      if (port !== ChatSessionPort) {
        const set = followers.get(event) ?? new Set();
        followers.set(event, set);
        return {
          historyLost: false,
          onEvent: (listener: (change: unknown) => void) => {
            set.add(listener);
            return () => set.delete(listener);
          },
          unsubscribe: async () => {},
        };
      }
      calls.push({ what: "subscribe", args: {} });
      deliver = subscribing?.onEvent ?? (() => {});
      await options.historyGone?.();
      unsubscribed.push(false);
      const index = unsubscribed.length - 1;
      return {
        historyLost: options.historyGone !== undefined,
        onEvent: () => () => {},
        unsubscribe: async () => {
          unsubscribed[index] = true;
        },
      };
    },
    hasCapability: (key: string) =>
      (key === "host.open-early" && options.openEarly === true) ||
      (key === "host.send-once" && options.answerLost !== undefined) ||
      (key === "host.helpers" && options.ended !== undefined) ||
      (key === "omp.cmd.wake_subagent" && options.wake !== undefined),
    onConnectionState: (listener: (event: ConnectionStateEvent) => void) => {
      states.add(listener);
      return () => states.delete(listener);
    },
    onNewLink: (listener: () => void) => {
      links.add(listener);
      return () => links.delete(listener);
    },
    onOutage: (listener: () => void) => {
      outages.add(listener);
      return () => outages.delete(listener);
    },
    onResync: (listener: (event: ResyncEvent) => void) => {
      resyncs.add(listener);
      return () => resyncs.delete(listener);
    },
  } as unknown as AppClient;
  return {
    client,
    calls,
    count: (what: string) => calls.filter((call) => call.what === what).length,
    unsubscribed,
    linkDrops: () => {
      for (const listener of [...states])
        listener({ state: "reconnecting" } as unknown as ConnectionStateEvent);
    },
    linkBack: () => {
      for (const listener of [...states])
        listener({ state: "open" } as unknown as ConnectionStateEvent);
      for (const listener of [...links]) listener();
    },
    /** The new link has its streams again (`onOutage`). */
    outageOver: () => {
      for (const listener of [...outages]) listener();
    },
    /** A spare takes the link's place: the state stays "open" throughout. */
    spareTakesOver: () => {
      for (const listener of [...links]) listener();
    },
    resync: (event: ResyncEvent) => {
      for (const listener of [...resyncs]) listener(event);
    },
    /** One of omp's events on the chat's stream, as the server sends it. */
    event: (event: Record<string, unknown>) => {
      seq += 1;
      deliver({ kind: "event", event }, seq);
    },
    /** The leaf each file read asked for (none: the file's end). */
    windowLeaves: () =>
      calls.filter((call) => call.what === "readEntryWindow").map((call) => call.args.leafId),
    /** The server's word that a chat continues by itself at `continuesAt` (or no longer: null). */
    continueChanged: (id: string, continuesAt: number | null) => {
      for (const listener of [...(followers.get("continueChanged") ?? [])])
        listener({ id, continuesAt });
    },
  };
}

const opened = (threadId: string) => async () => ({
  threadId,
  sessionFile: `/chats/${threadId}.jsonl`,
});
const settle = () => new Promise((done) => setTimeout(done, 0));
/** The phone's own files, empty: what a chat has on its way is kept there. */
function keepInMemory(): void {
  const kept = new Map<string, string>();
  keepDraftsIn(fakeKeeper(kept));
}
/** The messages a chat shows, as they were sent. */
const texts = (chat: NativeChat): unknown[] =>
  chat.store
    .getSnapshot()
    .entries.map((entry) => (entry as { message?: { content?: unknown } }).message?.content);

describe("NativeChat", () => {
  test("words queued for later name what their mentions stand for, as those sent now do", async () => {
    const link = fakeLink({ opens: [opened("t-1")] });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    chat.draft.links.set("@Birthday menu", "@[Birthday menu](siyuan:20261118234433-s84elov)");
    await chat.queueTask("look at @Birthday menu", { kind: "free" });
    expect(link.calls.find((call) => call.what === "addTask")?.args.text).toBe(
      "look at @[Birthday menu](siyuan:20261118234433-s84elov)",
    );
    await chat.dispose();
  });

  test("a chat with hundreds of helpers opens with the newest 20 and their number, and reads all once they are wanted", async () => {
    const link = fakeLink({
      opens: [opened("t-1")],
      ended: Array.from({ length: 360 }, (_, at) => ({ agentId: `H${at}` })),
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    await settle();
    const known = () => {
      const { agents, agentsUnread } = chat.store.getSnapshot();
      return [agents.length, agentsUnread, agents[0]?.id];
    };
    expect(known()).toEqual([20, 340, "H0"]);
    chat.readAllAgents();
    chat.readAllAgents();
    await settle();
    expect(known()).toEqual([360, 0, "H0"]);
    const whole = link.calls.filter(
      ({ what, args }) => what === "listSubagents" && args.newest === undefined,
    );
    expect(whole).toHaveLength(1);
    await chat.dispose();
  });

  test("a role picked while the chat still opens shows from the press on, and goes to omp once it is open", async () => {
    const role = { role: "plan", provider: "made", modelId: "small", name: "Small" };
    const plan = { ...role, thinkingLevel: "high" };
    const through = Promise.withResolvers<void>();
    /** What the chat runs, as omp has it. */
    let runs: object = {
      model: { provider: "made", id: "big", name: "Big" },
      thinkingLevel: "low",
    };
    const link = fakeLink({
      opens: [() => through.promise.then(opened("t-1"))],
      answers: {
        get_state: async () => ({ ...IDLE, ...runs }),
        use_role_model: async () => {
          await settle();
          runs = { model: { provider: "made", id: "small", name: "Small" }, thinkingLevel: "high" };
          return plan;
        },
        get_role_models: async () => ({ order: ["plan"], roles: [plan], current: "plan" }),
      },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    const box = () => {
      const { model, thinkingLevel } = chat.store.getSnapshot();
      return [model?.name, thinkingLevel];
    };
    const opening = chat.open();
    const picking = chat.applyRole(plan);
    expect(box()).toEqual(["Small", "high"]);
    const others = new Set<string>();
    chat.store.subscribe(() => others.add(box().join(" ")));
    through.resolve();
    await opening;
    await picking;
    expect([...others]).toEqual(["Small high"]);
    expect(link.calls.filter(({ what }) => what === "use_role_model")).toHaveLength(1);
    await chat.dispose();
  });

  test("the thinking levels read while a role is being picked are its model's", async () => {
    const role = { role: "plan", provider: "made", modelId: "small", name: "Small" };
    const plan = { ...role, thinkingLevel: "high" };
    const used = Promise.withResolvers<void>();
    let levels = ["off", "low"];
    const link = fakeLink({
      opens: [opened("t-1")],
      answers: {
        use_role_model: async () => {
          await used.promise;
          levels = ["off", "high"];
          return plan;
        },
        get_role_models: async () => ({ order: ["plan"], roles: [plan], current: "plan" }),
        get_available_thinking_levels: async () => ({ levels }),
      },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    const picking = chat.applyRole(plan);
    const read = chat.thinkingLevels();
    await settle();
    used.resolve();
    await picking;
    expect(await read).toEqual(["off", "high"]);
    await chat.dispose();
  });

  test("plan mode turned on by a typed /plan or on another device shows at once; a message behind a switch waits for it", async () => {
    let answer = (_: { enabled: boolean; available: boolean }): void => {};
    const link = fakeLink({
      opens: [opened("t-1")],
      answers: {
        get_plan_mode: async () => ({ enabled: false, available: true }),
        set_plan_mode: () => new Promise((resolve) => (answer = resolve)),
      },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    await settle();
    const plans = () => chat.store.getSnapshot().planMode?.enabled;
    expect(plans()).toBe(false);
    link.event({ type: "plan_mode_changed", enabled: true, available: true });
    expect(plans()).toBe(true);

    const switching = chat.setPlanMode(false);
    expect(plans()).toBe(false);
    const sending = chat.send("do it then");
    await settle();
    expect([link.count("set_plan_mode"), link.count("prompt")]).toEqual([1, 0]);
    answer({ enabled: false, available: true });
    await switching;
    await sending;
    expect(link.count("prompt")).toBe(1);
    expect(plans()).toBe(false);
    await chat.dispose();
  });

  test("a finished helper takes a message; an omp from before that says when it will", async () => {
    let answer = async (): Promise<unknown> => ({});
    const link = fakeLink({ opens: [opened("t-1")], wake: () => answer() });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    expect(chat.wakesSubagents).toBe(true);
    await chat.wakeSubagent("Reader", "go on");
    const error = "Unknown method: wake_subagent";
    answer = async () => {
      throw new AppFailure({
        code: "invalid_args",
        message: error,
        retryable: false,
        omp: { command: "wake_subagent", error, code: "unknown_method" },
      });
    };
    await expect(chat.wakeSubagent("Reader", "go on")).rejects.toThrow(
      "The chat updates when it is idle",
    );
    await chat.dispose();
  });

  describe("on a server that takes a chat's requests beside its open (host.open-early)", () => {
    test("a listed chat subscribes and asks omp's state before its open answers, and an event heard meanwhile waits for the window", async () => {
      let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
      const link = fakeLink({
        opens: [() => new Promise((done) => (answer = done))],
        openEarly: true,
        windowEntries: [
          {
            type: "message",
            id: "e1",
            parentId: null,
            timestamp: "2026-12-19T00:00:00.000Z",
            message: {
              role: "user",
              content: [{ type: "text", text: "in the file" }],
              timestamp: Date.parse("2026-12-19T00:00:00.000Z"),
            },
          },
        ],
      });
      const chat = new NativeChat(link.client, {
        kind: "existing",
        threadId: "t-1" as never,
        folder: null,
      });
      const opening = chat.open();
      await settle();
      expect(link.count("subscribe")).toBe(1);
      expect(link.count("get_state")).toBe(1);
      // A reply that ends before the window is read: shown after the window, not wiped by it.
      link.event({
        type: "message_end",
        messageId: "m-early",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "said before the window" }],
          timestamp: 1,
        },
      });
      await settle();
      answer({ threadId: "t-1", sessionFile: "/chats/t-1.jsonl" });
      await opening;
      // The file's window first, then what was heard while it was read: the order a subscription after it gave.
      const shown = chat.store.getSnapshot().entries.map((entry) => JSON.stringify(entry));
      expect(shown.findIndex((entry) => entry.includes("in the file"))).toBe(0);
      expect(shown.findIndex((entry) => entry.includes("said before the window"))).toBe(1);
      expect(chat.store.getSnapshot().phase).toBe("live");
      expect(link.count("subscribe")).toBe(1);
      expect(link.unsubscribed).toEqual([false]);
    });

    test("a chat its open finds moved lets the early subscription go and follows the chat's new id", async () => {
      const link = fakeLink({ opens: [opened("t-2")], openEarly: true });
      const chat = new NativeChat(link.client, {
        kind: "existing",
        threadId: "t-1" as never,
        folder: null,
      });
      await chat.open();
      await settle();
      expect(link.count("subscribe")).toBe(2);
      expect(link.unsubscribed).toEqual([true, false]);
      expect(chat.threadId).toBe("t-2" as never);
    });

    test("an older server gets the subscription after the open, as before", async () => {
      let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
      const link = fakeLink({ opens: [() => new Promise((done) => (answer = done))] });
      const chat = new NativeChat(link.client, {
        kind: "existing",
        threadId: "t-1" as never,
        folder: null,
      });
      const opening = chat.open();
      await settle();
      expect(link.count("subscribe")).toBe(0);
      answer({ threadId: "t-1", sessionFile: "/chats/t-1.jsonl" });
      await opening;
      expect(link.count("subscribe")).toBe(1);
    });
  });

  test("a message sent while a new chat still opens waits for it, and goes to the chat it opened", async () => {
    let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
    const link = fakeLink({
      opens: [() => new Promise((done) => (answer = done))],
    });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    const opening = chat.open();
    const sending = chat.send("hello");
    await settle();
    expect(link.count("prompt")).toBe(0);
    answer({ threadId: "t-new", sessionFile: "/chats/t-new.jsonl" });
    await opening;
    await sending;
    expect(link.calls.find((call) => call.what === "prompt")?.args.threadId).toBe("t-new");
  });

  test("a message sent while a new chat's omp still starts shows at once, and still shows once the chat opened", async () => {
    let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
    const link = fakeLink({ opens: [() => new Promise((done) => (answer = done))] });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    const opening = chat.open();
    const sending = chat.send("hello");
    const shown = () => chat.store.getSnapshot().entries.map((entry) => JSON.stringify(entry));
    expect(shown().join()).toContain("hello");
    expect(chat.store.getSnapshot().working).toBe(true);
    // The open reads the new chat's (empty) file: the message stays.
    answer({ threadId: "t-new", sessionFile: "/chats/t-new.jsonl" });
    await opening;
    await sending;
    expect(shown().filter((entry) => entry.includes("hello"))).toHaveLength(1);
  });

  test("Stop calls off a message that waits for its chat to open: it is the box's again, and never goes", async () => {
    let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
    const link = fakeLink({ opens: [() => new Promise((done) => (answer = done))] });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    const opening = chat.open();
    const sending = chat.send("hello").catch((error: unknown) => error);
    const stopped = chat.stop();
    expect(await sending).toBeInstanceOf(TakenBack);
    expect(chat.store.getSnapshot().entries).toHaveLength(0);
    expect(chat.store.getSnapshot().working).toBe(false);
    answer({ threadId: "t-new", sessionFile: "/chats/t-new.jsonl" });
    await opening;
    await stopped.catch(() => undefined);
    await settle();
    expect(link.count("prompt")).toBe(0);
  });

  test("Stop in a new chat that still opens leaves alone what is sent after it", async () => {
    let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
    const link = fakeLink({ opens: [() => new Promise((done) => (answer = done))] });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    const opening = chat.open();
    expect(await chat.stop()).toEqual([]);
    const sending = chat.send("look at the logs");
    answer({ threadId: "t-new", sessionFile: "/chats/t-new.jsonl" });
    await opening;
    await sending;
    await settle();
    expect([link.count("prompt"), link.count("abort_and_restore_queue")]).toEqual([1, 0]);
  });

  test("a message shown early goes again when its send fails, so it is not shown as sent", async () => {
    let fail: (error: Error) => void = () => {};
    const link = fakeLink({ opens: [() => new Promise((_, refuse) => (fail = refuse))] });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    const opening = chat.open().catch(() => undefined);
    const sending = chat.send("hello").catch((error: unknown) => error);
    fail(new Error("no omp"));
    await opening;
    expect(await sending).toBeInstanceOf(Error);
    expect(chat.store.getSnapshot().entries).toHaveLength(0);
    expect(chat.store.getSnapshot().working).toBe(false);
  });

  test("a listed chat reads its file's window while its open is still under way, and reads it once", async () => {
    let answer: () => void = () => {};
    const link = fakeLink({
      opens: [
        () =>
          new Promise((done) => {
            answer = () => done({ threadId: "t-1", sessionFile: "/chats/t-1.jsonl" });
          }),
      ],
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
      sessionFile: "/chats/t-1.jsonl" as never,
    });
    const opening = chat.open();
    await settle();
    // On a slow link the open can take seconds: the window is asked for before it answers.
    expect(link.count("readEntryWindow")).toBe(1);
    answer();
    await opening;
    expect(link.count("readEntryWindow")).toBe(1);
    expect(chat.store.getSnapshot().phase).toBe("live");
  });

  test("an older window asked for while the chat opens is read once the open is through, not beside it", async () => {
    let answer = () => {};
    const link = fakeLink({
      opens: [
        () =>
          new Promise((done) => {
            answer = () => done({ threadId: "t-1", sessionFile: "/chats/t-1.jsonl" });
          }),
      ],
      windowEntries: [
        { type: "message", id: "e1", parentId: null, message: { role: "user", content: "hi" } },
      ],
      windowHasOlder: true,
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
      sessionFile: "/chats/t-1.jsonl" as never,
    });
    const opening = chat.open();
    await settle();
    // The first window showed, and does not fill the screen: the screen asks for the older ones at once.
    const older = chat.loadOlder();
    await settle();
    // The older windows (the 1 KB probe that counts the entries above for the scroll thumb goes beside the open).
    const before = () =>
      link.calls.filter(
        (call) =>
          call.what === "readEntryWindow" &&
          call.args.before !== undefined &&
          (call.args.byteBudget as number) > 1024,
      );
    expect(before()).toHaveLength(0);
    answer();
    await opening;
    await older;
    // The reader's read; the next one ahead of the reader waits for a quiet link.
    expect(before()).toHaveLength(1);
  });

  test("a listed chat whose open names another file reads that file's window", async () => {
    const link = fakeLink({ opens: [opened("t-1")] });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
      sessionFile: "/chats/t-1-before.jsonl" as never,
    });
    await chat.open();
    expect(
      link.calls
        .filter((call) => call.what === "readEntryWindow")
        .map((call) => call.args.sessionFile),
    ).toEqual(["/chats/t-1-before.jsonl", "/chats/t-1.jsonl"]);
  });

  test("an open that fails after the server gave the chat's view lets the view go, and opening again works", async () => {
    const link = fakeLink({ opens: [opened("t-1"), opened("t-1")], windowFailures: 1 });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await expect(chat.open()).rejects.toThrow("closed");
    // The server counts each open: one left held would keep the chat open there after the phone left it.
    expect(link.count("close")).toBe(1);
    await chat.open();
    expect(link.count("open")).toBe(2);
    expect(chat.store.getSnapshot().phase).toBe("live");
  });

  test("a message into a new, empty chat the server lost is sent by the new chat in its place, without an error", async () => {
    keepInMemory();
    const link = fakeLink({
      opens: [opened("t-lost")],
      prompt: async () => {
        throw notFound("Thread t-lost");
      },
    });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    let gone = 0;
    chat.onGone(() => (gone += 1));
    await chat.open();
    await chat.send("are you there?");
    expect(gone).toBe(1);

    // A while later, as after a relaunch (below).
    await new Promise((done) => setTimeout(done, 2));
    const other = fakeLink({ opens: [opened("t-new")] });
    const next = new NativeChat(other.client, { kind: "new", folder: "/work" as never });
    await next.open();
    await next.whenSent();
    expect(texts(next)).toEqual(["are you there?"]);
    expect(other.count("prompt")).toBe(1);
  });

  test("a new chat left while its first message waits for it to open sends it, and the next new chat begins empty", async () => {
    keepInMemory();
    let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
    const link = fakeLink({
      opens: [() => new Promise((done) => (answer = done)), opened("t-next")],
    });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    void chat.open();
    void chat.send("look at the logs");
    await settle();
    const leaving = chat.leaves();
    const next = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    await next.open();
    await next.whenSent();
    expect(texts(next)).toEqual([]);
    answer({ threadId: "t-left", sessionFile: "/chats/t-left.jsonl" });
    await leaving;
    const sent = link.calls.filter(({ what }) => what === "prompt");
    expect(sent.map(({ args }) => args.threadId)).toEqual(["t-left"]);
    expect(await unsentMessages.all()).toEqual({});
    await next.dispose();
  });

  test("a new chat that is open again after a relaunch takes its words along once its message is sent, and the next one begins empty", async () => {
    keepInMemory();
    const target = { kind: "new", folder: "/work" as never } as const;
    const before = new NativeChat(fakeLink({ opens: [opened("t-1")] }).client, target);
    await before.open();
    before.draft.change("hello");
    await settle();

    const link = fakeLink({ opens: [opened("t-1")] });
    const chat = new NativeChat(link.client, { ...target, threadId: "t-1" as never });
    let begun = 0;
    chat.onBegun(() => (begun += 1));
    expect(await chat.draft.load()).toBe("hello");
    await chat.open();
    expect(link.calls.find(({ what }) => what === "open")?.args.threadId).toBe("t-1");
    await chat.send("hello");
    expect(begun).toBe(0);
    const message = { role: "user", content: "hello", timestamp: Date.now() };
    link.event({ type: "agent_start" });
    link.event({ type: "message_end", message, messageId: "m1" });
    chat.draft.change("and one more");
    expect(begun).toBe(1);
    await settle();
    const next = new NativeChat(link.client, target);
    expect(await next.draft.load()).toBe("");
  });

  test("a first message that omp refuses is in the new chat's box again, and still after another chat was looked at", async () => {
    keepInMemory();
    const target = { kind: "new", folder: "/work" as never } as const;
    const refuses = async () => {
      throw new AppFailure({ code: "internal", message: "No model", retryable: false });
    };
    const link = fakeLink({ opens: [opened("t-1")], prompt: refuses });
    const chat = new NativeChat(link.client, target);
    await chat.open();
    await chat.send("hello").catch(() => chat.draft.change("hello"));
    await settle();
    await chat.leaves();
    expect(await new NativeChat(link.client, target).draft.load()).toBe("hello");
  });

  test("words typed before the server answered are in the box of the chat left with them, not in the next new chat's too", async () => {
    keepInMemory();
    const { client } = fakeLink({ opens: [] });
    const left = ChatDraft.forNewChat(client, "phone");
    left.keepFor("t-1" as never);
    await left.rewriteHere(() => "typed on a slow line");
    left.leaveNewChatKey();
    expect(await ChatDraft.forNewChat(client, "phone").load()).toBe("");
    expect(await new ChatDraft(client, "t-1" as never).load()).toBe("typed on a slow line");
  });

  test("a refused first message is in the new chat's box again when its chat's file has the line of its model", async () => {
    keepInMemory();
    const target = { kind: "new", folder: "/work" as never } as const;
    const link = fakeLink({
      opens: [opened("t-1")],
      prompt: async () => {
        throw new AppFailure({ code: "internal", message: "No model", retryable: false });
      },
    });
    const chat = new NativeChat(link.client, target);
    await chat.open();
    await chat.send("hello").catch(() => chat.draft.change("hello"));
    chat.store.setWindow([MODEL_LINE], false, true);
    await settle();
    await chat.leaves();
    expect(await new NativeChat(link.client, target).draft.load()).toBe("hello");
  });

  test("a first message stopped before its turn is in the new chat's box again, though the chat was left before the answer", async () => {
    keepInMemory();
    const target = { kind: "new", folder: "/work" as never } as const;
    const stop = Promise.withResolvers<unknown>();
    const link = fakeLink({
      opens: [opened("t-1")],
      answers: { abort_and_restore_queue: () => stop.promise },
    });
    const chat = new NativeChat(link.client, target);
    await chat.open();
    await chat.send("hello");
    void chat.stop();
    const leaving = chat.leaves();
    await settle();
    link.event({ type: "prompt_result", agentInvoked: false, status: "aborted" });
    stop.resolve({ steering: [], followUp: [] });
    await leaving;
    await settle();
    expect(await new NativeChat(link.client, target).draft.load()).toBe("hello");
  });

  test("what is put in the next new chat's box stays there when the message a Stop was meant for had begun its chat", async () => {
    keepInMemory();
    const target = { kind: "new", folder: "/work" as never } as const;
    const stop = Promise.withResolvers<unknown>();
    const link = fakeLink({
      opens: [opened("t-1")],
      answers: { abort_and_restore_queue: () => stop.promise },
    });
    const chat = new NativeChat(link.client, target);
    await chat.open();
    await chat.send("hello");
    void chat.stop();
    chat.draft.change("typed behind it");
    const leaving = chat.leaves();
    await settle();
    const next = new NativeChat(link.client, target);
    expect(await next.draft.load()).toBe("typed behind it");
    next.draft.change("typed behind it, and more");
    const file = { kind: "file", name: "a.txt" } as never;
    boxAttachments.change(next.box, () => [file]);
    await settle();
    const message = { role: "user", content: "hello", timestamp: Date.now() };
    link.event({ type: "message_end", message, messageId: "m1" });
    stop.resolve({ steering: [], followUp: [] });
    await leaving;
    await settle();
    expect(boxAttachments.of(next.box)).toEqual([file]);
    await next.leaves();
    const again = new NativeChat(link.client, target);
    expect(await again.draft.load()).toBe("typed behind it, and more");
    expect(await new ChatDraft(link.client, "t-1" as never).load()).toBe("");
    boxAttachments.change(again.box, () => []);
  });

  test("a chat left before its Stop was answered lets go of it once it is open again: a message came back twice", async () => {
    keepInMemory();
    const target = { kind: "existing", threadId: "t-1" as never, folder: null } as const;
    const link = fakeLink({
      opens: [opened("t-1")],
      answers: { abort_and_restore_queue: () => new Promise(() => {}) },
    });
    const chat = new NativeChat(link.client, target);
    await chat.open();
    await chat.send("hello");
    void chat.stop();
    let isLeft = false;
    const leaving = chat.leaves().then(() => (isLeft = true));
    await settle();
    expect(isLeft).toBe(false);
    const again = new NativeChat(link.client, target);
    await again.open();
    await leaving;
    await again.dispose();
  });

  test("a new chat left while its message is on its way keeps the words in its box, which the next one has not", async () => {
    keepInMemory();
    const target = { kind: "new", folder: "/work" as never } as const;
    const link = fakeLink({ opens: [opened("t-1")], prompt: () => new Promise(() => {}) });
    const chat = new NativeChat(link.client, target);
    await chat.open();
    void chat.send("look at the logs");
    chat.draft.change("and one more");
    await settle();
    await chat.leaves();
    await settle();
    expect(await new NativeChat(link.client, target).draft.load()).toBe("");
    const again = { kind: "existing", threadId: "t-1" as never, folder: null } as const;
    expect(await new NativeChat(link.client, again).draft.load()).toBe("and one more");
  });

  test("a message sent into a new chat that is left before it opened is kept for one begun anew", async () => {
    keepInMemory();
    let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
    const link = fakeLink({ opens: [() => new Promise((done) => (answer = done))] });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    const opening = chat.open();
    void chat.send("look at the logs");
    await settle();
    await chat.dispose();
    answer({ threadId: "t-left", sessionFile: "/chats/t-left.jsonl" });
    await opening;
    // With nothing in it, the chat goes from the server with its last view.
    expect(
      link.calls.filter(({ what }) => what === "close").map(({ args }) => args.threadId),
    ).toEqual(["t-left"]);
    expect(link.count("prompt")).toBe(0);
    expect(Object.keys(await unsentMessages.all())).toEqual(["new-chat:phone"]);
    await new Promise((done) => setTimeout(done, 2));
    const other = fakeLink({ opens: [opened("t-new")] });
    const next = new NativeChat(other.client, { kind: "new", folder: "/work" as never });
    await next.open();
    await next.whenSent();
    expect(texts(next)).toEqual(["look at the logs"]);
    expect(other.count("prompt")).toBe(1);
  });

  test("a message into a listed chat shows from the press on, before the server has it, and goes on after a relaunch", async () => {
    keepInMemory();
    const listed = { kind: "existing", threadId: "t-1" as never, folder: null } as const;
    const link = fakeLink({ opens: [opened("t-1")], prompt: () => new Promise(() => {}) });
    const chat = new NativeChat(link.client, listed);
    await chat.open();
    void chat.send("hello");
    expect(texts(chat)).toEqual(["hello"]);
    await settle();

    // iOS ended the app before the server's answer: the next run has it on its way again. (A while later: what it shows
    // from the same millisecond on it takes for left by the run before.)
    await new Promise((done) => setTimeout(done, 2));
    const again = fakeLink({ opens: [opened("t-1")] });
    const next = new NativeChat(again.client, listed);
    await next.open();
    await next.whenSent();
    expect(texts(next)).toEqual(["hello"]);
    expect(again.count("prompt")).toBe(1);
  });

  test("a new, empty chat the server lost while the link was down is reported gone when the link is back", async () => {
    const link = fakeLink({
      opens: [
        opened("t-lost"),
        async () => {
          throw notFound("Thread t-lost");
        },
      ],
    });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    let gone = 0;
    chat.onGone(() => (gone += 1));
    await chat.open();
    link.linkDrops();
    link.linkBack();
    await settle();
    await settle();
    expect(gone).toBe(1);
  });

  test("a way back that the server refuses over a working link is told, and Retry takes up the same chat", async () => {
    const refusal = new AppFailure({
      code: "unavailable",
      message: "This chat needs a newer version.",
      retryable: false,
    });
    const link = fakeLink({
      opens: [
        opened("t-1"),
        async () => {
          throw new LinkLost("The connection to the server was closed");
        },
        async () => {
          throw refusal;
        },
        opened("t-1"),
      ],
      windowEntries: [
        { type: "message", id: "m1", parentId: null, message: { role: "user", content: "hello" } },
      ],
    });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    const told: unknown[] = [];
    chat.onRefused((why) => told.push(why));
    await chat.open();
    // The link that came back goes again at once: its next return asks again.
    link.linkDrops();
    link.linkBack();
    await settle();
    expect(told).toEqual([]);
    link.linkDrops();
    link.linkBack();
    await settle();
    await settle();
    expect(told).toEqual([refusal]);
    // Nothing is asked of a chat that is not open, however often the link comes back.
    link.spareTakesOver();
    await settle();
    expect(link.count("open")).toBe(3);

    await chat.open();
    expect(link.calls.filter(({ what }) => what === "open").at(-1)?.args).toEqual({
      threadId: "t-1",
    });
    expect(texts(chat)).toEqual(["hello"]);
    expect(chat.store.getSnapshot().phase).toBe("live");
    await chat.dispose();
  });

  test("a message queued while a chat in a long reply opens, which was told to nobody, stands in the queue", async () => {
    let followUp: string[] = [];
    const link = fakeLink({
      opens: [opened("t-1")],
      answers: { get_state: async () => ({ ...IDLE, queuedMessages: { steering: [], followUp } }) },
      historyGone: async () => {
        await settle();
        followUp = ["and then the logs"];
      },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    await settle();
    expect(chat.store.getSnapshot().queue.followUp).toEqual(["and then the logs"]);
    await chat.dispose();
  });

  test("another model or thinking level is read from the chat's file as it is chosen", async () => {
    const entry = (id: string, value: object) => ({
      id,
      parentId: null,
      timestamp: new Date(1_000).toISOString(),
      ...value,
    });
    const said = { role: "user", content: "hello", timestamp: 1_000 };
    const windowEntries: unknown[] = [entry("e1", { type: "message", message: said })];
    const link = fakeLink({ opens: [opened("t-1")], windowEntries: windowEntries as never });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    for (const [at, event] of [
      { type: "thinking_level_changed", thinkingLevel: "low" },
      { type: "model_changed" },
      { type: "config_update" },
      { type: "agent_start" },
      // A summary made within the turn.
      { type: "auto_compaction_end", aborted: false },
    ].entries()) {
      if (event.type === "agent_start") {
        link.event(event);
        continue;
      }
      const id = `c${at}`;
      windowEntries.push(entry(id, { type: "thinking_level_change", thinkingLevel: "low" }));
      link.event(event);
      await settle();
      expect(chat.store.getSnapshot().entries.at(-1)?.id).toBe(id);
    }
    await chat.dispose();
  });

  test("a spare that takes the link's place without a drop has the chat held again", async () => {
    const link = fakeLink({ opens: [opened("t1")] });
    const chat = new NativeChat(link.client, { kind: "new", folder: "/work" as never });
    await chat.open();
    expect(link.count("open")).toBe(1);
    link.spareTakesOver();
    await settle();
    expect(link.count("open")).toBe(2);
    await chat.dispose();
  });

  test("a resync of this chat's stream reads its file and state again; another chat's resync does not", async () => {
    const link = fakeLink({ opens: [opened("t-1")] });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    const windows = link.count("readEntryWindow");
    const states = link.count("get_state");
    link.resync({ reason: "gap", stream: "A0.chatSession/event/t-other" } as never);
    await settle();
    expect([link.count("readEntryWindow"), link.count("get_state")]).toEqual([windows, states]);
    link.resync({ reason: "gap", stream: "A0.chatSession/event/t-1" } as never);
    await settle();
    expect([link.count("readEntryWindow"), link.count("get_state")]).toEqual([
      windows + 1,
      states + 1,
    ]);
  });

  test("many gaps heard at once, as when iOS froze the app over a busy chat, are read again together", async () => {
    const link = fakeLink({ opens: [opened("t-1")] });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    const reads = () => ["readEntryWindow", "get_state", "live_events"].map(link.count);
    const before = reads();
    for (let gap = 0; gap < 56; gap += 1)
      link.resync({ reason: "gap", stream: "A0.chatSession/event/t-1" } as never);
    await settle();
    await settle();
    // Once at the first, once more for all that came while that was on its way.
    expect(reads()).toEqual(before.map((count) => count + 2));
    await chat.dispose();
  });

  describe("questions omp asks while the phone is away", () => {
    const listed = { kind: "existing", threadId: "t-1" as never, folder: null } as const;
    const shown = (chat: NativeChat) => chat.store.getSnapshot().requests.map(({ id }) => id);
    const away: [string, (link: ReturnType<typeof fakeLink>) => void][] = [
      [
        "the link dropped",
        (link) => {
          link.linkDrops();
          link.linkBack();
        },
      ],
      [
        "events were lost",
        (link) => link.resync({ reason: "gap", stream: "A0.chatSession/event/t-1" } as never),
      ],
    ];
    for (const [how, returns] of away)
      test(`${how}: a question asked meanwhile shows, one answered elsewhere goes`, async () => {
        const waiting = { ids: ["q-1"] };
        const link = fakeLink({ opens: [opened("t-1")], waiting });
        const chat = new NativeChat(link.client, listed);
        await chat.open();
        await settle();
        expect(shown(chat)).toEqual(["q-1"]);
        const modes = [link.count("get_plan_mode"), link.count("goal")];
        waiting.ids = ["q-2"];
        returns(link);
        await settle();
        await settle();
        expect(shown(chat)).toEqual(["q-2"]);
        expect([link.count("get_plan_mode"), link.count("goal")]).toEqual(
          modes.map((count) => count + 1),
        );
        await chat.dispose();
      });

    test("an answer nothing waits for any more takes its card away", async () => {
      const waiting = { ids: ["q-1", "q-2"] };
      const link = fakeLink({ opens: [opened("t-1")], waiting });
      const chat = new NativeChat(link.client, listed);
      await chat.open();
      await settle();
      waiting.ids = ["q-2"];
      await chat.answer("q-1", { kind: "answered" } as never);
      expect(shown(chat)).toEqual(["q-2"]);
      expect(chat.store.getSnapshot().toast?.text).toContain("no longer needs an answer");
      await chat.dispose();
    });
  });

  test("a link that comes back without the stream's history reads the file and state once, not once for each word of it", async () => {
    const link = fakeLink({ opens: [opened("t-1")] });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    const reads = () =>
      [link.count("readEntryWindow"), link.count("get_state"), link.count("live_events")] as const;
    const [windows, states, live] = reads();
    const lost = { reason: "gap", stream: "A0.chatSession/event/t-1" } as never;
    link.linkDrops();
    link.linkBack();
    // The stream's answer comes while the chat's view is being taken back.
    link.resync(lost);
    await settle();
    await settle();
    expect(reads()).toEqual([windows + 1, states + 1, live + 1]);
    // A gap found later on the same link is read as ever.
    link.resync(lost);
    await settle();
    expect(reads()).toEqual([windows + 2, states + 2, live + 2]);
  });

  test("Edit reads the chat from the message it went back to, returns its text, and a new turn reads from the end again", async () => {
    const link = fakeLink({
      opens: [opened("t-1")],
      navigate: { cancelled: false, leafId: "e-2", editorText: "my message", editorImages: [] },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    expect(await chat.rewind("e-3")).toEqual({ text: "my message", images: [] });
    expect(link.windowLeaves().at(-1)).toBe("e-2");
    // The message sent from there starts a turn written on from the branch's end: its end reads the file's end.
    link.event({ type: "agent_start" });
    link.event({ type: "agent_end", messages: [] });
    await settle();
    expect(link.windowLeaves().at(-1)).toBeUndefined();
  });

  test("a read of the file asked for before an Edit of the first message does not bring the messages back", async () => {
    let answer = (): void => undefined;
    let waits: Promise<void> | undefined;
    const link = fakeLink({
      opens: [opened("t-1")],
      windowEntries: [
        { type: "message", id: "e1", parentId: null, message: { role: "user", content: "hi" } },
      ],
      windowsWait: () => waits ?? Promise.resolve(),
      navigate: { cancelled: false, leafId: null, editorText: "hi", editorImages: [] },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    await settle();
    expect(texts(chat)).toEqual(["hi"]);
    waits = new Promise((done) => {
      answer = done;
    });
    link.resync({ reason: "gap", stream: "A0.chatSession/event/t-1" } as never);
    await settle();
    await chat.rewind("e1");
    answer();
    await settle();
    expect(texts(chat)).toEqual([]);
    await chat.dispose();
  });

  test("Edit gives the message back when the link drops before the answer", async () => {
    const answer = { cancelled: false, leafId: "e1", editorText: "the words", editorImages: [] };
    const link = fakeLink({
      opens: [opened("t1")],
      answerLost: { navigate_tree: { done: answer, nothing: { cancelled: true } } },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t1" as never,
      folder: null,
    });
    await chat.open();
    expect(await chat.rewind("e2")).toEqual({ text: "the words", images: [] });
    await chat.dispose();
  });

  test("a queued message taken back comes back when the link drops before the answer", async () => {
    const link = fakeLink({
      opens: [opened("t1")],
      answerLost: {
        remove_queued_message: {
          done: { removed: true, text: "wait for me" },
          nothing: { removed: false },
        },
      },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t1" as never,
      folder: null,
    });
    await chat.open();
    expect(await chat.takeQueued("wait for me", "steering")).toEqual({
      text: "wait for me",
      images: [],
    });
    await chat.dispose();
  });

  test("an Edit made in another window moves this chat to where omp continues", async () => {
    const link = fakeLink({ opens: [opened("t-1")] });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    link.event({ type: "leaf_changed", leafId: "e-7", atEnd: false });
    await settle();
    expect(link.windowLeaves().at(-1)).toBe("e-7");
    expect(chat.store.getSnapshot().phase).toBe("live");
  });

  test("Edit gives the message's words back once it is gone from the chat, also when omp told of the move before its answer", async () => {
    const said = (id: string) => ({
      type: "message",
      id,
      parentId: null,
      message: { role: "user", content: id },
    });
    const windowEntries = [said("e1"), said("e2")];
    let windows: Promise<void> | undefined;
    let answer = (_: unknown): void => undefined;
    const link = fakeLink({
      opens: [opened("t-1")],
      windowEntries,
      windowsWait: () => windows ?? Promise.resolve(),
      answers: { navigate_tree: () => new Promise((done) => (answer = done)) },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    await settle();
    const entries = () => chat.store.getSnapshot().entries.length;
    const edit = chat.rewind("e2");
    await settle();
    let read = (): void => undefined;
    windows = new Promise((done) => (read = done));
    windowEntries.pop();
    link.event({ type: "leaf_changed", leafId: "e1", atEnd: false });
    answer({ cancelled: false, leafId: "e1", editorText: "the words" });
    const shown = edit.then(entries);
    await settle();
    expect(entries()).toBe(2);
    read();
    expect(await shown).toBe(1);
    expect((await edit)?.text).toBe("the words");
    await chat.dispose();
  });

  describe("after an Edit, the chat goes on", () => {
    const edited = async (
      over: { readonly answers?: Record<string, () => Promise<unknown>> } = {},
    ) => {
      const navigate = { cancelled: false, leafId: "e1", editorText: "the words" };
      const said = { role: "user", content: "hi" };
      const link = fakeLink({
        opens: [opened("t-1")],
        windowEntries: [{ type: "message", id: "e1", parentId: null, message: said }],
        navigate,
        ...over,
      });
      const chat = new NativeChat(link.client, {
        kind: "existing",
        threadId: "t-1" as never,
        folder: null,
      });
      await chat.open();
      await settle();
      return { link, chat, navigate };
    };

    test("with a summary made since", async () => {
      const { link, chat } = await edited();
      await chat.rewind("e2");
      expect(link.windowLeaves().at(-1)).toBe("e1");
      link.event({ type: "auto_compaction_end", action: "context-full", result: {} });
      await settle();
      expect(link.windowLeaves().at(-1)).toBeUndefined();
      await chat.dispose();
    });

    test("from where it went back to, though a model was picked just before", async () => {
      const { link, chat } = await edited();
      link.event({ type: "model_changed" });
      link.event({ type: "leaf_changed", leafId: "e1", atEnd: false });
      await settle();
      expect(link.windowLeaves().at(-1)).toBe("e1");
      await chat.dispose();
    });

    test("with a turn that began before the answer to the Edit was here, or to the state asked before", async () => {
      const answers: Record<string, () => Promise<unknown>> = {};
      const { link, chat, navigate } = await edited({ answers });
      const late: (() => void)[] = [];
      const wait = (value: unknown) => () => new Promise((done) => late.push(() => done(value)));
      answers.navigate_tree = wait(navigate);
      answers.get_state = wait({ ...IDLE, leafId: "e1", leafAtEnd: false });
      const edit = chat.rewind("e2");
      link.event({ type: "model_changed" });
      await settle();
      link.event({ type: "leaf_changed", leafId: "e1", atEnd: false });
      link.event({ type: "agent_start" });
      for (const answer of late) answer();
      expect((await edit)?.text).toBe("the words");
      await settle();
      expect(link.windowLeaves().at(-1)).toBeUndefined();
      await chat.dispose();
    });
  });

  test("a message sent as the chat opens, after an Edit, does not stand under what the Edit took out", async () => {
    const row = (id: string, content: string) => ({
      type: "message",
      id,
      parentId: null,
      message: { role: "user", content, timestamp: 1 },
    });
    const windowEntries = [row("e1", "first"), row("e2", "taken out")];
    const answers: Record<string, () => Promise<unknown>> = {};
    const link = fakeLink({ opens: [opened("t-1")], windowEntries, answers });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    await settle();
    let answer = (): void => undefined;
    answers.get_state = () =>
      new Promise((done) => {
        answer = () => done({ ...IDLE, leafId: "e1", leafAtEnd: false });
      });
    link.event({ type: "model_changed" });
    await settle();
    link.event({ type: "agent_start" });
    const message = { role: "user", content: "anew", timestamp: 5 };
    link.event({ type: "message_end", message, messageId: "m1" });
    windowEntries.pop();
    answer();
    await settle();
    expect(link.windowLeaves()).toContain("e1");
    const shown = chat.store.getSnapshot()
      .entries as unknown as readonly (typeof windowEntries)[0][];
    expect(shown.map((entry) => entry.message.content)).toEqual(["first", "anew"]);
    await chat.dispose();
  });

  test("omp cancelling the Edit leaves the chat where it was", async () => {
    const link = fakeLink({ opens: [opened("t-1")], navigate: { cancelled: true } });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    const reads = link.count("readEntryWindow");
    expect(await chat.rewind("e-3")).toBeNull();
    expect(link.count("readEntryWindow")).toBe(reads);
  });

  test("a chat stopped by a usage limit says when it continues by itself, and follows the server's changes", async () => {
    const at = Date.parse("2026-12-02T09:30:00Z");
    const link = fakeLink({
      opens: [opened("t-1")],
      continuing: [
        { id: "t-other", continuesAt: at + 5 },
        { id: "t-1", continuesAt: at },
      ],
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: "/work" as never,
    });
    await chat.open();
    await settle();
    expect(chat.store.getSnapshot().continuesAt).toBe(at);
    link.continueChanged("t-other", null);
    expect(chat.store.getSnapshot().continuesAt).toBe(at);
    // "Don't continue" (here or on another device): the strip offers Retry again.
    link.continueChanged("t-1", null);
    expect(chat.store.getSnapshot().continuesAt).toBeNull();
  });

  test("a limit reached while the phone was away shows with its time once the link is back", async () => {
    const at = Date.parse("2026-12-02T09:30:00Z");
    const continuing: { id: string; continuesAt: number }[] = [];
    const paused: { id: string; percent: number; hold: null }[] = [];
    const link = fakeLink({ opens: [opened("t-1")], continuing, paused });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: "/work" as never,
    });
    await chat.open();
    await settle();
    expect(chat.store.getSnapshot()).toMatchObject({ continuesAt: null, usagePause: null });
    continuing.push({ id: "t-1", continuesAt: at });
    paused.push({ id: "t-1", percent: 90, hold: null });
    link.outageOver();
    await settle();
    expect(chat.store.getSnapshot()).toMatchObject({
      continuesAt: at,
      usagePause: { percent: 90, hold: null },
    });
    await chat.dispose();
  });

  test("a side question's answer streams into its topic and stays out of the chat", async () => {
    const link = fakeLink({ opens: [opened("t-1")] });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    chat.btw.setRecords([
      { id: "b-1", question: "why?", answer: "", status: "running", createdAt: 1, updatedAt: 1 },
    ] as never);
    const before = chat.store.getSnapshot();
    link.event({ type: "btw_delta", recordId: "b-1", delta: "Because " });
    link.event({ type: "btw_delta", recordId: "b-1", delta: "of it." });
    expect(chat.btw.getSnapshot().records?.[0]?.answer).toBe("Because of it.");
    expect(chat.store.getSnapshot()).toBe(before);
  });

  test("an opened step that came light reads its command and output from their own entries, once each, and an unknown one reads nothing", async () => {
    const call = (command: string) => ({
      type: "message",
      id: "e-call",
      message: {
        role: "assistant",
        timestamp: 1,
        content: [
          { type: "thinking", thinking: "let me look" },
          { type: "toolCall", id: "call-1", name: "bash", arguments: { command } },
        ],
      },
    });
    const result = (text: string) => ({
      type: "message",
      id: "e-result",
      message: {
        role: "toolResult",
        toolCallId: "call-1",
        toolName: "bash",
        content: [{ type: "text", text }],
        timestamp: 2,
      },
    });
    const command = `cat ${"x".repeat(400)}`;
    const link = fakeLink({
      opens: [opened("t-1")],
      windowEntries: [lightEntry(call(command)), lightEntry(result("all of it"))],
      wholeEntries: { "e-call": call(command), "e-result": result("all of it") },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();

    // As the window brought it: no output, and the command's start only.
    expect(JSON.stringify(chat.store.getSnapshot().entries)).not.toContain("all of it");
    expect(JSON.stringify(chat.store.getSnapshot().entries)).not.toContain(command);
    for (const _again of [1, 2]) {
      expect(await chat.wholeStep.args("call-1")).toEqual({ command });
      expect((await chat.wholeStep.result("call-1"))?.content).toEqual([
        { type: "text", text: "all of it" },
      ]);
    }
    expect(
      link.calls.filter((each) => each.what === "readEntryOutput").map((each) => each.args),
    ).toEqual([
      { sessionFile: "/chats/t-1.jsonl", entryId: "e-call" },
      { sessionFile: "/chats/t-1.jsonl", entryId: "e-result" },
    ]);
    expect(await chat.wholeStep.result("call-unknown")).toBeUndefined();
    expect(await chat.wholeStep.args("call-unknown")).toBeUndefined();
    expect(link.count("readEntryOutput")).toBe(2);
  });

  test("a result that came light while the reply still runs is read by its call, once", async () => {
    const message = {
      role: "toolResult",
      toolCallId: "call-7",
      toolName: "bash",
      content: [{ type: "text", text: "all of it" }],
      timestamp: 7,
    };
    const link = fakeLink({
      opens: [opened("t-1")],
      wholeEntries: { "call-7": { type: "message", id: "e-7", message } },
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    await chat.open();
    link.event({ type: "agent_start" });
    const light = lightEntry({ type: "message", id: "e-7", message }).message;
    link.event({ type: "message_end", messageId: "m-7", message: light });
    expect(JSON.stringify(chat.store.getSnapshot().entries)).not.toContain("all of it");
    for (const _again of [1, 2])
      expect((await chat.wholeStep.result("call-7"))?.content).toEqual(message.content);
    expect(
      link.calls.filter((each) => each.what === "readEntryOutput").map((each) => each.args),
    ).toEqual([{ sessionFile: "/chats/t-1.jsonl", toolCallId: "call-7" }]);
  });
});

describe("a chat that another program than omp runs", () => {
  const ECHO = { id: "echo", name: "Echo", version: "1", methods: ["set_thinking_level"] };
  const LACKED = [
    "set_ask_dialog",
    "set_form_dialog",
    "get_plan_mode",
    "goal",
    "get_subagents",
    "get_role_models",
    "get_available_commands",
    "extension_completions",
  ];
  /** The answer to an open that asked whose chat it is. */
  const echoed = (threadId: string) => async () => ({
    ...(await opened(threadId)()),
    harness: "echo",
    methods: ["set_thinking_level"],
  });
  const opens = (link: ReturnType<typeof fakeLink>) =>
    link.calls.filter(({ what }) => what === "open").map(({ args }) => args);

  test("named by a list, it offers nothing its program lacks from the start and asks for none of it", async () => {
    noteHarnesses([{ id: "t-1", harness: "echo" }]);
    const link = fakeLink({ opens: [echoed("t-1")], openEarly: true, harnesses: [ECHO] });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: "/work" as never,
    });
    expect(["thinking", "plan", "roles", "secrets"].map((each) => chat.can(each as never))).toEqual(
      [true, false, false, false],
    );
    await chat.open();
    await settle();
    await chat.refreshRoles();
    expect([await chat.commands(), await chat.extensionCompletions("@a", 2)]).toEqual([[], []]);
    expect(LACKED.filter((method) => link.count(method) > 0)).toEqual([]);
    expect(opens(link)).toEqual([{ threadId: "t-1", harnesses: true }]);
    noteHarnesses([{ id: "t-1" }]);
  });

  test("opened by its id alone, it is omp's until its open says whose it is", async () => {
    const link = fakeLink({ opens: [echoed("t-9")], harnesses: [ECHO] });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-9" as never,
      folder: "/work" as never,
    });
    expect([chat.harness, chat.can("plan")]).toEqual([undefined, true]);
    await chat.open();
    expect([chat.harness, chat.can("plan")]).toEqual(["echo", false]);
    expect(link.count("get_plan_mode")).toBe(0);
    noteHarnesses([{ id: "t-9" }]);
  });

  test("a new one in a lost one's place begins on the same program; a server of omp alone is asked as before", async () => {
    const link = fakeLink({ opens: [echoed("t-new")], harnesses: [ECHO] });
    const folder = "/work" as never;
    await new NativeChat(link.client, { kind: "new", folder, harness: "echo" }).open();
    expect(opens(link)).toEqual([
      { folderPath: "/work", start: "new", harness: "echo", harnesses: true },
    ]);
    noteHarnesses([{ id: "t-new" }]);

    const omps = fakeLink({ opens: [opened("t-omp")] });
    const chat = new NativeChat(omps.client, { kind: "new", folder });
    await chat.open();
    await settle();
    expect(opens(omps)).toEqual([{ folderPath: "/work", start: "new" }]);
    expect(omps.count("get_plan_mode")).toBe(1);
    expect(chat.can("secrets")).toBe(true);
  });

  test("the first words of one, not sent yet as the app was closed, are sent on its program alone, which was chosen for them", async () => {
    keepInMemory();
    const folder = "/work" as never;
    chooseProgram("phone", "echo");
    const closed = fakeLink({ opens: [() => new Promise(() => {})], harnesses: [ECHO] });
    const chat = new NativeChat(closed.client, { kind: "new", folder, harness: "echo" });
    void chat.open().catch(() => undefined);
    chat.send("hello").catch(() => undefined);
    await settle();
    await chat.dispose();

    const omps = fakeLink({ opens: [opened("t-omp")], harnesses: [ECHO] });
    const wrong = new NativeChat(omps.client, { kind: "new", folder });
    const wanted: string[] = [];
    wrong.onRunOn((program) => wanted.push(program));
    await wrong.open();
    await wrong.whenSent();
    expect([wanted, omps.count("prompt"), programChosen("phone")]).toEqual([["echo"], 0, "echo"]);
    await wrong.dispose();

    const link = fakeLink({ opens: [echoed("t-said")], harnesses: [ECHO] });
    const right = new NativeChat(link.client, { kind: "new", folder, harness: "echo" });
    expect(right.programOpen).toBe(true);
    await right.open();
    await right.whenSent();
    expect([texts(right), link.count("prompt")]).toEqual([["hello"], 1]);
    // Stopped before its turn, that message is in the new chat's box again, for the same program, and another one can be
    // chosen; once it is said the chat stays there, and the next new chat begins on the standard one.
    expect([right.programOpen, programChosen("phone")]).toEqual([true, "echo"]);
    const message = { role: "user", content: "hello", timestamp: Date.now() };
    link.event({ type: "message_end", message, messageId: "m1" });
    expect([right.programOpen, programChosen("phone")]).toEqual([false, undefined]);
    noteHarnesses([{ id: "t-said" }]);
  });
});

describe("a chat kept on the phone", () => {
  const said = (id: string, text: string, at: string) => ({
    type: "message",
    id,
    parentId: null,
    timestamp: at,
    message: { role: "user", content: [{ type: "text", text }], timestamp: Date.parse(at) },
  });
  const texts = (chat: NativeChat) =>
    chat.store
      .getSnapshot()
      .entries.map((entry) => JSON.stringify(entry))
      .filter((entry) => entry.includes('"text"'));

  /** An in-memory keeper with one chat's window kept. */
  function keeper(kept: Record<string, unknown>[] | null) {
    const saved: { threadId: string; entries: unknown[] }[] = [];
    return {
      saved,
      window: (threadId: string) =>
        kept === null || threadId !== "t-1"
          ? null
          : { window: { entries: kept, hasOlder: false, oldestId: "e1" }, at: null },
      keepShown: (threadId: string, window: { entries: readonly unknown[] }) => {
        saved.push({ threadId, entries: [...window.entries] });
      },
      history: () => ({ before: () => null }),
      newest: () => null,
      left: () => null,
      keepLeft: () => undefined,
    };
  }

  test("its kept messages show before the open answers, and the server's window replaces them", async () => {
    let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
    const link = fakeLink({
      opens: [() => new Promise((done) => (answer = done))],
      windowEntries: [
        said("e1", "first", "2026-12-19T00:00:00.000Z"),
        said("e2", "newer", "2026-12-19T00:01:00.000Z"),
      ],
    });
    const keep = keeper([said("e1", "first", "2026-12-19T00:00:00.000Z")]);
    const chat = new NativeChat(
      link.client,
      { kind: "existing", threadId: "t-1" as never, folder: null },
      keep as never,
    );
    const opening = chat.open();
    expect(texts(chat).join()).toContain("first");
    expect(link.count("readEntryWindow")).toBe(0);

    answer({ threadId: "t-1", sessionFile: "/chats/t-1.jsonl" });
    await opening;
    const shown = texts(chat);
    expect(shown.filter((entry) => entry.includes("first"))).toHaveLength(1);
    expect(shown.join()).toContain("newer");
    expect(keep.saved.map((each) => [each.threadId, each.entries.length])).toEqual([["t-1", 2]]);
  });

  describe("and iOS ended the app", () => {
    const SERVER = "https://server.example";
    const target = { kind: "existing", threadId: "t-1" as never, folder: null } as const;
    const file = [said("e1", "first", "2026-12-19T00:00:00.000Z")];
    const never = () => new Promise<never>(() => {});
    /** What the chat shows of its messages, the reply being written last. */
    const lines = (chat: NativeChat): string[] => {
      const { entries, stream } = chat.store.getSnapshot();
      const messages = [...entries.map((each) => (each as { message?: unknown }).message), stream];
      return messages.flatMap((message) => {
        const { content } = (message ?? {}) as { content?: string | { text?: string }[] };
        if (content === undefined) return [];
        return [typeof content === "string" ? content : content.map((part) => part.text).join("")];
      });
    };
    /** The next launch: the phone's files are all there is. */
    const relaunched = (link: ReturnType<typeof fakeLink>) => {
      forgetLoadedChatCache();
      forgetLoadedHistory();
      return new NativeChat(link.client, target, chatCache(SERVER));
    };
    /** A chat open on the phone, with `file` read, in which "And now?" was sent and is being answered. */
    const answering = async () => {
      files.clear();
      forgetLoadedChatCache();
      forgetLoadedHistory();
      keepInMemory();
      const link = fakeLink({ opens: [opened("t-1")], windowEntries: file });
      const chat = new NativeChat(link.client, target, chatCache(SERVER));
      await chat.open();
      await chat.send("And now?");
      return { link, chat };
    };

    test("a message the server had is there at the next launch before anything is answered, and once after", async () => {
      // Not even told that the app leaves the front: it is kept as the server has it.
      await answering();
      let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
      const now = Date.now();
      const next = fakeLink({
        opens: [() => new Promise((done) => (answer = done))],
        windowEntries: [
          ...file,
          said("e2", "And now?", new Date(now + 40).toISOString()),
          {
            type: "message",
            id: "e3",
            message: {
              role: "assistant",
              content: [{ type: "text", text: "Now." }],
              timestamp: now,
            },
          },
        ],
      });
      const chat = relaunched(next);
      const opening = chat.open();
      expect(lines(chat)).toEqual(["first", "And now?"]);
      expect(chat.store.getSnapshot().working).toBe(true);
      answer({ threadId: "t-1", sessionFile: "/chats/t-1.jsonl" });
      await opening;
      await settle();
      expect(lines(chat)).toEqual(["first", "And now?", "Now."]);
      expect(chat.store.getSnapshot().working).toBe(false);
      // Only shown: it was not sent again. The file has all of it now, so nothing is left beside it.
      expect(next.count("prompt")).toBe(0);
      await chat.dispose();
      expect([...files.keys()].filter((name) => name.includes("~left"))).toEqual([]);
    });

    test("the reply is there as far as it was written when the app left the front, not kept with each word", async () => {
      const { link, chat } = await answering();
      const leftFile = () =>
        [...files].filter(([name]) => name.includes("~left")).map(([, content]) => content)[0];
      const sent = leftFile();
      const reply = {
        role: "assistant",
        content: [{ type: "text", text: "" }],
        timestamp: Date.now(),
      };
      link.event({ type: "agent_start" });
      link.event({ type: "message_start", messageId: "m", message: reply });
      link.event({
        type: "message_update",
        messageId: "m",
        message: { role: "assistant" },
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "Now it is" },
      });
      expect(leftFile()).toBe(sent as string);
      chat.keepAsLeft();
      const again = relaunched(fakeLink({ opens: [never] }));
      expect(lines(again)).toEqual(["first", "And now?", "Now it is"]);
      // Ended again before the server answered.
      const kept = leftFile();
      again.keepAsLeft();
      expect(leftFile()).toBe(kept as string);
    });

    test("one that got no turn is back in the box once: told as it happens, or again at the next launch", async () => {
      const leftFiles = () => [...files.keys()].filter((name) => name.includes("~left"));
      const stopped = {
        type: "prompt_result",
        requestId: "r1",
        agentInvoked: true,
        status: "aborted",
        sessionSettled: true,
      };
      const back: string[] = [];
      const { link, chat } = await answering();
      chat.store.onSendDropped(({ text }) => back.push(text));
      expect(leftFiles()).toHaveLength(1);
      link.event(stopped);
      expect(leftFiles()).toEqual([]);
      expect(lines(chat)).toEqual(["first"]);
      expect(back.splice(0)).toEqual(["And now?"]);

      await answering();
      let answer: (value: { threadId: string; sessionFile: string }) => void = () => {};
      const next = fakeLink({
        opens: [() => new Promise((done) => (answer = done))],
        windowEntries: file,
        openEarly: true,
      });
      const again = relaunched(next);
      again.store.onSendDropped(({ text }) => back.push(text));
      const opening = again.open();
      await settle();
      next.event(stopped);
      answer({ threadId: "t-1", sessionFile: "/chats/t-1.jsonl" });
      await opening;
      await settle();
      expect(lines(again)).toEqual(["first"]);
      expect(back).toEqual(["And now?"]);
      expect(leftFiles()).toEqual([]);
      expect(next.count("prompt")).toBe(0);
    });

    test("a message sent after an Edit follows what it followed, not what the Edit took out", async () => {
      const { link, chat } = await answering();
      const long = [...file, said("e2", "edited away", "2026-12-19T00:01:00.000Z")];
      chatCache(SERVER).keepShown(
        "t-1" as never,
        {
          entries: long,
          hasOlder: false,
          oldestId: "e1",
        } as never,
      );
      link.event({ type: "agent_start" });
      link.event({ type: "agent_end" });
      link.event({ type: "leaf_changed", leafId: "e1", atEnd: false });
      await settle();
      await chat.send("Instead");
      expect(lines(relaunched(fakeLink({ opens: [never] })))).toEqual(["first", "Instead"]);
    });
  });

  test("opened by its id alone, a chat takes the folder the server says it is of; one with a folder asks nothing", async () => {
    const link = fakeLink({
      opens: [opened("t-1")],
      continuing: [{ id: "t-1", continuesAt: 5_000 }],
    });
    const chat = new NativeChat(link.client, {
      kind: "existing",
      threadId: "t-1" as never,
      folder: null,
    });
    const heard: unknown[] = [];
    chat.onFolder(() => heard.push(chat.folder));
    await chat.open();
    await settle();
    expect(heard).toEqual(["/its/own"]);
    // What is asked by folder comes with it: here when the chat continues after a usage limit.
    expect(link.calls.filter((call) => call.what === "listContinuing").map((c) => c.args)).toEqual([
      { folder: "/its/own" },
    ]);
    expect(chat.store.getSnapshot().continuesAt).toBe(5_000);

    const known = fakeLink({ opens: [opened("t-2")] });
    const listed = new NativeChat(known.client, {
      kind: "existing",
      threadId: "t-2" as never,
      folder: "/work" as never,
    });
    await listed.open();
    await settle();
    expect(known.count("readSessionRow")).toBe(0);
    expect(String(listed.folder)).toBe("/work");
  });

  test("a new chat shows nothing kept", () => {
    const link = fakeLink({ opens: [opened("t-new")] });
    const chat = new NativeChat(
      link.client,
      { kind: "new", folder: "/work" as never },
      keeper([said("e1", "first", "2026-12-19T00:00:00.000Z")]) as never,
    );
    expect(chat.store.getSnapshot().entries).toHaveLength(0);
  });
});
