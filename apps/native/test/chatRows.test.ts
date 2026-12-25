/** The chat list's rows: their marks, pinned first, and the chats running in other folders. */
import { describe, expect, test } from "bun:test";
import type { RunningChat, SessionFile } from "@omp-app/contracts";
import { chatRows, keepRows } from "../src/chatRows";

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
