import type { FolderPath, RunningChat, ThreadId } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { transitions } from "./feed";

const chat = (id: string, state: RunningChat["state"]): RunningChat => ({
  threadId: id as ThreadId,
  folder: "/work" as FolderPath,
  title: id,
  sessionFile: null,
  state,
});

/** What changed, in short: who waits, who no longer does, whose turn is done. */
function told(before: readonly RunningChat[], after: readonly RunningChat[]) {
  const { waiting, done } = transitions(before, after);
  const named = (waits: boolean) =>
    waiting.filter((each) => each.waits === waits).map((each) => each.chat.threadId);
  return { waits: named(true), over: named(false), done: done.map((each) => each.threadId) };
}

test("a chat waits from when the server says so until it says otherwise, or the chat is gone", () => {
  expect(told([], [chat("a", "waiting")])).toEqual({ waits: ["a"], over: [], done: [] });
  expect(told([chat("a", "waiting")], [chat("a", "waiting")]).waits).toEqual(["a"]);
  expect(told([chat("a", "waiting")], [chat("a", "working")])).toEqual({
    waits: [],
    over: ["a"],
    done: [],
  });
  expect(told([chat("a", "waiting")], []).over).toEqual(["a"]);
});

test("a turn is done when its chat rests or its process is gone; a pause, a question or a start is no end", () => {
  const worked = [chat("a", "working")];
  expect(told(worked, [chat("a", "idle")]).done).toEqual(["a"]);
  expect(told(worked, []).done).toEqual(["a"]);
  expect(told(worked, [chat("a", "paused")]).done).toEqual([]);
  expect(told(worked, [chat("a", "waiting")]).done).toEqual([]);
  expect(told(worked, worked).done).toEqual([]);
  expect(told([], [chat("a", "idle")]).done).toEqual([]);
  // The first read of a page tells nobody that a chat that rests has ended.
  expect(told([chat("a", "idle")], []).done).toEqual([]);
});
