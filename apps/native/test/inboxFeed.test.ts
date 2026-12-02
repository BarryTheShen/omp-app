import { describe, expect, test } from "bun:test";
import type { RunningChat, SessionFilePath, ThreadId } from "@omp-app/contracts";
import { Inbox } from "../../ui/src/inbox/inbox";
import { feedInbox, type Known } from "../src/inboxFeed";

const chat = (
  id: string,
  state: RunningChat["state"],
  title: string | null = `Chat ${id}`,
): RunningChat =>
  ({
    threadId: id as ThreadId,
    folder: "/work",
    title,
    sessionFile: `/work/.omp/${id}.jsonl` as SessionFilePath,
    state,
  }) as RunningChat;

/** Feeds the lists in turn, as the running chats change on the server. */
function run(lists: readonly (readonly RunningChat[])[], currentId: string | null = null) {
  const inbox = new Inbox();
  let known: Known = new Map();
  for (const list of lists) known = feedInbox(inbox, known, list, currentId as ThreadId | null);
  return inbox.getSnapshot().map((entry) => `${entry.threadId}:${entry.state}`);
}

describe("the phone's inbox, from the running chats", () => {
  test("a turn that ends in another chat is a Done row", () => {
    expect(run([[chat("a", "working")], [chat("a", "idle")]])).toEqual(["a:done"]);
  });

  test("a turn that ends in the chat on screen is no row: it is being looked at", () => {
    expect(run([[chat("a", "working")], [chat("a", "idle")]], "a")).toEqual([]);
  });

  test("a chat that waits is a row while it waits, and goes once answered", () => {
    expect(run([[chat("a", "waiting")]])).toEqual(["a:waiting"]);
    expect(run([[chat("a", "waiting")], [chat("a", "working")]])).toEqual([]);
  });

  test("a waiting chat that leaves the running list waits for nobody", () => {
    expect(run([[chat("a", "waiting")], []])).toEqual([]);
  });

  test("an idle chat first seen idle, or paused, says nothing", () => {
    expect(run([[chat("a", "idle"), chat("b", "paused")]])).toEqual([]);
    expect(run([[chat("a", "working")], [chat("a", "paused")]])).toEqual([]);
  });
});
