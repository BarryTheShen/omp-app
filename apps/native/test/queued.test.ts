/** The order of the rows above the box: what waits for the reply's end (`queuedMessages`). */
import { expect, test } from "bun:test";
import { withAppNotice } from "@omp-app/contracts";
import { queuedMessages } from "../src/queued";

test("your own messages come before notices, the one just sent among them", () => {
  const notice = (words: string) => withAppNotice("thread", words);
  const queue = {
    steering: [notice("one"), notice("two"), notice("three")],
    followUp: ["after this"],
    images: { steering: [], followUp: [[{} as never]] },
  };
  const going = [{ sendId: "send-1", text: "just sent", queue: "steering", images: [] }] as const;
  const rows = queuedMessages(queue, going);
  expect(rows.map((row) => (row.notice === null ? row.message : "notice"))).toEqual([
    "after this",
    "just sent",
    "notice",
    "notice",
    "notice",
  ]);
  expect(rows.map((row) => [row.pictures, row.going]).slice(0, 2)).toEqual([
    [1, false],
    [0, true],
  ]);
  expect(new Set(rows.map((row) => row.key)).size).toBe(5);
});
