import type { AppClient } from "@omp-app/client";
import type { HarnessInfo, NewChats } from "@omp-app/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import { keepLastSeenIn } from "../lastSeen";
import { NewChatsOn } from "./newChatsOn";

const OMP = { id: "omp", name: "omp" } as HarnessInfo;
const ECHO = { id: "echo", name: "Echo" } as HarnessInfo;

/** A server with these programs, whose setting for new chats is `harness`. */
function serverOf(harnesses: readonly HarnessInfo[], harness: string | null) {
  let setting: NewChats = { harness };
  let onState = (_: { state: string }): void => undefined;
  let reads = 0;
  const client = {
    harnesses,
    port: () => ({
      read: async () => {
        reads += 1;
        return setting;
      },
      set: async (next: NewChats) => {
        setting = next;
        return setting;
      },
    }),
    subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
    onOutage: () => () => undefined,
    onConnectionState: (listener: typeof onState) => {
      onState = listener;
      return () => undefined;
    },
    callsWaiting: 0,
    quietMs: () => 0,
  };
  return {
    client: client as unknown as AppClient,
    reads: () => reads,
    /** The server is another version of itself: the link is back, with these programs. */
    comesBackWith(next: readonly HarnessInfo[]) {
      client.harnesses = next;
      onState({ state: "open" });
    },
  };
}

beforeEach(() => {
  const kept = new Map<string, string>();
  keepLastSeenIn({
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, value),
    removeItem: (key) => kept.delete(key),
  });
});

test("a new chat begins on the program of the setting, and on another when that is chosen for it", async () => {
  const { client } = serverOf([OMP, ECHO], "echo");
  const on = new NewChatsOn(client);
  // Nothing is begun on a guess while the setting was never heard here.
  expect(on.getSnapshot().known).toBe(false);
  await vi.waitFor(() => expect(on.getSnapshot()).toMatchObject({ known: true, standard: "echo" }));
  expect(on.runs(undefined)).toBe("echo");
  expect(on.runs("omp")).toBeUndefined();
  await on.set("omp");
  expect(on.runs(undefined)).toBeUndefined();
  expect(on.runs("echo")).toBe("echo");
  // The next launch has it from its first frame.
  expect(new NewChatsOn(client).getSnapshot().known).toBe(true);
});

test("on a server that lost the program there is no choice, and what was chosen or set begins on omp", async () => {
  const { client, comesBackWith } = serverOf([OMP, ECHO], "echo");
  const on = new NewChatsOn(client);
  await vi.waitFor(() => expect(on.runs(undefined)).toBe("echo"));
  comesBackWith([OMP]);
  expect(on.getSnapshot()).toEqual({ programs: [], standard: "omp", known: true });
  expect([on.runs(undefined), on.runs("echo")]).toEqual([undefined, undefined]);
});

test("a server with omp alone is asked nothing", async () => {
  const { client, reads } = serverOf([OMP], "echo");
  const on = new NewChatsOn(client);
  await new Promise((done) => setTimeout(done, 0));
  expect([reads(), on.getSnapshot().known]).toEqual([0, true]);
});
