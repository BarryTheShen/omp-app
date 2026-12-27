/**
 * The background refresh of the chats kept on the phone (`chatRefresh`): it reads only the chats that changed since
 * they were kept, pinned ones first, within its limit and deadline. Over a slow link each read costs seconds.
 */
import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  type SessionFile,
  SessionFileStore,
  SessionPinStore,
  type ThreadId,
} from "@omp-app/contracts";
import { openChats } from "../src/openChats";
import { files } from "./fakeFiles";

const { chatCache, forgetLoadedChatCache } = await import("../src/chatCache");
const { phoneCopies, refreshChats } = await import("../src/chatRefresh");
const { chatsToKeep, refreshGrown } = await import("../../ui/src/chat/keepCurrent");

const FOLDER = "/work" as FolderPath;
const SERVER = "https://server.example";

function session(n: number, updatedAt: string, sizeBytes = 100): SessionFile {
  return {
    id: `chat-${n}` as ThreadId,
    sessionFile: `/s/${n}.jsonl`,
    updatedAt,
    sizeBytes,
  } as unknown as SessionFile;
}

/** A server whose folder holds `sessions` and `pins`; each window read is recorded, and what it was asked `since`. */
function fakeServer(state: {
  sessions: SessionFile[];
  pins: string[];
  since?: boolean;
  /** It reads several windows at once; the files named here it leaves out, and those of `still` have nothing new. */
  batch?: { readonly leftOut?: readonly string[]; readonly still?: readonly string[] };
}) {
  const reads: string[] = [];
  const sinces: (string | undefined)[] = [];
  const batches: string[][] = [];
  const client = {
    harnesses: [],
    hasCapability: (key: string) =>
      (key === "host.window-since" && state.since === true) ||
      (key === "host.windows-batch" && state.batch !== undefined),
    port: (port: unknown) => {
      if (port === SessionFileStore)
        return {
          listSessions: async () => ({ sessions: state.sessions, nextCursor: null, running: [] }),
          readEntryWindow: async (args: { sessionFile: string; since?: string }) => {
            reads.push(args.sessionFile);
            sinces.push(args.since);
            if (args.since !== undefined)
              return {
                sessionFile: args.sessionFile,
                leafId: null,
                fileLastId: null,
                entries: [{ type: "message", id: `new after ${args.since}` }],
                oldestId: `new after ${args.since}`,
                hasOlder: true,
                since: "found" as const,
              };
            return {
              sessionFile: args.sessionFile,
              leafId: null,
              fileLastId: null,
              entries: [{ type: "message", id: `${args.sessionFile}#e` }],
              oldestId: `${args.sessionFile}#e`,
              hasOlder: false,
            };
          },
          readEntryWindows: async (args: {
            windows: { sessionFile: string; since?: string }[];
          }) => {
            batches.push(args.windows.map((each) => each.sessionFile));
            return {
              windows: args.windows.map(({ sessionFile, since }) =>
                state.batch?.leftOut?.includes(sessionFile) === true
                  ? null
                  : {
                      sessionFile,
                      leafId: null,
                      fileLastId: null,
                      entries:
                        state.batch?.still?.includes(sessionFile) === true
                          ? []
                          : [{ type: "message", id: `new after ${since}` }],
                      oldestId: null,
                      hasOlder: true,
                      since: "found" as const,
                    },
              ),
            };
          },
        };
      if (port === SessionPinStore)
        return {
          list: async () => ({
            pins: state.pins.map((sessionId) => ({ sessionId })),
            revision: "1",
          }),
        };
      throw new Error("unexpected port");
    },
  };
  return { client: client as unknown as AppClient, reads, sinces, batches };
}

// The clock goes back to real time for the files after this one (bundleUpdates' throttle reads it).
afterAll(() => setSystemTime());

beforeEach(() => {
  files.clear();
  forgetLoadedChatCache();
  setSystemTime(new Date("2026-12-19T00:00:00Z"));
});

describe("background refresh of kept chats", () => {
  test("running chats come first, then pinned ones, then the newest", () => {
    const sessions = [
      { ...session(1, "2026-12-17T01:00:00Z"), turn: "running" as const },
      session(2, "2026-12-19T03:00:00Z"),
      session(3, "2026-12-18T00:00:00Z"),
      session(4, "2026-12-19T02:00:00Z"),
      session(5, "2026-12-19T01:00:00Z"),
    ];
    expect(chatsToKeep(sessions, new Set(["chat-3"]), 4).map((each): string => each.id)).toEqual([
      "chat-1",
      "chat-3",
      "chat-2",
      "chat-4",
    ]);
  });

  test("what came after the kept chats is read together; a chat never kept, and one the answer left out, on its own", async () => {
    const state = {
      sessions: [session(1, "2026-12-19T01:00:00Z"), session(2, "2026-12-19T02:00:00Z")],
      pins: [],
      since: true,
      batch: { leftOut: ["/s/2.jsonl"] },
    };
    const server = fakeServer(state);
    const cache = chatCache(SERVER);
    await refreshChats(server.client, cache, FOLDER);
    expect([server.reads, server.batches]).toEqual([["/s/2.jsonl", "/s/1.jsonl"], []]);
    server.reads.length = 0;
    state.sessions = [1, 2, 3].map((n) => session(n, `2026-12-19T0${n + 3}:00:00Z`));
    expect(await refreshChats(server.client, cache, FOLDER)).toBe(3);
    expect(server.batches).toEqual([["/s/2.jsonl", "/s/1.jsonl"]]);
    expect(server.reads).toEqual(["/s/3.jsonl", "/s/2.jsonl"]);
    expect(cache.window("chat-1" as ThreadId)?.window.entries.map((entry) => entry.id)).toEqual([
      "/s/1.jsonl#e",
      "new after /s/1.jsonl#e",
    ]);
    expect(await refreshChats(server.client, cache, FOLDER)).toBe(0);
  });

  test("chats that grow while others are on screen get what is new in one read; the rest is asked again", async () => {
    const sessions = [1, 2, 3, 4].map((n) => session(n, `2026-12-19T0${n}:00:00Z`));
    const state = {
      sessions,
      pins: [],
      since: true,
      batch: { leftOut: ["/s/2.jsonl"], still: ["/s/4.jsonl"] },
    };
    const server = fakeServer(state);
    const cache = chatCache(SERVER);
    await refreshChats(server.client, cache, FOLDER);
    server.reads.length = 0;
    const onScreen = { threadId: "chat-3" };
    openChats(server.client).add(onScreen);
    const neverKept = session(9, "2026-12-19T09:00:00Z");
    const written = files.get("documents/chat-cache/index.json");
    const done = await refreshGrown(server.client, phoneCopies(server.client, cache), [
      ...sessions,
      neverKept,
    ]);
    expect(server.batches).toEqual([["/s/1.jsonl", "/s/2.jsonl", "/s/4.jsonl"]]);
    expect(server.reads).toEqual([]);
    expect([...done].sort() as string[]).toEqual(["chat-1", "chat-3", "chat-4", "chat-9"]);
    expect(cache.newest("chat-1" as ThreadId)).toBe("new after /s/1.jsonl#e");
    expect(cache.newest("chat-4" as ThreadId)).toBe("/s/4.jsonl#e");
    expect(files.get("documents/chat-cache/index.json")).not.toBe(written);
  });

  test("a server that reads one window at a time is not asked for every step of a running chat", async () => {
    const state = { sessions: [session(1, "2026-12-19T01:00:00Z")], pins: [], since: true };
    const server = fakeServer(state);
    const cache = chatCache(SERVER);
    await refreshChats(server.client, cache, FOLDER);
    server.reads.length = 0;
    expect(
      await refreshGrown(server.client, phoneCopies(server.client, cache), state.sessions),
    ).toEqual(["chat-1"] as never);
    expect(server.reads).toEqual([]);
  });

  test("a second refresh reads only the chats whose file changed since", async () => {
    const state = {
      sessions: [session(1, "2026-12-19T01:00:00Z"), session(2, "2026-12-19T02:00:00Z")],
      pins: [],
    };
    const server = fakeServer(state);
    const cache = chatCache(SERVER);
    expect(await refreshChats(server.client, cache, FOLDER)).toBe(2);
    expect(cache.window("chat-1" as ThreadId)?.window.entries).toHaveLength(1);
    expect(cache.list(FOLDER)?.sessions).toHaveLength(2);

    expect(await refreshChats(server.client, cache, FOLDER)).toBe(0);

    state.sessions = [session(1, "2026-12-19T01:00:00Z"), session(2, "2026-12-19T04:00:00Z", 900)];
    server.reads.length = 0;
    expect(await refreshChats(server.client, cache, FOLDER)).toBe(1);
    expect(server.reads).toEqual(["/s/2.jsonl"]);
  });

  test("a chat open on the same connection is left to itself, and read again once it closed", async () => {
    const state = {
      sessions: [session(1, "2026-12-19T01:00:00Z"), session(2, "2026-12-19T02:00:00Z")],
      pins: [],
    };
    const server = fakeServer(state);
    const cache = chatCache(SERVER);
    // A new chat on screen has no id yet, and is no chat of the list.
    const onScreen = { threadId: "chat-2" };
    openChats(server.client).add(onScreen).add({ threadId: null });
    expect(await refreshChats(server.client, cache, FOLDER)).toBe(1);
    expect(server.reads).toEqual(["/s/1.jsonl"]);
    openChats(server.client).delete(onScreen);
    expect(await refreshChats(server.client, cache, FOLDER)).toBe(1);
    expect(server.reads).toEqual(["/s/1.jsonl", "/s/2.jsonl"]);
  });

  test("a kept chat that went on is read from its newest kept entry, and what is new joins it", async () => {
    const state = { sessions: [session(1, "2026-12-19T01:00:00Z")], pins: [], since: true };
    const server = fakeServer(state);
    const cache = chatCache(SERVER);
    await refreshChats(server.client, cache, FOLDER);
    for (const hour of ["02", "03"]) {
      state.sessions = [session(1, `2026-12-19T${hour}:00:00Z`)];
      expect(await refreshChats(server.client, cache, FOLDER)).toBe(1);
    }
    const first = "/s/1.jsonl#e";
    expect(server.sinces).toEqual([undefined, first, `new after ${first}`]);
    const kept = cache.window("chat-1" as ThreadId)?.window;
    expect(kept?.entries.map((entry) => entry.id)).toEqual([
      first,
      `new after ${first}`,
      `new after new after ${first}`,
    ]);
    // Still the chat's start: what is new says nothing of what is above it.
    expect([kept?.oldestId, kept?.hasOlder]).toEqual([first as never, false]);
  });

  test("two reads of a chat at once keep what is new once, in its order", async () => {
    const state = { sessions: [session(1, "2026-12-19T01:00:00Z")], pins: [], since: true };
    const server = fakeServer(state);
    const cache = chatCache(SERVER);
    await refreshChats(server.client, cache, FOLDER);
    state.sessions = [session(1, "2026-12-19T02:00:00Z")];
    await Promise.all([
      refreshChats(server.client, cache, FOLDER),
      refreshChats(server.client, cache, FOLDER),
    ]);
    const first = "/s/1.jsonl#e";
    expect(server.sinces).toEqual([undefined, first, first]);
    const kept = () => cache.window("chat-1" as ThreadId)?.window.entries.map((entry) => entry.id);
    expect(kept()).toEqual([first, `new after ${first}`]);
    // The slower read went further: only what the copy lacks joins it.
    const more = [{ id: `new after ${first}` }, { id: "newest" }];
    await phoneCopies(server.client, cache).keep(
      "chat-1" as ThreadId,
      { entries: more, oldestId: null, hasOlder: true, since: "found" } as never,
      undefined,
    );
    expect(kept()).toEqual([first, `new after ${first}`, "newest"]);
  });

  test("it stops at its limit, and at its deadline", async () => {
    const sessions = Array.from({ length: 12 }, (_, n) =>
      session(n, `2026-12-19T${String(n).padStart(2, "0")}:00:00Z`),
    );
    const server = fakeServer({ sessions, pins: [] });
    expect(await refreshChats(server.client, chatCache(SERVER), FOLDER, { limit: 3 })).toBe(3);
    expect(server.reads).toEqual(["/s/11.jsonl", "/s/10.jsonl", "/s/9.jsonl"]);

    files.clear();
    forgetLoadedChatCache();
    const late = fakeServer({ sessions, pins: [] });
    expect(
      await refreshChats(late.client, chatCache(SERVER), FOLDER, { deadline: Date.now() - 1 }),
    ).toBe(0);
  });
});
