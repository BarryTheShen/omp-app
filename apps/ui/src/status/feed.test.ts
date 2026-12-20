import type { AppClient } from "@omp-app/client";
import type { StatusChange } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { holdStatus, type StatusKeep } from "./feed";

/** A client whose status read answers when the test says, and whose stream the test feeds. */
function fakeClient(hub = true, firstSubscribeLost = false) {
  let onEvent: ((change: StatusChange, seq: number) => void) | undefined;
  let answer: (read: { sections: Record<string, unknown>; seq: number }) => void = () => undefined;
  let unsubscribed = 0;
  let subscribes = 0;
  let opened: ((event: { state: string }) => void) | undefined;
  const client = {
    hasCapability: (key: string) => hub && key === "host.status",
    subscribe: (_port: unknown, _event: unknown, options: { onEvent: typeof onEvent }) => {
      subscribes += 1;
      if (firstSubscribeLost && subscribes === 1)
        return Promise.reject(new Error("Connection to the app server closed"));
      onEvent = options.onEvent;
      return Promise.resolve({
        unsubscribe: async () => {
          unsubscribed += 1;
        },
      });
    },
    onConnectionState: (listener: typeof opened) => {
      opened = listener;
      return () => undefined;
    },
    onResync: () => () => undefined,
    port: () => ({
      read: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    }),
  } as unknown as AppClient;
  return {
    client,
    event: (section: string, value: unknown, seq: number) => onEvent?.({ section, value }, seq),
    answer: (sections: Record<string, unknown>, seq: number) => answer({ sections, seq }),
    counts: () => ({ subscribes, unsubscribed }),
    reopen: () => opened?.({ state: "open" }),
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
  });
});
