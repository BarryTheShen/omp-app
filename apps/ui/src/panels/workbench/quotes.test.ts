import type { WorkThreadEntry, WorkThreadQuote } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { quoteHead, quoteWords, standsAt } from "./quotes";

const at = new Date(2026, 11, 26, 19, 2).getTime();
const quote = (more: Partial<WorkThreadQuote>): WorkThreadQuote => ({
  title: "Broadcasts",
  at,
  words: "All",
  ...more,
});

test("a quote says where and when, and what it answered", () => {
  expect(quoteHead(quote({ thread: "t1" as never, entry: "e2" }))).toBe(
    "You in “Broadcasts” · Dec 26, 07:02 PM",
  );
  expect(quoteHead(quote({ question: "Who may send one?", later: "e9" }))).toBe(
    "You answered “Who may send one?” in “Broadcasts” · Dec 26, 07:02 PM · you answered anew since",
  );
  expect(quoteHead(quote({ chat: "c1" as never, title: null }))).toBe(
    "You in a chat · Dec 26, 07:02 PM",
  );
});

test("one whose words are gone says so", () => {
  const gone = quote({ thread: "t1" as never, title: null, at: null, words: null });
  expect([quoteHead(gone), quoteWords(gone)]).toEqual([
    "You in a thread",
    "What you wrote there is not kept any more.",
  ]);
});

test("a press on a quoted answer goes to its question", () => {
  const entries = [
    { id: "e2", type: "question" },
    { id: "e3", type: "answer", ask: "e2" },
  ] as unknown as WorkThreadEntry[];
  expect(["e3", "e2", "gone"].map((id) => standsAt(entries, id))).toEqual(["e2", "e2", "gone"]);
});
