/** The chat list's rows: their marks, pinned first, and the chats running in other folders. */
import { describe, expect, test } from "bun:test";
import type { RunningChat, SessionFile } from "@omp-app/contracts";
import { chatRows, keepRows, lastingRows } from "../src/chatRows";

const session = (id: string, title: string): SessionFile =>
  ({
    id,
    sessionFile: `/chats/${id}.jsonl`,
    title,
    displayTitle: null,
    firstPrompt: null,
    cwd: "/work",
    updatedAt: "2026-12-01T10:00:00.000Z",
  }) as unknown as SessionFile;

const runningChat = (threadId: string, folder: string, state: RunningChat["state"]): RunningChat =>
  ({ threadId, folder, title: `${threadId} title`, sessionFile: null, state }) as RunningChat;

const base = {
  folder: "/work" as never,
  sessions: [session("a", "Alpha"), session("b", "Beta"), session("c", "Gamma")],
  starting: [],
  running: new Set<never>(),
  pinned: new Set(["c"] as never[]),
  continuing: new Set<never>(),
  persistent: new Set<never>(),
};

describe("the chat list", () => {
  test("marks each chat by what it does now: waiting for you, paused, running, or nothing when idle", () => {
    const { rows } = chatRows({
      ...base,
      runningChats: [
        runningChat("a", "/work", "waiting"),
        runningChat("b", "/work", "paused"),
        runningChat("c", "/work", "idle"),
      ],
    });
    expect(rows.map((row) => [String(row.id), row.mark])).toEqual([
      ["c", null],
      ["a", "waiting"],
      ["b", "paused"],
    ]);
  });

  test("pinned chats come first, and a chat running in another folder is listed apart with its folder", () => {
    const { rows, elsewhere } = chatRows({
      ...base,
      runningChats: [runningChat("z", "/other", "working"), runningChat("y", "/other", "idle")],
    });
    expect(String(rows[0]?.id)).toBe("c");
    // An idle one is kept alive and does nothing.
    expect(elsewhere.map((row) => [String(row.id), String(row.elsewhere), row.mark])).toEqual([
      ["z", "/other", "running"],
      ["y", "/other", null],
    ]);
  });

  test("a chat the app continues after its usage limit is marked so, unless something it does now says more", () => {
    const { rows } = chatRows({
      ...base,
      continuing: new Set(["a", "b"] as never[]),
      runningChats: [runningChat("b", "/work", "waiting")],
    });
    expect(rows.map((row) => [String(row.id), row.mark])).toEqual([
      ["c", null],
      ["a", "continuing"],
      ["b", "waiting"],
    ]);
  });

  test("a persistent agent has a row of its own kind, with its folder when that is another, and stands in no other list", () => {
    const ids = ["b", "z", "s"] as never[];
    const now = {
      ...base,
      persistent: new Set(ids),
      runningChats: [
        runningChat("b", "/work", "waiting"),
        runningChat("z", "/other", "working"),
        runningChat("s", "/work", "working"),
      ],
    };
    const { rows, elsewhere } = chatRows(now);
    expect(rows.map((row) => String(row.id))).toEqual(["c", "a"]);
    expect(elsewhere).toEqual([]);
    const agents = lastingRows(
      [
        {
          chat: ids[1] as never,
          session: { ...session("z", "The network"), cwd: "/other" } as never,
          toAll: true,
          requests: true,
        },
        { chat: ids[0] as never, session: session("b", "Beta"), toAll: false },
        // On its first reply: no file yet, so the name is what omp is asked.
        { chat: ids[2] as never, session: null, toAll: false },
      ],
      now,
    );
    expect(
      agents.map((row) => [row.title, row.elsewhere, row.mark, row.toAll, row.file !== null]),
    ).toEqual([
      ["The network", "/other", "running", true, true],
      ["Beta", null, "waiting", false, true],
      ["s title", null, "running", false, false],
    ] as never);
    expect(agents.map(({ requests }) => requests)).toEqual([true, undefined, undefined]);
  });

  test("a persistent agent whose program ended before it had a file does not work", () => {
    const [row] = lastingRows([{ chat: "gone" as never, session: null, toAll: false }], {
      folder: "/work",
      running: new Set(),
      runningChats: [],
      continuing: new Set(),
    } as never);
    expect([row?.mark, row?.running]).toEqual([null, false]);
  });

  test("a read that brought one chat's news leaves the other rows as they were, and one with none the whole list", () => {
    const read = (title: string) =>
      chatRows({
        ...base,
        sessions: [session("a", title), session("b", "Beta")],
        runningChats: [],
      }).rows;
    const before = read("Alpha");
    expect(keepRows(before, read("Alpha"))).toBe(before);
    const after = keepRows(before, read("Alpha, renamed"));
    expect(after.map((row) => before.includes(row))).toEqual([false, true]);
    expect(after[0]?.title).toBe("Alpha, renamed");
  });
});
