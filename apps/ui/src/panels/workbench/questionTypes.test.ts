import type { WorkThreadId } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { answerWords, asksOf, toDoWords, typeOf, waitsFor, withMoves } from "./questionTypes";

const TYPES = { one: { "e2/a": "decide", "e2/b": "do" }, two: { "e4/a": "tell" } } as const;
const place = (thread: string, question: string) => ({
  thread: thread as WorkThreadId,
  ask: "e2",
  question,
});
const move = (question: string, type: "decide" | "tell" | "do", thread = "one") => ({
  on: `${thread}:e2/${question}`,
  as: { place: place(thread, question), type },
});

describe("what was pressed and not answered for yet", () => {
  test("shows, the last one on top; a question answered meanwhile gets no type again", () => {
    expect(withMoves(TYPES, [move("a", "tell"), move("a", "do")])).toEqual({
      one: { "e2/a": "do", "e2/b": "do" },
      two: { "e4/a": "tell" },
    });
    expect(withMoves(TYPES, [move("gone", "do"), move("a", "do", "gone"), move("b", "do")])).toBe(
      TYPES,
    );
  });

  test("a question that does not wait has no type", () => {
    expect(typeOf(TYPES, place("one", "b"))).toBe("do");
    expect(typeOf(TYPES, place("one", "answered"))).toBeNull();
    expect(typeOf(null, place("one", "b"))).toBeNull();
  });
});

test("a thread's questions are counted by type, the ones without a type yet as to decide", () => {
  const three = { ...TYPES, one: { ...TYPES.one, "e6/c": "tell" } } as const;
  const asks = (unanswered: number) => asksOf({ id: "one" as WorkThreadId, unanswered }, three);
  expect(asks(3)).toEqual({ decide: 1, tell: 1, do: 1 });
  expect(asks(5)).toEqual({ decide: 3, tell: 1, do: 1 });
  expect(asks(1)).toEqual({ decide: 0, tell: 0, do: 1 });
});

test("a thread's row counts what can be answered and what is to do apart, and never more than wait", () => {
  const row = (unanswered: number) => waitsFor({ id: "one" as WorkThreadId, unanswered }, TYPES);
  expect(row(2)).toEqual({ answer: 1, toDo: 1 });
  // The thread says that one was answered before the types do.
  expect(row(0)).toEqual({ answer: 0, toDo: 0 });
  expect(waitsFor({ id: "one" as WorkThreadId, unanswered: 2 }, null)).toEqual({
    answer: 2,
    toDo: 0,
  });
  expect([answerWords(1), answerWords(2), toDoWords(3), answerWords(0), toDoWords(0)]).toEqual([
    "1 question",
    "2 questions",
    "3 to do yourself",
    null,
    null,
  ]);
});
