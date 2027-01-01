import { describe, expect, test } from "bun:test";
import type { RunningChat, SessionFilePath, ThreadId } from "@omp-app/contracts";
import { Inbox } from "../../ui/src/inbox/inbox";
import { lastSeen } from "../../ui/src/lastSeen";
import type { Known, PageOver } from "../src/inboxFeed";
import "./fakeFiles";
import "./fakeReactNative";

const { feedInbox, inFront, NOTHING_IN_FRONT } = await import("../src/inboxFeed");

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
  for (const list of lists)
    known = feedInbox(inbox, known, list, { chat: currentId as ThreadId | null, near: [] });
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

  test("an agent's chat is no Done row for each of its turns, but one while it asks you", () => {
    lastSeen("agents").set({ agents: [{ id: "mail", folder: "/agents/mail/home" }], atWork: 3 });
    const its = (state: RunningChat["state"]) => [
      { ...chat("a", state), folder: "/agents/mail/home" } as RunningChat,
    ];
    expect(run([its("working"), its("idle")])).toEqual([]);
    expect(news([its("working"), its("idle"), its("waiting")])).toEqual(["a:waiting"]);
    expect(run([its("working"), its("idle"), its("waiting")])).toEqual(["a:waiting"]);
  });

  test("an idle chat first seen idle, or paused, says nothing", () => {
    expect(run([[chat("a", "idle"), chat("b", "paused")]])).toEqual([]);
    expect(run([[chat("a", "working")], [chat("a", "paused")]])).toEqual([]);
  });
});

/** The banner's news over the lists in turn, as "id:state". */
function news(lists: readonly (readonly RunningChat[])[], currentId: string | null = null) {
  const told: string[] = [];
  let known: Known = new Map();
  for (const list of lists)
    known = feedInbox(
      new Inbox(),
      known,
      list,
      { chat: currentId as ThreadId | null, near: [] },
      (item) => told.push(`${item.chat.threadId}:${item.state}`),
    );
  return told;
}

describe("the banner's news of other chats", () => {
  test("a chat that starts waiting, or ends its turn, is news once", () => {
    expect(news([[chat("a", "working")], [chat("a", "waiting")], [chat("a", "waiting")]])).toEqual([
      "a:waiting",
    ]);
    expect(news([[chat("a", "working")], [chat("a", "idle")], [chat("a", "idle")]])).toEqual([
      "a:done",
    ]);
  });

  test("a chat seen first already waiting is news too", () => {
    expect(news([[], [chat("a", "waiting")]])).toEqual(["a:waiting"]);
  });

  test("the chat on screen is no news", () => {
    expect(
      news([[chat("a", "working")], [chat("a", "waiting")], [chat("a", "idle")]], "a"),
    ).toEqual([]);
  });

  /** What is told of a chat that is open under `pages` as it asks something, and as its turn ends. */
  const toldUnder = (...pages: readonly (string | PageOver)[]) => {
    const over = pages.map((page) => (typeof page === "string" ? { name: page } : page));
    const inbox = new Inbox();
    const told: string[] = [];
    for (const state of ["waiting", "idle"] as const) {
      const known = feedInbox(inbox, new Map(), [chat("a", "working")], NOTHING_IN_FRONT);
      feedInbox(inbox, known, [chat("a", state)], inFront(over, "a" as ThreadId, []), (item) =>
        told.push(item.state),
      );
    }
    expect(inbox.getSnapshot().some(({ state }) => state === "done")).toBe(told.includes("done"));
    return told;
  };
  const thread = (chatId: string | null) => ({ name: "Thread", params: { chatId } });

  test("the chat on show, or asking over itself, is not told of", () => {
    expect(toldUnder("Chat")).toEqual([]);
    expect(toldUnder("Chat", "Questions")).toEqual([]);
    expect(toldUnder("Chat", thread("a"), "Questions")).toEqual([]);
  });

  test("under a page of its own it is told that it waits, and not that its turn ended", () => {
    expect(toldUnder("Chat", thread("a"))).toEqual(["waiting"]);
    expect(toldUnder("Chat", { name: "Helper", params: { chat: "a" } })).toEqual(["waiting"]);
    expect(toldUnder("Chat", "Files", "File")).toEqual(["waiting"]);
    expect(toldUnder("Chat", thread("a"), "File")).toEqual(["waiting"]);
  });

  test("under any other page both are told", () => {
    expect(toldUnder("Chat", "Dashboard")).toEqual(["waiting", "done"]);
    expect(toldUnder("Chat", "Dashboard", thread(null), "File")).toEqual(["waiting", "done"]);
    expect(toldUnder("Chat", thread("b"))).toEqual(["waiting", "done"]);
    expect(toldUnder("Chat", "Settings")).toEqual(["waiting", "done"]);
  });

  test("a chat beside the one in use is told as it waits, not as it ends", () => {
    const front = inFront([{ name: "Chat" }], "b" as ThreadId, ["a" as ThreadId]);
    expect(front).toEqual({ chat: "b" as ThreadId, near: ["a" as ThreadId] });
  });
});
