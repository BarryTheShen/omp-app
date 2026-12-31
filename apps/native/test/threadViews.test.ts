import "./fakeFiles";
import "./fakeReactNative";
import { afterEach, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import type {
  ThreadId,
  WorkThreadEntry,
  WorkThreadId,
  WorkThreadSummary,
} from "@omp-app/contracts";
import { keepDraftsIn } from "../../ui/src/chat/drafts";
import { fakeKeeper } from "../../ui/src/chat/fakeKeeper";
import { changeKept, useKeptText } from "../../ui/src/panels/workbench/kept";
import {
  keepThreadRead,
  preloadOpenThreads,
  useWorkThread,
} from "../../ui/src/panels/workbench/threads";
import { Part } from "./threads/hooks";

const { useThread } = await import("../src/workbench");

const id = "thread0001" as WorkThreadId;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
let parts: Part<unknown>[] = [];
const shows = <T>(body: () => T): Part<T> => {
  const part = new Part(body);
  parts.push(part as Part<unknown>);
  return part;
};
afterEach(() => {
  for (const part of parts) part.leaves();
  parts = [];
});

/** A server whose ports the test answers for, and whose news it tells. */
function server(port: object) {
  const listeners = new Set<(news: unknown) => void>();
  const client = {
    port: () => port,
    hasCapability: () => false,
    subscribe: async () => ({
      onEvent: (listener: (news: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      unsubscribe: async () => undefined,
    }),
    onOutage: () => () => undefined,
    onConnectionState: () => () => undefined,
    noteTrace: () => undefined,
    callsWaiting: 0,
    quietMs: () => 0,
  } as unknown as AppClient;
  const tells = (news: unknown) => {
    for (const listener of listeners) listener(news);
  };
  return { client, tells };
}

test("a box on screen takes every change made to it, by its own card or by another part of the page", async () => {
  keepDraftsIn(fakeKeeper(new Map()));
  const { client } = server({
    get: async () => ({ draft: null }),
    save: async () => ({ revision: "r1" }),
    clear: async () => ({ revision: null }),
  });
  const box = shows(() => useKeptText(client, `reply:${id}`));
  await settle();
  const [, , , , change] = box.now;
  // Two questions withdrawn at once: both changes come before the box is drawn again.
  change((held) => `${held}one `);
  change((held) => `${held}two `);
  await changeKept(client, `reply:${id}`, (held) => `${held}three`);
  await settle();
  expect(box.now[0]).toBe("one two three");
});

test("what is told of an open thread is added to what was read since it opened", async () => {
  const entry = (name: string) =>
    ({ id: name, at: 1, by: { kind: "app" }, type: "update", text: name }) as WorkThreadEntry;
  const read = (...names: string[]) => ({
    summary: {
      id,
      title: "One",
      state: "open",
      entries: names.length,
      createdAt: 1,
    } as WorkThreadSummary,
    entries: names.map(entry),
  });
  let reads = 0;
  const { client, tells } = server({
    read: async () => {
      reads += 1;
      return read("e1", "e2");
    },
    seen: async () => undefined,
  });
  keepThreadRead(client, id, read("e1"));
  const thread = shows(() => useThread(client, id));
  await settle();
  expect(thread.now.entries.map((each) => each.id)).toEqual(["e1", "e2"]);
  tells({ id, summary: read("e1", "e2", "e3").summary, entry: entry("e3") });
  await settle();
  expect(thread.now.entries.map((each) => each.id)).toEqual(["e1", "e2", "e3"]);
  expect(reads).toBe(1);
});

test("an open thread of the web app takes what is told of it, also after the list gave it a newer summary", async () => {
  const entry = (name: string) =>
    ({ id: name, at: 1, by: { kind: "app" }, type: "update", text: name }) as WorkThreadEntry;
  const of = (owner: string, ...names: string[]) => ({
    summary: {
      id,
      title: "One",
      state: "open",
      owner: owner as ThreadId,
      entries: names.length,
      createdAt: 1,
    } as WorkThreadSummary,
    entries: names.map(entry),
  });
  // The opening is timed at the next picture.
  const { requestAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = () => 0;
  const { client, tells } = server({ readOpen: async () => ({ threads: [] }) });
  keepThreadRead(client, id, of("chat-a", "e1"));
  await preloadOpenThreads(client, "chat-a" as ThreadId);
  const thread = shows(() => useWorkThread(client, id));
  await settle();
  keepThreadRead(client, id, of("chat-a", "e1"));
  // It goes to a chat whose threads this page did not read ahead.
  tells({ id, summary: of("chat-b", "e1", "e2").summary, entry: entry("e2") });
  await settle();
  expect(thread.now?.entries.map((each) => each.id)).toEqual(["e1", "e2"]);
  globalThis.requestAnimationFrame = requestAnimationFrame;
});
