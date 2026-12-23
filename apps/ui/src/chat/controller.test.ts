/** `ChatController` over a fake link: what it reads again when its chat's events were lost. */
import { type AppClient, LinkLost, type ResyncEvent } from "@omp-app/client";
import { AppFailure, ChatSessionPort, type FolderPath, type ThreadId } from "@omp-app/contracts";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ChatController } from "./controller";
import { keepDraftsIn } from "./drafts";

const THREAD = "01a00000-0000-7000-8000-000000000001" as ThreadId;
const STREAM = `A0.chatSession/event/${THREAD}`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** A server whose omp waits on the questions in `waiting`; every request made to it is counted by its method. */
function setUp(waiting: { ids: string[] } = { ids: [] }) {
  const asked: string[] = [];
  const resyncs = new Set<(event: ResyncEvent) => void>();
  const states = new Set<(event: { state: string }) => void>();
  const links = new Set<() => void>();
  const answers: Record<string, unknown> = {
    get_state: { queuedMessages: { steering: [], followUp: [] }, isStreaming: false },
    get_subagents: { subagents: [] },
    get_plan_mode: { enabled: false },
    goal: { goal: null },
    live_events: { events: [] },
  };
  const chat = {
    open: async () => {
      asked.push("open");
      await chat.opens();
      return { threadId: THREAD, sessionFile: null };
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
    request: async ({ method }: { method: string }) => {
      asked.push(method);
      return answers[method] ?? {};
    },
  };
  /** Every other port answers with nothing in it. */
  const empty = new Proxy({}, { get: () => async () => ({ chats: [], entries: [], shares: [] }) });
  const client = {
    instanceId: "server-1",
    noteTrace: () => undefined,
    noteEvent: () => undefined,
    noteSend: () => undefined,
    hasCapability: () => false,
    port: (port: unknown) => (port === ChatSessionPort ? chat : empty),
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
    onOutage: () => () => undefined,
    onResync: (listener: (event: ResyncEvent) => void) => {
      resyncs.add(listener);
      return () => resyncs.delete(listener);
    },
  } as unknown as AppClient;
  const controller = new ChatController(
    client,
    { kind: "existing", threadId: THREAD, sessionFile: null } as never,
    "/work" as FolderPath,
    "pane-1",
  );
  return {
    controller,
    /** What an open waits on, or fails with, before its answer. */
    opens: (next: () => Promise<void>) => {
      chat.opens = next;
    },
    count: (method: string) => asked.filter((each) => each === method).length,
    shown: () => controller.store.getSnapshot().requests.map(({ id }) => id),
    eventsLost: () => {
      for (const listener of resyncs) listener({ stream: STREAM, reason: "gap" } as never);
    },
    /** The line drops and is back, with nothing missed. */
    linkDrops: () => {
      for (const state of ["reconnecting", "open"])
        for (const listener of states) listener({ state });
      for (const listener of links) listener();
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
    keepDraftsIn({
      get: async (key) => kept.get(key),
      set: async (key, text) => void kept.set(key, text),
      del: async (key) => void kept.delete(key),
    });
    // The little of a page it asks for, none of which these tests are about.
    vi.stubGlobal("document", {
      visibilityState: "visible",
      hasFocus: () => true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      documentElement: { dataset: {} },
    });
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("screen", { width: 1_200, height: 800 });
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined }));
    vi.stubGlobal("requestAnimationFrame", (draw: () => void) => setTimeout(draw, 0));
    vi.stubGlobal("cancelAnimationFrame", (frame: number) => clearTimeout(frame));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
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
