import type { AppClient, ResyncEvent } from "@omp-app/client";
import { type StatusChange, StreamKey } from "@omp-app/contracts";
import { describe, expect, test, vi } from "vitest";
import { followStatusSection, holdStatus, type StatusKeep, type StatusView } from "./feed";

/** A client whose status read answers when the test says, and whose stream the test feeds. */
function fakeClient(hub = true, firstSubscribeLost = false, state = "open") {
  let onEvent: ((change: StatusChange, seq: number) => void) | undefined;
  let answer: (read: { sections: Record<string, unknown>; seq: number }) => void = () => undefined;
  let refuse: (failure: Error) => void = () => undefined;
  let reads = 0;
  let unsubscribed = 0;
  let subscribes = 0;
  const opened = new Set<(event: { state: string }) => void>();
  const resynced = new Set<(event: ResyncEvent) => void>();
  const client = {
    get connectionState() {
      return state;
    },
    hasCapability: (key: string) => hub && key === "host.status",
    subscribe: (_port: unknown, _event: unknown, options: { onEvent: typeof onEvent }) => {
      subscribes += 1;
      if (firstSubscribeLost && subscribes === 1)
        return Promise.reject(new Error("The connection to the server was closed"));
      onEvent = options.onEvent;
      return Promise.resolve({
        unsubscribe: async () => {
          unsubscribed += 1;
        },
      });
    },
    onConnectionState: (listener: (event: { state: string }) => void) => {
      opened.add(listener);
      listener({ state });
      return () => opened.delete(listener);
    },
    onResync: (listener: (event: ResyncEvent) => void) => {
      resynced.add(listener);
      return () => resynced.delete(listener);
    },
    port: () => ({
      read: () =>
        new Promise((resolve, reject) => {
          reads += 1;
          answer = resolve;
          refuse = reject;
        }),
    }),
  } as unknown as AppClient;
  return {
    client,
    event: (section: string, value: unknown, seq: number) => onEvent?.({ section, value }, seq),
    answer: (sections: Record<string, unknown>, seq: number) => answer({ sections, seq }),
    refuse: () => refuse(new Error("The server is busy.")),
    reads: () => reads,
    counts: () => ({ subscribes, unsubscribed }),
    reopen: () => {
      state = "open";
      for (const listener of [...opened]) listener({ state });
    },
    /** The link is back, and the events after the last one heard cannot be had. */
    resync: (reason: ResyncEvent["reason"], scope: string) => {
      const stream = StreamKey.parse(`A0.status/changed/${scope}`);
      for (const listener of [...resynced]) listener({ reason, stream });
    },
    /** The welcome of a server with (or without) the hub. */
    welcome: (withHub: boolean) => {
      hub = withHub;
      state = "open";
      for (const listener of [...opened]) listener({ state });
    },
  };
}

function memoryKeep(start: Record<string, unknown> | null = null) {
  const saved: Record<string, unknown>[] = [];
  const keep: StatusKeep = {
    load: () => start,
    save: (_scope, sections) => saved.push(sections),
  };
  return { keep, saved };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a scope's status on a device", () => {
  test("the kept copy shows at once, the server's replaces it, and each change is kept", async () => {
    const server = fakeClient();
    const { keep, saved } = memoryKeep({ jobs: ["old"] });
    const held = holdStatus(server.client, "chat:t1", keep);
    if (held === null) throw new Error("no feed");
    expect(held.feed.section("jobs")).toEqual(["old"]);
    expect(held.feed.live).toBe(false);
    server.answer({ jobs: ["build"] }, 1);
    await settle();
    expect(held.feed.section("jobs")).toEqual(["build"]);
    expect(held.feed.live).toBe(true);
    server.event("jobs", ["build", "test"], 2);
    expect(held.feed.section("jobs")).toEqual(["build", "test"]);
    expect(saved.at(-1)).toEqual({ jobs: ["build", "test"] });
    held.release();
  });

  test("a read that answers after a later event leaves that section as the event has it", async () => {
    const server = fakeClient();
    const held = holdStatus(server.client, "chat:t1");
    if (held === null) throw new Error("no feed");
    server.event("jobs", ["newer"], 5);
    server.answer({ jobs: ["older"], subagents: [] }, 4);
    await settle();
    expect(held.feed.section("jobs")).toEqual(["newer"]);
    expect(held.feed.section("subagents")).toEqual([]);
    held.release();
  });

  test("a read the server refused is made again by itself, not once the panel is gone", async () => {
    vi.useFakeTimers();
    try {
      const server = fakeClient();
      const held = holdStatus(server.client, "chat:t1");
      if (held === null) throw new Error("no feed");
      server.refuse();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(server.reads()).toBe(2);
      server.answer({ jobs: ["build"] }, 1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect([held.feed.section("jobs"), server.reads()]).toEqual([["build"], 2]);
      held.release();
      const gone = holdStatus(server.client, "chat:t1");
      gone?.release();
      server.refuse();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(server.reads()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  test("after the server restarted, its answer replaces what the last run said, whatever that run's number was", async () => {
    const server = fakeClient();
    const { keep, saved } = memoryKeep();
    const held = holdStatus(server.client, "app", keep);
    if (held === null) throw new Error("no feed");
    server.answer({ running: ["paused"], todos: ["one"] }, 300);
    server.event("running", ["paused", "paused"], 301);
    await settle();

    server.resync("instance-changed", "app");
    // The new run's first event comes before its answer, which was read before it.
    server.event("todos", ["one", "two"], 3);
    server.answer({ running: ["working"], todos: ["one"] }, 2);
    await settle();
    expect(held.feed.section("running")).toEqual(["working"]);
    expect(held.feed.section("todos")).toEqual(["one", "two"]);
    expect(saved.at(-1)).toEqual({ running: ["working"], todos: ["one", "two"] });

    // Within one run the numbers go on: an answer from before the newest event leaves it.
    server.event("running", ["idle"], 9);
    server.resync("stale-resume", "app");
    server.answer({ running: ["working"] }, 8);
    await settle();
    expect(held.feed.section("running")).toEqual(["idle"]);
    held.release();
  });

  test("panels share one feed; it stops with the last of them", async () => {
    const server = fakeClient();
    const one = holdStatus(server.client, "app");
    const two = holdStatus(server.client, "app");
    expect(one?.feed).toBe(two?.feed);
    expect(server.counts().subscribes).toBe(1);
    one?.release();
    await settle();
    expect(server.counts().unsubscribed).toBe(0);
    two?.release();
    await settle();
    expect(server.counts().unsubscribed).toBe(1);
  });

  test("a subscribe the link lost before its answer is made again once the link is back, and its events come", async () => {
    const server = fakeClient(true, true);
    const held = holdStatus(server.client, "app");
    if (held === null) throw new Error("no feed");
    await settle();
    server.reopen();
    await settle();
    expect(server.counts().subscribes).toBe(2);
    server.event("todos", { items: [] }, 1);
    expect(held.feed.section("todos")).toEqual({ items: [] });
    held.release();
  });

  test("an older server without the hub gets none: the panel reads as before", () => {
    expect(holdStatus(fakeClient(false).client, "app")).toBeNull();
    const views: StatusView<unknown>[] = [];
    followStatusSection(fakeClient(false).client, "app", "running", undefined, (view) =>
      views.push(view),
    );
    expect(views.at(-1)?.hub).toBe(false);
  });

  test("before the welcome a panel makes no old reads, and the feed starts when the welcome says the server has a hub", async () => {
    const server = fakeClient(false, false, "connecting");
    const views: StatusView<unknown>[] = [];
    const stop = followStatusSection(server.client, "app", "running", undefined, (view) =>
      views.push(view),
    );
    expect(views.at(-1)?.hub).toBe(true);
    expect(server.counts().subscribes).toBe(0);
    server.welcome(true);
    await settle();
    expect(server.counts().subscribes).toBe(1);
    server.event("running", { chats: [] }, 1);
    expect(views.at(-1)).toEqual({ value: { chats: [] }, live: true, hub: true });
    stop();
    await settle();
    expect(server.counts().unsubscribed).toBe(1);
  });

  test("a welcome without the hub turns the panel to its old reads", () => {
    const server = fakeClient(false, false, "connecting");
    const views: StatusView<unknown>[] = [];
    followStatusSection(server.client, "app", "running", undefined, (view) => views.push(view));
    server.welcome(false);
    expect(views.map((view) => view.hub)).toEqual([true, false]);
    expect(server.counts().subscribes).toBe(0);
  });
});
