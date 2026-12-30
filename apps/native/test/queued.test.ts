/** The order of the rows above the box: what waits for the reply's end (`queuedMessages`). */
import { expect, test } from "bun:test";
import { withAppNotice } from "@omp-app/contracts";
import { queuedMessages } from "../src/queued";

test("your own messages come before notices, the one just sent among them", () => {
  const notice = (words: string) => withAppNotice("thread", words);
  const queue = {
    taken: [{ text: "the reply has it", images: [] }],
    steering: [notice("one"), notice("two"), notice("three")],
    followUp: ["after this"],
    images: { steering: [], followUp: [[{} as never]] },
  };
  const going = [
    { sendId: "send-1", text: "after that", queue: "followUp", images: [] },
    { sendId: "send-2", text: "just sent", queue: "steering", images: [] },
  ] as const;
  const rows = queuedMessages(queue, going);
  expect(rows.map((row) => (row.notice === null ? row.message : "notice"))).toEqual([
    "the reply has it",
    "just sent",
    "after this",
    "after that",
    "notice",
    "notice",
    "notice",
  ]);
  expect(rows.map((row) => [row.pictures, row.going, row.taken]).slice(0, 4)).toEqual([
    [0, false, true],
    [0, true, false],
    [1, false, false],
    [0, true, false],
  ]);
  expect(new Set(rows.map((row) => row.key)).size).toBe(7);
});
