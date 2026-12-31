import { expect, test } from "bun:test";
import { chatSessionEventStream, ThreadId } from "@omp-app/contracts";
import { ReadChats } from "./read-chats";
import { EventReplayHub } from "./replay";

const chat = ThreadId.parse("chat-1");

function setUp() {
  const replay = new EventReplayHub();
  const busy = new Set<ThreadId>();
  const readChats = new ReadChats(replay, (threadId) => busy.has(threadId));
  const told: (readonly ThreadId[])[] = [];
  readChats.subscribe(() => told.push(readChats.list()));
  return {
    readChats,
    told,
    says: () => replay.publish(chatSessionEventStream(chat), { text: "more" }),
    works: () => {
      busy.add(chat);
      readChats.works(chat);
    },
    rests: () => busy.delete(chat),
  };
}

test("a chat read at its end is told of once, until it works again", () => {
  const { readChats, told, says, works, rests } = setUp();
  says();
  says();
  readChats.report({ threadId: chat, shown: 2 });
  readChats.report({ threadId: chat, shown: 2 });
  expect(told).toEqual([[chat]]);
  works();
  says();
  rests();
  expect(told).toEqual([[chat], []]);
});

test("one that shows less than was said, or is said late of a chat that works again, is not read", () => {
  const { readChats, told, says, works, rests } = setUp();
  says();
  says();
  readChats.report({ threadId: chat, shown: 1 });
  works();
  readChats.report({ threadId: chat, shown: 2 });
  says();
  rests();
  readChats.report({ threadId: chat, shown: 2 });
  expect(told).toEqual([]);
});
