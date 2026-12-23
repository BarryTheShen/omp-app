import type { WorkThreadEntry } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { asksIn, opensAt, opensWhereLeft, readingOrder } from "./words";

const chat = { kind: "chat", threadId: "chat-a", title: "A chat" };
const person = { kind: "person" };
/** Entries `e1`, `e2`, …, posted in that order, each a minute after the one before. */
const thread = (...entries: Record<string, unknown>[]) =>
  entries.map((entry, at) => ({
    id: `e${at + 1}`,
    at: (at + 1) * 60_000,
    by: chat,
    ...entry,
  })) as unknown as WorkThreadEntry[];
const ask = (...ids: string[]) => ({
  type: "question",
  questions: ids.map((id) => ({ id, question: `${id}?`, options: [], multi: false })),
});
const sent = (ask: string, ...questionIds: string[]) => ({
  type: "sent",
  ask,
  questionIds,
  by: person,
});
const answer = (ask: string, questionId: string) => ({
  type: "answer",
  ask,
  questionId,
  answer: { picked: ["Yes"], skipped: false },
  by: person,
});
const update = { type: "update", text: "What you need to know first." };
const message = { type: "message", text: "One moment.", by: person };
const idsOf = (entries: readonly WorkThreadEntry[]) => entries.map(({ id }) => id).join(" ");

describe("a thread's entries as they are read", () => {
  test("an ask that waits stands at the end, under the text posted after it", () => {
    const entries = thread({ type: "created", text: "", by: person }, ask("one"), update);
    expect(idsOf(readingOrder(entries))).toBe("e1 e3 e2");
    // Also under what was posted days later, and under your own words; two asks in the order they were asked.
    expect(idsOf(readingOrder(thread(ask("one"), update, message, ask("two"), update)))).toBe(
      "e2 e3 e5 e1 e4",
    );
  });

  test("once every question of it is answered it stands there, and what comes after goes under it", () => {
    const entries = thread(
      ask("one", "two"),
      update,
      answer("e1", "one"),
      sent("e1", "one"),
      update,
      answer("e1", "two"),
      sent("e1", "two"),
      update,
    );
    expect(idsOf(readingOrder(entries.slice(0, 5)))).toBe("e2 e5 e1");
    expect(idsOf(readingOrder(entries))).toBe("e2 e5 e1 e8");
  });
});

describe("where a thread opens", () => {
  const opens = (entries: WorkThreadEntry[], seenMinute: number) =>
    opensAt(readingOrder(entries), asksIn(entries), seenMinute * 60_000)?.id ?? "its end";

  test("one that waits on you: at the first words you have not read, else at the question", () => {
    const entries = thread(update, message, ask("one"), { type: "tags", tags: ["ios"] }, update);
    expect(opens(entries, 1)).toBe("e5");
    expect(opens(entries, 0)).toBe("e1");
    expect(opens(entries, 5)).toBe("e3");
  });

  test("where it was left, while the entry is there and nothing new came to read", () => {
    const entries = readingOrder(thread(update, message, update));
    const left = { entry: "e2", under: -40 };
    expect(opensWhereLeft(entries, 5 * 60_000, left)).toBe(true);
    expect(opensWhereLeft(entries, 5 * 60_000, undefined)).toBe(false);
    expect(opensWhereLeft(entries, 5 * 60_000, { entry: "gone", under: 0 })).toBe(false);
    expect(opensWhereLeft(entries, 60_000, left)).toBe(false);
  });

  test("any other at its end", () => {
    expect(opens(thread(update, update), 0)).toBe("its end");
    expect(opens(thread(ask("one"), update, sent("e1", "one"), update), 0)).toBe("its end");
  });
});
