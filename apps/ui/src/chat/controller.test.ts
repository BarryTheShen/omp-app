/** `ChatController` over a fake link: what it reads again when its chat's events were lost. */
import { type AppClient, LinkLost, type ResyncEvent } from "@omp-app/client";
import {
  AppFailure,
  ChatSessionPort,
  type FolderPath,
  type HarnessInfo,
  SessionFileStore,
  type ThreadId,
} from "@omp-app/contracts";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ChatController } from "./controller";
import { keepDraftsIn } from "./drafts";
import { fakeKeeper } from "./fakeKeeper";
import { firstPromptOf } from "./firstPrompts";
import { noteHarnesses } from "./harness";
import { newChatHome, unsentMessages } from "./unsent";
import { forgetWindow, leftOf } from "./windowCache";

// The browser's IndexedDB, as a map, emptied before each test.
const db = new Map<string, unknown>();
vi.mock("idb-keyval", () => ({
  createStore: () => async (_mode: string, write: (kept: object) => unknown) =>
    write({
      put: (value: unknown, key: string) => db.set(key, structuredClone(value)),
      delete: (key: string) => db.delete(key),
      transaction: {},
    }),
  promisifyRequest: async () => undefined,
  get: async (key: string) => structuredClone(db.get(key)),
  set: async (key: string, value: unknown) => void db.set(key, structuredClone(value)),
  del: async (key: string) => void db.delete(key),
  clear: async () => db.clear(),
}));
/** Who hears that the page goes. */
const leaving = new Set<() => void>();

const THREAD = "01a00000-0000-7000-8000-000000000001" as ThreadId;
const NEXT = "01a00000-0000-7000-8000-000000000002" as ThreadId;
const STREAM = `A0.chatSession/event/${THREAD}`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** A server whose omp waits on the questions in `waiting`; every request made to it is counted by its method. */
function setUp(
  waiting: { ids: string[] } = { ids: [] },
  sessionFile: string | null = null,
  can: readonly string[] = [],
  /** The harnesses the server names, and what it says to an open beyond the chat's id and file. */
  server: { harnesses: HarnessInfo[]; open?: (args: object) => object } = { harnesses: [] },
) {
  const asked: string[] = [];
  const opened: object[] = [];
  const resyncs = new Set<(event: ResyncEvent) => void>();
  const states = new Set<(event: { state: string }) => void>();
  const links = new Set<() => void>();
  const outages = new Set<() => void>();
  /** The chats the server no longer has. */
  const gone = new Set<ThreadId>();
  /** What the page does with an event of the chat's. */
  let tell: (payload: object, seq: number) => void = () => undefined;
  const isThere = (threadId: ThreadId | undefined): void => {
    if (threadId !== undefined && gone.has(threadId))
      throw new AppFailure({ code: "not_found", message: "No open thread", retryable: false });
  };
  const answers: Record<string, unknown> = {
    get_state: { queuedMessages: { steering: [], followUp: [] }, isStreaming: false },
    get_subagents: { subagents: [] },
    get_plan_mode: { enabled: false },
    goal: { goal: null },
    live_events: { events: [] },
  };
  const chat = {
    open: async (args: { threadId?: ThreadId; start?: string }) => {
      asked.push(args.start === "new" ? "open new" : "open");
      opened.push(args);
      await chat.opens();
      isThere(args.threadId);
      return {
        threadId: args.start === "new" ? NEXT : THREAD,
        sessionFile,
        methods: [],
        ...server.open?.(args),
      };
    },
    opens: async (): Promise<void> => undefined,
    close: async () => {
      asked.push("close");
      return {};
    },
    setEventOptions: async () => ({}),
    setSubagentSubscription: async ({ level }: { level: string }) => {
      asked.push(`subagents:${level}`);
      return {};
    },
    uiState: async () => [],
    usageQueue: async () => ({ chats: [] }),
    openRequests: async () =>
      waiting.ids.map((id, at) => ({
        seq: at + 1,
        request: { id, method: "ui.confirm", params: { title: id, message: "" } },
      })),
    answer: async ({ id }: { id: string }) => {
      if (!waiting.ids.includes(id))
        throw new AppFailure({ code: "not_found", message: "Nothing waits", retryable: false });
      return null;
    },
    request: async ({ threadId, method }: { threadId: ThreadId; method: string }) => {
      isThere(threadId);
      asked.push(method === "prompt" ? `prompt ${threadId}` : method);
      if (answers[method] instanceof Error) throw answers[method];
      return answers[method] ?? {};
    },
  };
  /** The server has only the last of the chat's events: what goes on until the page hears of those is told to nobody. */
  const history: { goes: (() => Promise<void>) | null } = { goes: null };
  /** Every other port answers with nothing in it. */
  const empty = new Proxy({}, { get: () => async () => ({ chats: [], entries: [], shares: [] }) });
  /** The chat's file: `written` entries in one line, of which a window holds ten. */
  const file = {
    written: 0,
    /** What the answer of a read asked from now on waits for. */
    answers: async (): Promise<void> => undefined,
    /** The chats the app continues after a usage limit. */
    continuing: [] as object[],
    listContinuing: async () => ({ chats: file.continuing }),
    listUsagePauses: async () => ({ chats: [] }),
    /** The transcripts beside it, the newest first. */
    helpers: [] as object[],
    listSubagents: async ({ newest }: { newest?: number }) => {
      asked.push(newest === undefined ? "all helpers" : "newest helpers");
      return newest === undefined
        ? { transcripts: file.helpers.map((each) => ({ ...each, description: undefined })) }
        : { transcripts: file.helpers.slice(0, newest), total: file.helpers.length };
    },
    /** The row a list has of the chat. */
    row: {} as object,
    readSessionRow: async () => {
      asked.push("row");
      return file.row;
    },
    readEntryWindow: async (args: { leafId?: string; before?: string; since?: string }) => {
      const answer = file.read(args);
      await file.answers();
      return answer;
    },
    read: (args: { leafId?: string; before?: string; since?: string }) => {
      const at = (id: string) => Number(id.slice(1));
      const end =
        args.before !== undefined
          ? at(args.before) - 1
          : args.leafId !== undefined
            ? at(args.leafId)
            : file.written;
      const since = args.since === undefined ? 0 : at(args.since);
      const from = Math.max(1, since + 1, end - 9);
      asked.push("window");
      return {
        entries: Array.from({ length: end - from + 1 }, (_, n) => ({
          type: "message",
          id: `e${from + n}`,
          parentId: from + n === 1 ? null : `e${from + n - 1}`,
          timestamp: new Date(from + n).toISOString(),
          message: { role: "user", content: `m${from + n}`, timestamp: from + n },
        })),
        hasOlder: from > 1,
        ...(args.since === undefined ? {} : { since: from === since + 1 ? "found" : "missing" }),
      };
    },
  };
  const client = {
    instanceId: "server-1",
    noteTrace: () => undefined,
    noteEvent: () => undefined,
    noteSend: () => undefined,
    quietMs: () => 10_000,
    hasCapability: (key: string) => key === "host.window-since" || can.includes(key),
    get harnesses() {
      return server.harnesses;
    },
    port: (port: unknown) =>
      port === ChatSessionPort ? chat : port === SessionFileStore ? file : empty,
    subscribe: async (port: unknown, _: string, by?: { onEvent?: typeof tell }) => {
      if (port === ChatSessionPort && by?.onEvent !== undefined) tell = by.onEvent;
      if (port === ChatSessionPort) await history.goes?.();
      return {
        stream: STREAM,
        lastSeq: 0,
        historyLost: port === ChatSessionPort && history.goes !== null,
        onEvent: () => () => undefined,
        unsubscribe: async () => undefined,
      };
    },
    onConnectionState: (listener: (event: { state: string }) => void) => {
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
  const controller = new ChatController(
    client,
    { kind: "existing", threadId: THREAD, sessionFile } as never,
    "/work" as FolderPath,
    "pane-1",
  );
  return {
    controller,
    file,
    answers,
    history,
    /** The entries shown, by their numbers. */
    entries: () => controller.store.getSnapshot().entries.map((entry) => Number(entry.id.slice(1))),
    /** What an open waits on, or fails with, before its answer. */
    opens: (next: () => Promise<void>) => {
      chat.opens = next;
    },
    count: (method: string) => asked.filter((each) => each === method).length,
    /** The chat's program tells something. */
    tells: (event: object) => tell({ kind: "event", event }, 1),
    /** What was asked of the server and of the chat's program, each once, and what the opens said. */
    asked: () => [...new Set(asked)].sort(),
    opened,
    shown: () => controller.store.getSnapshot().requests.map(({ id }) => id),
    eventsLost: () => {
      for (const listener of resyncs) listener({ stream: STREAM, reason: "gap" } as never);
    },
    /** The line was gone for a while, or the server was replaced. */
    outage: () => {
      for (const listener of outages) listener();
    },
    /** The line drops and is back, with nothing missed. */
    linkDrops: () => {
      for (const state of ["reconnecting", "open"])
        for (const listener of states) listener({ state });
      for (const listener of links) listener();
    },
    /** Another server is there, which has no chat of before, unless its program went on (`goesOn`). */
    serverRestarts: (goesOn = false) => {
      if (!goesOn) gone.add(THREAD);
      (client as { instanceId: string }).instanceId = "server-2";
      for (const state of ["reconnecting", "open"])
        for (const listener of states) listener({ state });
      for (const listener of links) listener();
      for (const listener of resyncs)
        listener({ stream: STREAM, reason: "instance-changed" } as never);
    },
    /** A spare takes the link's place: the state stays "open" throughout. */
    spareTakesOver: () => {
      for (const listener of links) listener();
    },
  };
}

describe("ChatController", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    keepDraftsIn(fakeKeeper(kept));
    db.clear();
    leaving.clear();
    // The little of a page it asks for, none of which these tests are about.
    vi.stubGlobal("document", {
      visibilityState: "visible",
      hasFocus: () => true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      documentElement: { dataset: {}, hasAttribute: () => false },
    });
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("addEventListener", (type: string, heard: () => void) => {
      if (type === "pagehide") leaving.add(heard);
    });
    vi.stubGlobal("removeEventListener", (_: string, heard: () => void) => leaving.delete(heard));
    vi.stubGlobal("screen", { width: 1_200, height: 800 });
    vi.stubGlobal("location", { pathname: "/", search: "", hash: "" });
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined }));
    vi.stubGlobal("requestAnimationFrame", (draw: () => void) => setTimeout(draw, 0));
    vi.stubGlobal("cancelAnimationFrame", (frame: number) => clearTimeout(frame));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("a new chat left while its first message waits for it to open sends it, and the next new chat begins empty", async () => {
    const { controller, opens, count } = setUp();
    let answer = (): void => undefined;
    opens(() => new Promise((resolve) => (answer = resolve)));
    const folder = "/srv/project" as FolderPath;
    const begin = () =>
      new ChatController(controller.client, { kind: "new", folder }, folder, "pane-2");
    const chat = begin();
    void chat.open();
    void chat.send("look at the logs");
    await settle();
    const leaving = chat.leaves();
    opens(async () => undefined);
    const next = begin();
    await next.open();
    await next.whenSent();
    expect(next.store.hasMessages).toBe(false);
    expect(count(`prompt ${NEXT}`)).toBe(0);
    answer();
    await leaving;
    expect(count(`prompt ${NEXT}`)).toBe(1);
    expect(await unsentMessages.all()).toEqual({});
    await next.dispose();
  });

  test("a message sent into a new chat that is left before it opened is kept with its folder, for one begun anew", async () => {
    const { controller, opens } = setUp();
    let answer = (): void => undefined;
    opens(() => new Promise((resolve) => (answer = resolve)));
    const folder = "/srv/project" as FolderPath;
    const chat = new ChatController(controller.client, { kind: "new", folder }, folder, "pane-2");
    const opening = chat.open();
    chat.send("look at the logs", "auto").catch(() => undefined);
    await settle();
    await chat.dispose();
    answer();
    await opening;
    const kept = await unsentMessages.of(newChatHome("pane-2"));
    expect(kept.map((each) => [each.text, each.folder])).toEqual([["look at the logs", folder]]);
  });

  test("a message whose reply never began is in the chat's box again, also when the chat was left meanwhile", async () => {
    const { controller: chat } = setUp();
    chat.store.sendStarted("look at the logs", [], { taken: true });
    chat.store.apply({
      kind: "event",
      event: { type: "prompt_result", status: "error", error: { message: "No model" } },
    } as never);
    expect(chat.draft.shown).toBe("look at the logs");
    await chat.dispose();
  });

  test("a new chat whose first message came back can still run on another program; one that was said settles it", async () => {
    const { controller, answers } = setUp();
    answers.prompt = { resultFollows: true };
    const folder = "/srv/project" as FolderPath;
    const chat = new ChatController(controller.client, { kind: "new", folder }, folder, "pane-2");
    const tell = (event: object): void => void chat.store.apply({ kind: "event", event } as never);
    await chat.open();
    await chat.send("look at the logs", "auto");
    tell({ type: "prompt_result", status: "error", error: { message: "No model" } });
    expect([chat.draft.shown, chat.programOpen]).toEqual(["look at the logs", true]);
    await chat.send("look at the logs", "auto");
    const message = { role: "user", content: "look at the logs", timestamp: Date.now() };
    tell({ type: "message_end", message, messageId: "m1" });
    expect(chat.programOpen).toBe(false);
    await chat.dispose();
  });

  test("a chat with hundreds of helpers reads the newest, says how many there are, and reads all once they are wanted", async () => {
    const { controller, file, count } = setUp(undefined, "/s/a.jsonl", ["host.helpers"]);
    file.helpers = Array.from({ length: 360 }, (_, at) => ({
      agentId: `H${at}`,
      sessionFile: `/s/a/H${at}.jsonl`,
      status: "completed",
      endedAt: new Date(1_000_000 - at).toISOString(),
      agent: "task",
      description: `Work ${at}`,
    }));
    const known = () => {
      const { agents, agentsUnread } = controller.store.getSnapshot();
      return [agents.length, agents.length + (agentsUnread ?? 0), agents[0]?.description];
    };
    await controller.open();
    await settle();
    expect(known()).toEqual([20, 360, "Work 0"]);
    expect(count("all helpers")).toBe(0);
    controller.readAllAgents();
    controller.readAllAgents();
    await settle();
    // The names the server still knows come with the newest alone, and stay.
    expect(known()).toEqual([360, 360, "Work 0"]);
    expect(count("all helpers")).toBe(1);
    await controller.dispose();
  });

  test("a summary made within a turn is read from the chat's file at once, as one made between two is", async () => {
    const { controller, file, entries, tells } = setUp(undefined, "/s/a.jsonl");
    await controller.open();
    await settle();
    file.written = 1;
    tells({ type: "auto_compaction_end", action: "context-full", aborted: false });
    await settle();
    expect(entries()).toEqual([1]);
    tells({ type: "agent_start" });
    file.written = 2;
    tells({ type: "auto_compaction_end", action: "context-full", aborted: false });
    await settle();
    expect([controller.store.getSnapshot().working, entries()]).toEqual([true, [1, 2]]);
    await controller.dispose();
  });

  test("a read of a chat closed meanwhile fails unheard, as nobody waits for it", async () => {
    const { controller, file, tells } = setUp(undefined, "/s/a.jsonl");
    await controller.open();
    await settle();
    const unheard = vi.fn();
    process.on("unhandledRejection", unheard);
    file.answers = async () => {
      await settle();
      throw new LinkLost("The connection to the server was closed");
    };
    tells({ type: "agent_end", messages: [] });
    await controller.dispose();
    await settle();
    await settle();
    process.off("unhandledRejection", unheard);
    expect(unheard).not.toHaveBeenCalled();
  });

  test("another model or thinking level is read from the chat's file as it is chosen", async () => {
    const { controller, file, count, entries, tells } = setUp(undefined, "/s/a.jsonl");
    await controller.open();
    await settle();
    // Nothing was said yet: the chat begins with what is chosen, which no line says.
    tells({ type: "thinking_level_changed", thinkingLevel: "high" });
    await settle();
    const before = count("window");
    file.written = 2;
    tells({ type: "agent_end", messages: [] });
    await settle();
    expect([count("window"), entries()]).toEqual([before + 1, [1, 2]]);
    for (const [at, event] of [
      { type: "thinking_level_changed", thinkingLevel: "low" },
      { type: "model_changed" },
      { type: "config_update" },
    ].entries()) {
      file.written = 3 + at;
      tells(event);
      await settle();
      expect(entries().at(-1)).toBe(3 + at);
    }
    await controller.dispose();
  });

  test("a role, a model and a thinking level show from the press on; one that omp refuses gives way to what it said last", async () => {
    const { controller, answers, tells } = setUp();
    const role = (name: string, modelId: string, thinkingLevel: string | null) => ({
      role: name,
      provider: "made",
      modelId,
      name: modelId.toUpperCase(),
      thinkingLevel,
    });
    const plan = role("plan", "small", "high");
    const roles = [role("default", "big", null), plan];
    answers.get_role_models = { order: ["default", "plan"], roles, current: "default" };
    answers.get_state = {
      queuedMessages: { steering: [], followUp: [] },
      isStreaming: false,
      model: { provider: "made", id: "big", name: "BIG" },
      thinkingLevel: "low",
    };
    await controller.open();
    await settle();
    /** What the box says of it, and each of its changes. */
    const box = (): string => {
      const { model, role, thinkingLevel } = controller.store.getSnapshot();
      return `${model?.name} ${role} ${thinkingLevel}`;
    };
    const said = [box()];
    controller.store.subscribe(() => {
      if (box() !== said.at(-1)) said.push(box());
    });

    const used = Promise.withResolvers<unknown>();
    answers.use_role_model = used.promise;
    const picking = controller.applyRole(plan);
    expect(said).toEqual(["BIG default low", "SMALL plan high"]);
    // The roles read before the press, and omp on its way to the new model.
    controller.store.setRole("default", roles);
    tells({ type: "thinking_level_changed", thinkingLevel: "medium" });
    tells({ type: "thinking_level_changed", thinkingLevel: "high" });
    answers.get_role_models = { order: ["default", "plan"], roles, current: "plan" };
    used.resolve(plan);
    await picking;
    expect(said).toEqual(["BIG default low", "SMALL plan high"]);

    // A model no role has, and a level right after it: omp takes the level only.
    const refused = Promise.withResolvers<unknown>();
    answers.set_model = refused.promise;
    const other = controller.setModel({ provider: "made", id: "other", name: "OTHER" });
    const level = controller.setThinking("low");
    expect(said.slice(2)).toEqual(["OTHER null high", "OTHER null low"]);
    await level;
    refused.reject(new Error("No API key"));
    await expect(other).rejects.toThrow("No API key");
    expect(said.slice(4)).toEqual(["SMALL plan low"]);
    await controller.dispose();
  });

  test("the thinking levels read while a model is being picked are that one's", async () => {
    const { controller, answers } = setUp();
    answers.get_role_models = { order: [], roles: [], current: null };
    await controller.open();
    await settle();
    const chosen = Promise.withResolvers<unknown>();
    answers.set_model = chosen.promise;
    answers.get_available_thinking_levels = { levels: ["off", "low"] };
    const other = { provider: "made", id: "other", name: "OTHER" };
    const picking = controller.setModel(other);
    const levels = controller.thinkingLevels();
    await settle();
    answers.get_available_thinking_levels = { levels: ["off", "max"] };
    chosen.resolve(other);
    await picking;
    expect(await levels).toEqual(["off", "max"]);
    await controller.dispose();
  });

  test("plan mode shows from the press on, a refusal gives way to what omp said last, and a switch made elsewhere shows at once", async () => {
    const { controller, answers, tells } = setUp();
    answers.get_plan_mode = { enabled: false, available: true };
    await controller.open();
    await settle();
    const plans = (): boolean | undefined => controller.store.getSnapshot().planMode?.enabled;
    const said = [plans()];
    controller.store.subscribe(() => {
      if (plans() !== said.at(-1)) said.push(plans());
    });

    // Turned on and off again, both before omp's first answer: it goes by the last press all along.
    const on = Promise.withResolvers<unknown>();
    answers.set_plan_mode = on.promise;
    const first = controller.setPlanMode(true);
    const off = Promise.withResolvers<unknown>();
    answers.set_plan_mode = off.promise;
    const second = controller.setPlanMode(false);
    tells({ type: "plan_mode_changed", enabled: true, available: true });
    on.resolve({ enabled: true, available: true });
    await first;
    tells({ type: "plan_mode_changed", enabled: false, available: true });
    off.resolve({ enabled: false, available: true });
    await second;
    expect(said).toEqual([false, true, false]);

    // By another page, a typed `/plan` or omp.
    tells({
      type: "plan_mode_changed",
      enabled: true,
      available: true,
      planFilePath: "local://P.md",
    });
    expect(controller.store.getSnapshot().planMode).toEqual({
      enabled: true,
      available: true,
      planFilePath: "local://P.md",
    });

    const refused = Promise.withResolvers<unknown>();
    answers.set_plan_mode = refused.promise;
    const third = controller.setPlanMode(false);
    expect(plans()).toBe(false);
    refused.reject(new Error("Work is running."));
    await expect(third).rejects.toThrow("Work is running.");
    expect(said).toEqual([false, true, false, true, false, true]);
    await controller.dispose();
  });

  test("a state asked for in a long silence does not take away a message that was queued since", async () => {
    vi.useFakeTimers();
    try {
      const { controller, answers, tells, count } = setUp();
      const opening = controller.open();
      await vi.advanceTimersByTimeAsync(1_000);
      await opening;
      tells({ type: "agent_start" });
      const state = Promise.withResolvers<unknown>();
      answers.get_state = state.promise;
      const before = count("get_state");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(count("get_state")).toBeGreaterThan(before);
      // The line was down all the while: what it brings now is of before the message.
      tells({ type: "queue_update", steering: ["and this"], followUp: [], liveSteered: 0 });
      state.resolve({ queuedMessages: { steering: [], followUp: [] }, isStreaming: false });
      await vi.advanceTimersByTimeAsync(100);
      expect(controller.store.getSnapshot().queue.steering).toEqual(["and this"]);
      await controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  test("a turn's start told as the chat opened, whose end was lost with the server, does not have it work for good", async () => {
    const { controller, opens, tells, eventsLost } = setUp({ ids: [] }, null, ["host.open-early"]);
    const answer = Promise.withResolvers<void>();
    opens(() => answer.promise);
    const opening = controller.open();
    await settle();
    tells({ type: "agent_start" });
    eventsLost();
    answer.resolve();
    await opening;
    await settle();
    expect(controller.store.getSnapshot().working).toBe(false);
    await controller.dispose();
  });

  test("a message queued while a chat in a long reply opens, which was told to nobody, stands in the queue", async () => {
    const { controller, answers, history } = setUp(undefined, "/s/a.jsonl");
    history.goes = async () => {
      await settle();
      answers.get_state = {
        queuedMessages: { steering: [], followUp: ["and then the logs"] },
        isStreaming: true,
      };
    };
    await controller.open();
    await settle();
    const { queue, working } = controller.store.getSnapshot();
    expect([queue.followUp, working]).toEqual([["and then the logs"], true]);
    await controller.dispose();
  });

  test("a model picked on another device while the line was down shows with its role", async () => {
    const { controller, answers, eventsLost } = setUp();
    const picked = (id: string, role: string) => {
      answers.get_role_models = { order: ["default", "plan"], roles: [], current: role };
      answers.get_state = {
        queuedMessages: { steering: [], followUp: [] },
        isStreaming: false,
        model: { provider: "made", id, name: id },
      };
    };
    picked("big", "default");
    await controller.open();
    await settle();
    picked("small", "plan");
    eventsLost();
    await settle();
    const { model, role } = controller.store.getSnapshot();
    expect([model?.id, role]).toEqual(["small", "plan"]);
    await controller.dispose();
  });

  describe("a page that ends while a message is being answered", () => {
    /** What the chat shows of its messages, the reply being written last. */
    const lines = ({ store }: ChatController): string[] => {
      const { entries, stream } = store.getSnapshot();
      const said = entries.map((entry) => (entry as { message?: { content: unknown } }).message);
      return [...said, stream].flatMap((message) => {
        if (message === null || message === undefined) return [];
        const { content } = message as { content: string | { text: string }[] };
        return [typeof content === "string" ? content : content.map(({ text }) => text).join("")];
      });
    };
    const answering = async () => {
      const page = setUp(undefined, "/s/a.jsonl");
      page.file.written = 2;
      page.answers.prompt = { resultFollows: true };
      await page.controller.open();
      await settle();
      page.answers.get_state = {
        queuedMessages: { steering: [], followUp: [] },
        isStreaming: true,
      };
      await page.controller.send("And now?");
      const start = { role: "assistant", content: [{ type: "text", text: "Now" }], timestamp: 9 };
      page.controller.store.apply({
        kind: "event",
        event: { type: "message_start", message: start },
      } as never);
      return page;
    };

    test("the next one shows it at once, with the reply as far as it was written, before the server answers", async () => {
      await answering();
      for (const goes of leaving) goes();
      await settle();
      const next = setUp(undefined, "/s/a.jsonl");
      next.file.written = 2;
      let answer = (): void => undefined;
      next.file.answers = () => new Promise((resolve) => (answer = resolve));
      next.answers.get_state = {
        queuedMessages: { steering: [], followUp: [] },
        isStreaming: true,
      };
      const opening = next.controller.open();
      await settle();
      expect(lines(next.controller)).toEqual(["m1", "m2", "And now?", "Now"]);
      expect(next.controller.store.getSnapshot().working).toBe(true);
      // Left at once for another chat: it is kept as it was.
      const kept = await leftOf(THREAD);
      for (const goes of leaving) goes();
      expect(await leftOf(THREAD)).toEqual(kept);
      next.file.answers = async () => undefined;
      answer();
      await opening;
      await settle();
      expect(lines(next.controller).slice(0, 3)).toEqual(["m1", "m2", "And now?"]);
      await next.controller.dispose();
    });

    test("a message that got no turn is not left there, so its words come back to the box once", async () => {
      const page = setUp(undefined, "/s/a.jsonl");
      page.file.written = 2;
      page.answers.prompt = { resultFollows: true };
      await page.controller.open();
      await settle();
      await page.controller.send("And now?");
      expect(await leftOf(THREAD)).toBeDefined();
      page.controller.store.apply({
        kind: "event",
        event: { type: "prompt_result", status: "aborted" },
      } as never);
      // The page ends without a word.
      expect(await leftOf(THREAD)).toBeUndefined();
      expect(page.controller.draft.shown).toBe("And now?");
      await page.controller.dispose();
    });

    test("nothing of it stays with a chat that is deleted, also when its pane goes after", async () => {
      const { controller } = await answering();
      expect(await leftOf(THREAD)).toBeDefined();
      forgetWindow(THREAD);
      await controller.dispose();
      expect(await leftOf(THREAD)).toBeUndefined();
      expect([...db.keys()]).toEqual(["order"]);
    });
  });

  test("a usage limit reached while the page was away says when the chat goes on", async () => {
    const { controller, file, outage } = setUp();
    await controller.open();
    await settle();
    expect(controller.store.getSnapshot().continuesAt).toBeNull();
    file.continuing = [{ id: THREAD, continuesAt: 1_800_000_000_000 }];
    outage();
    await settle();
    expect(controller.store.getSnapshot().continuesAt).toBe(1_800_000_000_000);
    await controller.dispose();
  });

  test("a finished helper is not woken by an omp from before that, and the words say why", async () => {
    const { controller, answers } = setUp(undefined, null, ["omp.cmd.wake_subagent"]);
    await controller.open();
    const refused = (code: string) =>
      new AppFailure({
        code: "invalid_args",
        message: "Unknown method: wake_subagent",
        retryable: false,
        omp: { command: "wake_subagent", error: "Unknown method: wake_subagent", code },
      });
    answers.wake_subagent = refused("unknown_method");
    await expect(controller.wakeSubagent("Reader", "go on")).rejects.toThrow(
      "updates when it is idle",
    );
    answers.wake_subagent = {};
    await controller.wakeSubagent("Reader", "go on");
    await controller.dispose();
  });

  test("one asked meanwhile shows, one answered elsewhere goes, and plan mode and the goal are read again", async () => {
    const waiting = { ids: ["q-1"] };
    const { controller, count, shown, eventsLost } = setUp(waiting);
    await controller.open();
    await settle();
    expect(shown()).toEqual(["q-1"]);
    const modes = [count("get_plan_mode"), count("goal")];
    waiting.ids = ["q-2"];
    eventsLost();
    await settle();
    expect(shown()).toEqual(["q-2"]);
    expect([count("get_plan_mode"), count("goal")]).toEqual(modes.map((times) => times + 1));
    await controller.dispose();
  });

  test("many gaps heard at once, as after a long sleep, are read again together", async () => {
    const { controller, count, eventsLost } = setUp({ ids: [] });
    await controller.open();
    await settle();
    const reads = () => ["get_state", "get_plan_mode", "live_events"].map(count);
    const before = reads();
    for (let gap = 0; gap < 56; gap += 1) eventsLost();
    await settle();
    await settle();
    // Once at the first, once more for all that came while that was on its way.
    expect(reads()).toEqual(before.map((times) => times + 2));
    controller.dispose();
  });

  test("an answer nothing waits for any more takes its card away and says so", async () => {
    const waiting = { ids: ["q-1", "q-2"] };
    const { controller, shown } = setUp(waiting);
    await controller.open();
    await settle();
    waiting.ids = ["q-2"];
    await controller.answer("q-1", { confirmed: true });
    expect(shown()).toEqual(["q-2"]);
    expect(controller.store.getSnapshot().toast?.text).toContain("no longer needs an answer");
    await controller.dispose();
  });

  test("after a dropped line the chat asks again to hear of its subagents, which the server forgot with the link", async () => {
    const { controller, count, linkDrops } = setUp();
    await controller.open();
    await settle();
    expect(count("subagents:progress")).toBe(1);
    linkDrops();
    await settle();
    expect(count("subagents:progress")).toBe(2);
    await controller.dispose();
  });

  test("a spare that takes the link's place without a drop has the chat held again, and its panel's tools given", async () => {
    const { controller, count, spareTakesOver } = setUp();
    let held = 0;
    controller.onHeld(() => (held += 1));
    await controller.open();
    await settle();
    expect([count("open"), held]).toEqual([1, 1]);
    spareTakesOver();
    expect(controller.held).toBe(false);
    await settle();
    expect([count("open"), held]).toEqual([2, 2]);
    await controller.dispose();
  });

  test("a read of the file answered after a later one takes no newer message off the screen", async () => {
    const { controller, entries, eventsLost, file } = setUp({ ids: [] }, "/chats/a.jsonl");
    file.written = 3;
    await controller.open();
    await settle();
    let answerFirst = (): void => undefined;
    file.answers = () => new Promise((done) => (answerFirst = done));
    file.written = 4;
    eventsLost();
    await settle();
    file.answers = async () => undefined;
    file.written = 6;
    eventsLost();
    await settle();
    expect(entries()).toEqual([1, 2, 3, 4, 5, 6]);
    answerFirst();
    await settle();
    expect(entries()).toEqual([1, 2, 3, 4, 5, 6]);
    await controller.dispose();
  });

  test("Edit gives the message's words back also when the chat cannot be read again at first", async () => {
    const { controller, answers, entries, file } = setUp({ ids: [] }, "/chats/a.jsonl");
    file.written = 4;
    await controller.open();
    await settle();
    answers.navigate_tree = { cancelled: false, leafId: "e2", editorText: "m3" };
    file.answers = async () => {
      file.answers = async () => undefined;
      throw new Error("the link dropped");
    };
    expect(await controller.rewind("e3")).toEqual({ text: "m3", images: [] });
    await settle();
    expect(entries()).toEqual([1, 2]);
    await controller.dispose();
  });

  test("Edit gives the message's words back once it is gone from the chat, also when omp told of the move before its answer", async () => {
    const { controller, answers, entries, file, tells } = setUp({ ids: [] }, "/chats/a.jsonl");
    file.written = 4;
    await controller.open();
    await settle();
    let answer = (_: object): void => undefined;
    answers.navigate_tree = new Promise((done) => (answer = done));
    const edit = controller.rewind("e3");
    let read = (): void => undefined;
    file.answers = () => new Promise<undefined>((done) => (read = () => done(undefined)));
    tells({ type: "leaf_changed", leafId: "e2", atEnd: false });
    answer({ cancelled: false, leafId: "e2", editorText: "m3" });
    const shown = edit.then(() => entries());
    await settle();
    expect(entries()).toEqual([1, 2, 3, 4]);
    read();
    expect(await shown).toEqual([1, 2]);
    expect((await edit)?.text).toBe("m3");
    await controller.dispose();
  });

  test("what is said right after an Edit made elsewhere stays, though the read of where that moved to lands after it", async () => {
    const { controller, count, entries, file, tells } = setUp({ ids: [] }, "/chats/a.jsonl");
    file.written = 4;
    await controller.open();
    await settle();
    let answer = (): void => undefined;
    file.answers = () => new Promise<undefined>((done) => (answer = () => done(undefined)));
    const reads = count("window");
    tells({ type: "leaf_changed", leafId: "e2", atEnd: false });
    expect(count("window")).toBe(reads + 1);
    file.answers = async () => undefined;
    tells({ type: "agent_start" });
    file.written = 5;
    answer();
    await settle();
    expect(entries()).toEqual([1, 2, 3, 4, 5]);
    await controller.dispose();
  });

  test("a read of the file asked for before an Edit of the first message does not bring the messages back", async () => {
    const { answers, controller, count, entries, eventsLost, file } = setUp(
      { ids: [] },
      "/chats/a.jsonl",
    );
    file.written = 4;
    await controller.open();
    await settle();
    let answer = (): void => undefined;
    file.answers = () => new Promise<undefined>((done) => (answer = () => done(undefined)));
    const reads = count("window");
    file.written = 6;
    eventsLost();
    await vi.waitUntil(() => count("window") > reads);
    answers.navigate_tree = { cancelled: false, leafId: null, editorText: "m1" };
    await controller.rewind("e1");
    expect(entries()).toEqual([]);
    answer();
    await settle();
    expect(entries()).toEqual([]);
    await controller.dispose();
  });

  describe("after an Edit, the chat goes on", () => {
    const edited = async () => {
      const all = setUp({ ids: [] }, "/chats/a.jsonl");
      all.file.written = 6;
      all.answers.navigate_tree = { cancelled: false, leafId: "e2", editorText: "m3" };
      await all.controller.open();
      await settle();
      return all;
    };
    const whole = [1, 2, 3, 4, 5, 6];

    test("with a summary made since", async () => {
      const { controller, entries, tells } = await edited();
      await controller.rewind("e3");
      expect(entries()).toEqual([1, 2]);
      tells({ type: "auto_compaction_end", action: "context-full", aborted: false, result: {} });
      await settle();
      expect(entries()).toEqual(whole);
      await controller.dispose();
    });

    test("from where it went back to, though a model was picked just before", async () => {
      const { controller, entries, tells } = await edited();
      tells({ type: "model_changed" });
      tells({ type: "leaf_changed", leafId: "e2", atEnd: false });
      await settle();
      expect(entries()).toEqual([1, 2]);
      await controller.dispose();
    });

    test("with a turn that began before the answer to the Edit was here", async () => {
      const { answers, controller, entries, tells } = await edited();
      let answer = (_: object): void => undefined;
      answers.navigate_tree = new Promise((done) => (answer = done));
      const edit = controller.rewind("e3");
      await settle();
      tells({ type: "leaf_changed", leafId: "e2", atEnd: false });
      tells({ type: "agent_start" });
      answer({ cancelled: false, leafId: "e2", editorText: "m3" });
      expect((await edit)?.text).toBe("m3");
      await settle();
      expect(entries()).toEqual(whole);
      await controller.dispose();
    });
  });

  describe("after a time away in which more came than one window holds", () => {
    const numbers = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, n) => from + n);

    test("a reader further up keeps what is shown, and the messages between are read", async () => {
      const { controller, entries, eventsLost, file } = setUp({ ids: [] }, "/chats/a.jsonl");
      file.written = 20;
      await controller.open();
      await settle();
      expect(entries()).toEqual(numbers(11, 20));
      controller.noteFollows(false);
      file.written = 55;
      eventsLost();
      await settle();
      expect(entries()).toEqual(numbers(11, 55));
      await controller.dispose();
    });

    test("a reader at the end has the newest at once, and one further up past a few windows", async () => {
      const { controller, count, entries, eventsLost, file } = setUp({ ids: [] }, "/chats/a.jsonl");
      file.written = 20;
      await controller.open();
      await settle();
      const before = count("window");
      file.written = 55;
      eventsLost();
      await settle();
      expect(entries()).toEqual(numbers(46, 55));
      expect(count("window")).toBe(before + 1);
      controller.noteFollows(false);
      file.written = 500;
      eventsLost();
      await settle();
      expect(entries()).toEqual(numbers(491, 500));
      await controller.dispose();
    });
  });

  test("a new chat loaded again before its first message has that as its name as it is sent, and no later one", async () => {
    const { controller, answers } = setUp({ ids: [] }, "/s/a.jsonl");
    answers.prompt = { resultFollows: true };
    await controller.open();
    await settle();
    await controller.send("hello there");
    expect(firstPromptOf(THREAD)).toBe("hello there");
    await controller.send("and on");
    expect(firstPromptOf(THREAD)).toBe("hello there");
    await controller.dispose();
  });

  test("the view hears of a message as it is sent, before the server has it", async () => {
    const { controller, count } = setUp(undefined, "/s/a.jsonl");
    await controller.open();
    let heard = 0;
    const stop = controller.onSending(() => (heard += 1));
    const sent = controller.send("go on");
    expect([heard, count("prompt")]).toEqual([1, 0]);
    await sent;
    stop();
    await controller.dispose();
  });

  test("an empty chat gone with its server is begun again once, and a message sent as the new server is there goes to it", async () => {
    const { controller, answers, count, opens, serverRestarts, tells } = setUp(
      { ids: [] },
      "/s/a.jsonl",
    );
    answers.prompt = { resultFollows: true };
    await controller.open();
    await settle();
    opens(async () => {
      await settle();
      await settle();
    });
    serverRestarts();
    await controller.send("hello there");
    await settle();
    expect(count("open new")).toBe(1);
    expect(count(`prompt ${NEXT}`)).toBe(1);
    expect(controller.held).toBe(true);
    // It hears of this chat as it happens: a message that goes into the reply waits nowhere for a read of the file.
    for (const steering of [["and this"], []])
      tells({ type: "queue_update", steering, followUp: [], liveSteered: 0 });
    expect(controller.store.getSnapshot().going).toEqual([]);
    await controller.dispose();
  });

  test.each(["state", "view"])(
    "a line that drops again just as the new server is there, before it gave the %s: the chat is held by the next one, and hears its events as they happen",
    async (lost) => {
      const { controller, answers, linkDrops, opens, serverRestarts, tells } = setUp(
        { ids: [] },
        "/s/a.jsonl",
      );
      await controller.open();
      await settle();
      const state = answers.get_state;
      const drops = new LinkLost("The connection to the server was closed");
      if (lost === "state") answers.get_state = drops;
      else opens(() => Promise.reject(drops));
      serverRestarts(true);
      await settle();
      expect(controller.held).toBe(false);
      answers.get_state = state;
      opens(async () => undefined);
      linkDrops();
      await settle();
      expect(controller.held).toBe(true);
      for (const steering of [["and this"], []])
        tells({ type: "queue_update", steering, followUp: [], liveSteered: 0 });
      expect(controller.store.getSnapshot().going).toEqual([]);
      await controller.dispose();
    },
  );

  describe("on a server that runs others' chats than omp's", () => {
    const OMP: HarnessInfo = { id: "omp", name: "omp", version: "19.8.14" };
    /** A program that takes messages and lets its model be chosen, and has none of the app's other features. */
    const ECHO: HarnessInfo = {
      id: "echo",
      name: "Echo",
      version: null,
      methods: ["prompt", "abort", "get_state", "get_available_models", "set_model"],
    };
    /** Names whose chat it is only to an app that asks so, as the server does. */
    const runsBoth = () => ({
      harnesses: [OMP, ECHO],
      open: (args: object) =>
        "harnesses" in args ? { harness: "echo", methods: ECHO.methods } : {},
    });
    afterEach(() => noteHarnesses([{ id: THREAD }]));

    /** What was asked for by the time a chat is open. */
    const askedAtOpening = async (server?: Parameters<typeof setUp>[3]) => {
      const { controller, asked, opened } = setUp(undefined, null, [], server);
      const before = controller.can("plan");
      await controller.open();
      await settle();
      await controller.dispose();
      return { before, after: controller.can("plan"), asked: asked(), opened };
    };

    test("a chat asks its program for nothing it does not answer, and shows so from the first frame", async () => {
      const omps = await askedAtOpening();
      expect(omps).toMatchObject({ before: true, after: true, opened: [{ threadId: THREAD }] });
      noteHarnesses([{ id: THREAD, harness: "echo" }]);
      const echos = await askedAtOpening(runsBoth());
      expect(echos).toMatchObject({
        before: false,
        after: false,
        opened: [{ threadId: THREAD, harnesses: true }],
      });
      expect(omps.asked.filter((each) => !echos.asked.includes(each))).toEqual([
        "get_plan_mode",
        "get_role_models",
        "get_subagents",
        "goal",
        "set_ask_dialog",
        "set_form_dialog",
        "subagents:progress",
      ]);
      expect(echos.asked.filter((each) => !omps.asked.includes(each))).toEqual([]);
    });

    test("a chat no list has named yet is known by its own opening, before anything is asked of it", async () => {
      noteHarnesses([{ id: THREAD, harness: "echo" }]);
      const known = await askedAtOpening(runsBoth());
      noteHarnesses([{ id: THREAD }]);
      const opened = await askedAtOpening(runsBoth());
      expect(opened).toMatchObject({ before: true, after: false, asked: known.asked });
    });

    test("one opened before this device knew of other harnesses is known by its row in the list", async () => {
      const server = { ...runsBoth(), harnesses: [] as HarnessInfo[] };
      const { controller, count, file, opened, opens } = setUp(undefined, null, [], server);
      // The welcome comes while the open is on its way.
      opens(async () => {
        server.harnesses = [OMP, ECHO];
      });
      file.row = { id: THREAD, harness: "echo" };
      await controller.open();
      await settle();
      expect(opened).toEqual([{ threadId: THREAD }]);
      expect(count("row")).toBe(1);
      expect([controller.harness, controller.can("plan")]).toEqual(["echo", false]);
      await controller.dispose();
    });

    test("a server that went back to a release with omp alone is asked again without the word it refuses", async () => {
      const server = {
        harnesses: [OMP, ECHO],
        open: (args: object) => {
          server.harnesses = [];
          if ("harnesses" in args)
            throw new AppFailure({
              code: "invalid_args",
              message: "Unrecognized key: harnesses",
              retryable: false,
            });
          return {};
        },
      };
      const { controller, opened } = setUp(undefined, null, [], server);
      await controller.open();
      await settle();
      expect(opened).toEqual([{ threadId: THREAD, harnesses: true }, { threadId: THREAD }]);
      expect([controller.harness, controller.can("plan")]).toEqual([undefined, true]);
      await controller.dispose();
    });

    test("an empty chat that is gone from the server begins again on its own program, not on omp", async () => {
      const server = runsBoth();
      let gone = false;
      const { controller, linkDrops, opened } = setUp(undefined, "/chats/a.jsonl", [], {
        ...server,
        open: (args) => {
          if (gone && "threadId" in args)
            throw new AppFailure({ code: "not_found", message: "No such chat", retryable: false });
          return server.open(args);
        },
      });
      await controller.open();
      await settle();
      gone = true;
      linkDrops();
      await settle();
      expect(opened.at(-1)).toEqual({
        folderPath: "/work",
        start: "new",
        harness: "echo",
        harnesses: true,
      });
      expect(controller.can("plan")).toBe(false);
      await controller.dispose();
    });
  });

  test("two spares shortly after each other: the first one's lost answer does not undo the second one's hold", async () => {
    const { controller, count, opens, spareTakesOver } = setUp();
    await controller.open();
    await settle();
    let lose: (failure: unknown) => void = () => undefined;
    opens(() => new Promise((_, reject) => (lose = reject)));
    spareTakesOver();
    await settle();
    opens(async () => undefined);
    spareTakesOver();
    lose(new LinkLost("The connection to the server was closed"));
    await settle();
    expect(controller.held).toBe(true);
    // Held once: it is let go of when the pane goes, and no other chat was begun in its place.
    expect(count("open")).toBe(3);
    await controller.park();
    expect(count("close")).toBe(1);
    await controller.dispose();
  });
});
