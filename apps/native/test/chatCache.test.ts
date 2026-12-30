/**
 * The chats kept on the phone (`chatCache`): what a relaunch shows before the server answers, which chats count as
 * changed since kept, and the cap on kept windows.
 */
import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import type { FolderPath, SessionFile, ThreadId } from "@omp-app/contracts";
import { files } from "./fakeFiles";

const { chatCache, forgetLoadedChatCache, KEPT_WINDOWS } = await import("../src/chatCache");
const { versionOf } = await import("../../ui/src/chat/keepCurrent");

const SERVER = "https://server.example";
const FOLDER = "/work" as FolderPath;
const id = (n: number) => `chat-${n}` as ThreadId;

function session(n: number, updatedAt = "2026-12-19T00:00:00Z", sizeBytes = 100): SessionFile {
  return {
    id: id(n),
    sessionFile: `/s/${n}.jsonl`,
    version: 3,
    title: `Chat ${n}`,
    displayTitle: `Chat ${n}`,
    firstPrompt: null,
    cwd: FOLDER,
    createdAt: updatedAt,
    updatedAt,
    parentSession: null,
    messageCount: 2,
    assistantTurns: 1,
    sizeBytes,
    status: "complete",
    liveness: "idle",
    subagents: [],
    parseWarnings: [],
  } as unknown as SessionFile;
}

const window = (text: string) => ({
  entries: [{ type: "message", id: "e1", message: { role: "user", content: text } }],
  hasOlder: false,
  oldestId: "e1",
});

/** A relaunch: the app's memory is gone, the phone's files stay. */
const relaunch = () => forgetLoadedChatCache();

// The clock goes back to real time for the files after this one (bundleUpdates' throttle reads it).
afterAll(() => setSystemTime());

beforeEach(() => {
  files.clear();
  relaunch();
  setSystemTime(new Date("2026-12-19T00:00:00Z"));
});

describe("chats kept on the phone", () => {
  test("the list and a chat's window read before show after a relaunch, for that server only", () => {
    const cache = chatCache(SERVER);
    cache.keepLaunch({ folder: FOLDER, home: "/home/me" as FolderPath });
    cache.keepList(FOLDER, { sessions: [session(1)], running: [], pins: [id(1)] });
    cache.keepShown(id(1), window("hello") as never);

    relaunch();
    const again = chatCache(SERVER);
    expect(again.launch()?.folder).toBe(FOLDER);
    expect(again.list(FOLDER)?.sessions.map((each) => each.id)).toEqual([id(1)]);
    expect(again.list(FOLDER)?.pins).toEqual([id(1)]);
    expect(again.window(id(1))?.window.entries).toEqual(window("hello").entries);

    const other = chatCache("https://other.example");
    expect(other.launch()).toBeNull();
    expect(other.list(FOLDER)).toBeNull();
    expect(other.window(id(1))).toBeNull();
  });

  test("a chat counts as changed until its window is kept at its row's version, and again when the row moves on", () => {
    const cache = chatCache(SERVER);
    const first = session(1, "2026-12-19T00:00:00Z", 100);
    cache.keepList(FOLDER, { sessions: [first], running: [], pins: [] });
    expect(cache.stale(first)).toBe(true);

    // Read by the chat itself: stamped with the kept list's row.
    cache.keepShown(id(1), window("hello") as never);
    expect(cache.stale(first)).toBe(false);

    const grown = session(1, "2026-12-19T00:05:00Z", 400);
    expect(cache.stale(grown)).toBe(true);
    cache.keepShown(id(1), window("hello again") as never, versionOf(grown));
    expect(cache.stale(grown)).toBe(false);
  });

  test("a window read for a chat the kept list does not name yet counts as changed", () => {
    const cache = chatCache(SERVER);
    cache.keepShown(id(9), window("new") as never);
    expect(cache.stale(session(9))).toBe(true);
  });

  test(`at most ${KEPT_WINDOWS} windows are kept: the one kept longest ago goes first`, () => {
    const cache = chatCache(SERVER);
    for (let n = 0; n <= KEPT_WINDOWS; n++) {
      setSystemTime(new Date(Date.UTC(2026, 11, 19, 0, n)));
      cache.keepShown(id(n), window(`chat ${n}`) as never);
    }
    expect(cache.window(id(0))).toBeNull();
    expect(cache.window(id(1))?.window.entries).toEqual(window("chat 1").entries);
    expect(cache.window(id(KEPT_WINDOWS))).not.toBeNull();
    expect(
      [...files.keys()].filter((key) => key.endsWith(".json") && !key.endsWith("index.json")),
    ).toHaveLength(KEPT_WINDOWS);
  });

  describe("what a chat showed beyond its file", () => {
    const left = {
      after: "e1",
      rows: [],
      pending: null,
      queue: [],
      stream: null,
      working: true,
      planMode: null,
      agents: { known: [], unread: 0 },
    };
    const names = () => [...files.keys()].filter((name) => !name.endsWith("index.json"));

    test("is kept beside its copy, which stays as builds from before read it", () => {
      const cache = chatCache(SERVER);
      cache.keepShown(id(1), window("hello") as never);
      const before = new Map(files);
      expect(cache.left(id(1))).toBeNull();
      cache.keepLeft(id(1), left);
      for (const [name, content] of before) expect(files.get(name)).toBe(content);
      relaunch();
      expect(chatCache(SERVER).left(id(1))).toEqual(left);
      chatCache(SERVER).keepLeft(id(1), null);
      expect([...files.keys()]).toEqual([...before.keys()]);
    });

    test("one that cannot be read is as none", () => {
      const cache = chatCache(SERVER);
      cache.keepLeft(id(1), left);
      for (const name of names()) files.set(name, "{not json");
      expect(cache.left(id(1))).toBeNull();
      expect(cache.window(id(1))).toBeNull();
    });

    test("of a new chat without a file is kept among the others, still to be read, and goes in its turn", () => {
      const cache = chatCache(SERVER);
      cache.keepList(FOLDER, { sessions: [session(0)], running: [], pins: [] });
      cache.keepLeft(id(0), left);
      expect(cache.stale(session(0))).toBe(true);
      expect(cache.newest(id(0))).toBeNull();
      for (let n = 1; n <= KEPT_WINDOWS; n++) {
        setSystemTime(new Date(Date.UTC(2026, 11, 19, 0, n)));
        cache.keepShown(id(n), window(`chat ${n}`) as never);
      }
      expect(cache.left(id(0))).toBeNull();
      expect(names()).toHaveLength(KEPT_WINDOWS);
    });

    test("goes with a chat that is deleted and with a server that is left, also when its screen goes after", () => {
      const cache = chatCache(SERVER);
      cache.keepShown(id(77), window("secret") as never);
      cache.keepLeft(id(77), left);
      cache.forget(id(77));
      cache.keepShown(id(77), window("secret") as never);
      cache.keepLeft(id(77), left);
      expect(names()).toEqual([]);
      expect(cache.window(id(77))).toBeNull();
      files.clear();
      relaunch();
      cache.keepShown(id(1), window("secret") as never);
      cache.keepLeft(id(1), left);
      expect([...files.keys()]).toEqual([]);
    });
  });

  test("an unreadable index shows nothing kept and is written fresh", () => {
    files.set("documents/chat-cache/index.json", "{not json");
    const cache = chatCache(SERVER);
    expect(cache.list(FOLDER)).toBeNull();
    cache.keepList(FOLDER, { sessions: [session(1)], running: [], pins: [] });
    relaunch();
    expect(chatCache(SERVER).list(FOLDER)?.sessions).toHaveLength(1);
  });
});
