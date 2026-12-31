import type { WorkThreadEntry } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { asksIn, opensAt, opensWhereLeft, readingOrder, waitingIn } from "./words";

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
  /** The same moment as the entry before it, give or take: `after` its question by so many seconds. */
  const at = (minute: number, after: number) => ({ at: minute * 60_000 + after * 1_000 });

  test("in the order they were posted: what was written last is at the end, also under a question that waits", () => {
    expect(idsOf(readingOrder(thread(update, ask("one"), message)))).toBe("e1 e2 e3");
    expect(idsOf(readingOrder(thread(ask("one"), update, message, ask("two"), update)))).toBe(
      "e1 e2 e3 e4 e5",
    );
    // Written the moment the question came, your words are still under it.
    expect(idsOf(readingOrder(thread(ask("one"), { ...message, ...at(1, 2) })))).toBe("e1 e2");
  });

  test("a text its chat posted together with its question stands before it, answered or not", () => {
    const together = [ask("one"), { ...update, ...at(1, 1) }, { ...update, ...at(1, 4) }];
    expect(idsOf(readingOrder(thread(...together)))).toBe("e2 e3 e1");
    expect(
      idsOf(readingOrder(thread(...together, answer("e1", "one"), sent("e1", "one"), update))),
    ).toBe("e2 e3 e1 e6");
    // Two questions of one go, and a line about what changed between them.
    const lines = [
      { ...ask("two"), ...at(1, 1) },
      { type: "tags", tags: ["ios"], ...at(1, 1) },
      { ...update, ...at(1, 2) },
    ];
    expect(idsOf(readingOrder(thread(ask("one"), ...lines)))).toBe("e4 e1 e2 e3");
  });

  test("the text of another chat, or one that came later, is not that question's", () => {
    const other = { kind: "chat", threadId: "chat-b", title: "Another chat" };
    expect(idsOf(readingOrder(thread(ask("one"), { ...update, ...at(1, 1), by: other })))).toBe(
      "e1 e2",
    );
    expect(idsOf(readingOrder(thread(ask("one"), { ...update, ...at(1, 6) })))).toBe("e1 e2");
  });
});

test("what a thread still asks: the questions without an answer, and the asks that hold them", () => {
  const entries = thread(ask("one", "two", "three"), ask("four"), sent("e1", "two"), ask("five"));
  const waits = (list: WorkThreadEntry[]) => waitingIn(readingOrder(list), asksIn(list), "open");
  expect(waits([...entries, ...thread(sent("e2", "four"))])).toEqual({
    asks: ["e1", "e4"],
    questions: 3,
  });
  expect(waits(thread(update, message))).toEqual({ asks: [], questions: 0 });
  expect(waitingIn(readingOrder(entries), asksIn(entries), "closed").questions).toBe(0);
});

describe("where a thread opens", () => {
  const opens = (
    entries: WorkThreadEntry[],
    seenMinute: number,
    state: "open" | "closed" = "open",
  ) => opensAt(readingOrder(entries), asksIn(entries), seenMinute * 60_000, state)?.id ?? "its end";

  test("one that waits on you: at the first words you have not read, else at the question", () => {
    const entries = thread(update, message, ask("one"), { type: "tags", tags: ["ios"] }, update);
    expect(opens(entries, 1)).toBe("e3");
    expect(opens(entries, 3)).toBe("e5");
    expect(opens(entries, 0)).toBe("e1");
    expect(opens(entries, 5)).toBe("e3");
  });

  test("a closed one waits for nothing: at its end, its question answered or not", () => {
    expect(opens(thread(update, ask("one"), { type: "closed" }), 5, "closed")).toBe("its end");
  });

  test("one you wrote in after its question: at its end, once nothing in it is new", () => {
    const entries = thread(update, ask("one"), message, update);
    expect(opens(entries, 4)).toBe("its end");
    expect(opens(entries, 3)).toBe("e4");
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
