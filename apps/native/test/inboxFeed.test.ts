import { describe, expect, test } from "bun:test";
import type { RunningChat, SessionFilePath, ThreadId } from "@omp-app/contracts";
import { Inbox } from "../../ui/src/inbox/inbox";
import { lastSeen } from "../../ui/src/lastSeen";
import type { Known } from "../src/inboxFeed";
import "./fakeFiles";
import "./fakeReactNative";

const { feedInbox, showsChat } = await import("../src/inboxFeed");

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
    known = feedInbox(new Inbox(), known, list, currentId as ThreadId | null, (item) =>
      told.push(`${item.chat.threadId}:${item.state}`),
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

  test("the chat under another page is not looked at: what it asks is told", () => {
    const id = "a" as ThreadId;
    const told = (page: string) => {
      const news: string[] = [];
      const inbox = new Inbox();
      const known = feedInbox(inbox, new Map(), [chat("a", "working")], id);
      feedInbox(inbox, known, [chat("a", "waiting")], showsChat(page) ? id : null, ({ state }) =>
        news.push(state),
      );
      return news;
    };
    expect(told("Chat")).toEqual([]);
    expect(told("Questions")).toEqual([]);
    expect(told("Dashboard")).toEqual(["waiting"]);
  });
});
