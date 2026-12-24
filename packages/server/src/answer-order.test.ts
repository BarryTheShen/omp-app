import { expect, test } from "bun:test";
import { chatSessionEventStream, SessionFilePath, StreamKey, ThreadId } from "@omp-app/contracts";
import { chatAnswersInOrder } from "./answer-order";

const chat = ThreadId.parse("chat-1");
const file = SessionFilePath.parse("/sessions/chat-1.jsonl");
const order = chatAnswersInOrder((threadId) => (threadId === chat ? file : undefined));
const following = new Map([
  [StreamKey.parse("A0.threads/changed"), 1],
  [chatSessionEventStream(ThreadId.parse("chat-2")), 1],
  [chatSessionEventStream(chat), 1],
]);

test("a chat's own answers keep their place among its events", () => {
  const own = chatSessionEventStream(chat);
  const request = { port: "A0.chatSession", method: "request", args: { threadId: chat } };
  expect(order.chatOf(request, following)).toBe(own);
  const window = {
    port: "A1.sessionFileStore",
    method: "readEntryWindow",
    args: { sessionFile: file },
  };
  expect(order.chatOf(window, following)).toBe(own);
});

test("everything else may go first: other ports, chats not followed, older messages and opened outputs", () => {
  const may = (port: string, method: string, args: unknown, follows = following) =>
    expect(order.chatOf({ port, method, args }, follows)).toBeUndefined();
  may("A0.threads", "open", { threadId: chat });
  may("A0.chatSession", "request", { threadId: chat }, new Map());
  may("A0.chatSession", "prepareNew", { folderPath: "/f" });
  may("A1.sessionFileStore", "readEntryWindow", { sessionFile: file, before: "e1" });
  may("A1.sessionFileStore", "readEntryWindow", { sessionFile: "/sessions/other.jsonl" });
  may("A1.sessionFileStore", "readEntryOutput", { sessionFile: file, entryId: "e1" });
});
