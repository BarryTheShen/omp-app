/**
 * A chat's older messages kept on the phone (`chatHistory`, `chatCache`), through a chat on a stand-in server that holds a
 * long chat's file and answers window reads as the server does: scrolled up to once, they never cross the link again.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import { ChatSessionPort, SessionFileStore, type ThreadId } from "@omp-app/contracts";
import { files } from "./fakeFiles";

const { chatCache, forgetLoadedChatCache, KEPT_BYTES } = await import("../src/chatCache");
const { chatHistory, forgetLoadedHistory, HISTORY_BYTES } = await import("../src/chatHistory");
const { NativeChat } = await import("../src/chat");
const { linkSpeed } = await import("../src/linkSpeed");

const CHAT = "chat-1" as ThreadId;
const SERVER = "https://server.example";

type Entry = Record<string, unknown> & { readonly id: string };
/** Entry `n` of a chat: about 1 KB, a minute after the one before. */
const entry = (n: number): Entry => ({
  type: "message",
  id: `e${n}`,
  message: { role: "user", content: `${n} ${"x".repeat(900)}`, timestamp: n * 60_000 },
});
const idsOf = (entries: readonly { readonly id?: unknown }[]): string[] =>
  entries.map((each) => String(each.id));
const range = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, at) => `e${from + at}`);

/** A server with one chat, its file's entries in `file`; what each read asked for is in `reads`. */
function fakeServer(count: number) {
  const file = Array.from({ length: count }, (_, at) => entry(at + 1));
  const reads: { before?: string; since?: string }[] = [];
  const readEntryWindow = async (args: {
    before?: string;
    since?: string;
    byteBudget: number;
  }): Promise<unknown> => {
    // The small read that counts the entries above for the scroll thumb brings nothing to show.
    if (args.byteBudget > 1024) reads.push({ before: args.before, since: args.since });
    const end =
      args.before === undefined ? file.length : file.findIndex((e) => e.id === args.before);
    let from = end;
    let used = 0;
    while (from > 0) {
      const next = file[from - 1] as Entry;
      if (next.id === args.since)
        return { entries: file.slice(from, end), oldestId: null, hasOlder: true, since: "found" };
      used += JSON.stringify(next).length;
      if (from < end && used > args.byteBudget) break;
      from -= 1;
    }
    return {
      entries: file.slice(from, end),
      oldestId: file[from]?.id ?? null,
      hasOlder: from > 0,
      olderEntries: from,
      ...(args.since === undefined ? {} : { since: "missing" }),
    };
  };
  const client = {
    harnesses: [],
    quietMs: () => 60_000,
    callsWaiting: 0,
    hasCapability: (key: string) => key === "host.window-since",
    onConnectionState: () => () => {},
    onNewLink: () => () => {},
    onOutage: () => () => {},
    onResync: () => () => {},
    noteEvent: () => undefined,
    noteTrace: () => undefined,
    port: (port: unknown) => {
      if (port === SessionFileStore)
        return {
          readEntryWindow,
          readSessionRow: async () => ({ cwd: "/work" }),
          listContinuing: async () => ({ chats: [] }),
          listUsagePauses: async () => ({ chats: [] }),
        };
      if (port === ChatSessionPort)
        return {
          open: async () => ({ threadId: CHAT, sessionFile: "/chats/1.jsonl" }),
          close: async () => ({}),
          setEventOptions: async () => ({}),
          openRequests: async () => [],
          request: async ({ method }: { method: string }) =>
            method === "get_state"
              ? { queuedMessages: { steering: [], followUp: [] }, isStreaming: false }
              : {},
        };
      throw new Error("unexpected port");
    },
    subscribe: async () => ({
      historyLost: false,
      onEvent: () => () => {},
      unsubscribe: async () => {},
    }),
  } as unknown as AppClient;
  /** The chat opened on the phone, as after a launch: only its files are left of the last time. */
  const open = async () => {
    forgetLoadedChatCache();
    forgetLoadedHistory();
    const chat = new NativeChat(
      client,
      { kind: "existing", threadId: CHAT, folder: null },
      chatCache(SERVER),
    );
    await chat.open();
    return chat;
  };
  return { file, reads, open };
}

const shown = (chat: InstanceType<typeof NativeChat>): string[] =>
  idsOf(chat.store.getSnapshot().entries);
/** Lets what is under way settle, and the wait for a quiet link pass. */
async function later(ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += 500) {
    jest.advanceTimersByTime(500);
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  }
}

beforeEach(() => {
  files.clear();
  forgetLoadedChatCache();
  forgetLoadedHistory();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe("older messages on the phone", () => {
  test("what was scrolled up to once shows at once the next time, without the server", async () => {
    const server = fakeServer(600);
    const first = await server.open();
    while (first.store.getSnapshot().hasOlder) await first.loadOlder();
    expect(shown(first)).toEqual(range(1, 600));
    first.dispose();

    server.reads.length = 0;
    const again = await server.open();
    const states: string[] = [];
    again.store.subscribe(() => states.push(again.store.getSnapshot().olderLoad));
    while (again.store.getSnapshot().hasOlder) await again.loadOlder();
    expect(shown(again)).toEqual(range(1, 600));
    // Only what is new was asked for, and no older load showed as one.
    expect(server.reads).toEqual([{ since: "e600" }]);
    expect(states).not.toContain("loading");
    again.dispose();
  });

  test("the next older parts are read ahead of the reader, up to a point, and once", async () => {
    const server = fakeServer(3_000);
    const chat = await server.open();
    expect(server.reads).toEqual([{}]);
    await later(60_000);
    const ahead = server.reads.length;
    expect(ahead).toBeGreaterThan(3);
    await later(60_000);
    expect(server.reads.length).toBe(ahead);

    await chat.loadOlder();
    await chat.loadOlder();
    expect(shown(chat).length).toBeGreaterThan(300);
    expect(server.reads.length).toBe(ahead);
    // What was shown is made up for, further up.
    await later(60_000);
    expect(server.reads.length).toBeGreaterThan(ahead);
    chat.dispose();
  });

  test("a chat that went on past one read keeps what it had: only the gap is read", async () => {
    const server = fakeServer(500);
    const before = await server.open();
    while (before.store.getSnapshot().hasOlder) await before.loadOlder();
    before.dispose();
    for (let n = 501; n <= 1_000; n += 1) server.file.push(entry(n));

    server.reads.length = 0;
    const chat = await server.open();
    // The newest messages first, as before.
    expect(shown(chat).at(-1)).toBe("e1000");
    expect(shown(chat)).not.toContain("e500");
    while (chat.store.getSnapshot().hasOlder) await chat.loadOlder();
    expect(shown(chat)).toEqual(range(1, 1_000));
    const oldest = Math.min(
      ...server.reads.flatMap((read) =>
        read.before === undefined ? [] : [Number(read.before.slice(1))],
      ),
    );
    // The last read reached into what was kept; nothing before it was asked for again.
    expect(oldest).toBeGreaterThan(500);
    chat.dispose();
  });

  test("the kept window stays small as a chat goes on, its older half in the history", () => {
    const cache = chatCache(SERVER);
    let held = [entry(1)];
    for (let n = 2; n <= 700; n += 1) {
      held = [...held, entry(n)];
      cache.keepShown(CHAT, {
        entries: held,
        hasOlder: false,
        oldestId: "e1" as never,
        olderEntries: 0,
      });
    }
    const window = cache.window(CHAT)?.window;
    expect(JSON.stringify(window).length).toBeLessThan(2.2 * KEPT_BYTES);
    // Going up part by part from the window gives the whole chat, each entry once.
    let all = idsOf(window?.entries ?? []);
    let at = window?.oldestId as string;
    for (;;) {
      const part = cache.history(CHAT).before(at);
      if (part === null) break;
      expect(part.olderEntries).toBe(Number(String(part.oldestId).slice(1)) - 1);
      all = [...idsOf(part.entries), ...all];
      at = part.oldestId as string;
    }
    expect(all).toEqual(range(1, 700));
    expect(cache.history(CHAT).reach(window?.oldestId as string).missing).toBeNull();
  });

  test("a history past its size lets the oldest go; a cleared file is read again; a chat let go leaves no file", () => {
    const history = chatHistory("s-chat");
    const part = (from: number, to: number) => ({
      entries: Array.from({ length: to - from + 1 }, (_, at) => entry(from + at)),
      hasOlder: from > 1,
      oldestId: `e${from}` as never,
    });
    const parts = Math.ceil(HISTORY_BYTES / 100_000) + 4;
    for (let n = parts; n > 0; n -= 1)
      history.keep(`e${n * 100 + 1}`, part((n - 1) * 100 + 1, n * 100));
    expect(history.before(`e${parts * 100 + 1}`)).not.toBeNull();
    expect(history.before("e101")).toBeNull();
    const bytes = [...files]
      .filter(([key]) => key.includes("s-chat"))
      .reduce((sum, [, text]) => sum + text.length, 0);
    expect(bytes).toBeLessThan(HISTORY_BYTES * 1.05);

    // iOS cleared the caches: nothing is said to be there.
    for (const key of [...files.keys()]) if (!key.endsWith("~parts.json")) files.delete(key);
    expect(history.before(`e${parts * 100 + 1}`)).toBeNull();
    expect(history.reach(`e${parts * 100 + 1}`).missing).toBe(`e${parts * 100 + 1}`);

    history.forget();
    expect([...files.keys()].filter((key) => key.includes("s-chat"))).toEqual([]);
  });

  test("on a slow link the window and what is read ahead are small", async () => {
    for (let at = 0; at < 5; at += 1) linkSpeed.note(64 * 1024, 10_000);
    const server = fakeServer(3_000);
    const chat = await server.open();
    expect(shown(chat).length).toBeLessThan(40);
    await later(120_000);
    // About 192 KB above it, in pieces of 32 KB.
    expect(server.reads.length).toBeLessThan(10);
    chat.dispose();
    for (let at = 0; at < 5; at += 1) linkSpeed.note(1024 * 1024, 100);
  });
});
