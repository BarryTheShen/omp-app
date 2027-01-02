import type { WorkThreadQuote } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { type Here, quoteHead, quoteRef, quoteWords } from "./quotes";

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

test("its reference is short: who, where when it is not here, and the time, with the day when that is not today", () => {
  const here = { thread: "t1", chat: "c1" } as unknown as Here;
  const said = (more: Record<string, unknown>, now = at + 3_600_000) =>
    quoteRef(quote(more as Partial<WorkThreadQuote>), here, now);
  expect(said({ thread: "t1", entry: "e2" })).toBe("You, 07:02 PM");
  expect(said({ thread: "t1", entry: "e2" }, at + 86_400_000)).toBe("You, Dec 26, 07:02 PM");
  expect(said({ chat: "c1" })).toBe("You in the chat, 07:02 PM");
  expect(said({ thread: "t2", entry: "e2" })).toBe("You in “Broadcasts”, 07:02 PM");
  expect(said({ chat: "c2", title: null, at: null })).toBe("You in a chat");
});
