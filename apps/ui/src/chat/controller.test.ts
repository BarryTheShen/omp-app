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
import { noteHarnesses } from "./harness";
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
    hasCapability: (key: string) => key === "host.window-since" || can.includes(key),
    get harnesses() {
      return server.harnesses;
    },
    port: (port: unknown) =>
      port === ChatSessionPort ? chat : port === SessionFileStore ? file : empty,
    subscribe: async () => ({
      stream: STREAM,
      lastSeq: 0,
      historyLost: false,
      onEvent: () => () => undefined,
      unsubscribe: async () => undefined,
    }),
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
    /** The entries shown, by their numbers. */
    entries: () => controller.store.getSnapshot().entries.map((entry) => Number(entry.id.slice(1))),
    /** What an open waits on, or fails with, before its answer. */
    opens: (next: () => Promise<void>) => {
      chat.opens = next;
    },
    count: (method: string) => asked.filter((each) => each === method).length,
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
    /** Another server is there, which has no chat of before. */
    serverRestarts: () => {
      gone.add(THREAD);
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

  test("a message whose reply never began is in the chat's box again, also when the chat was left meanwhile", async () => {
    const { controller: chat } = setUp();
    chat.store.sendStarted("look at the logs", []);
    chat.store.apply({
      kind: "event",
      event: { type: "prompt_result", status: "error", error: { message: "No model" } },
    } as never);
    expect(chat.draft.shown).toBe("look at the logs");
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
      "renewed once the chat rests",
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
    expect(controller.store.getSnapshot().toast?.text).toContain("no longer waits");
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

  test("an empty chat gone with its server is begun again once, and a message sent as the new server is there goes to it", async () => {
    const { controller, answers, count, opens, serverRestarts } = setUp({ ids: [] }, "/s/a.jsonl");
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
    await controller.dispose();
  });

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
    lose(new LinkLost("Connection to the app server closed"));
    await settle();
    expect(controller.held).toBe(true);
    // Held once: it is let go of when the pane goes, and no other chat was begun in its place.
    expect(count("open")).toBe(3);
    await controller.park();
    expect(count("close")).toBe(1);
    await controller.dispose();
  });
});
