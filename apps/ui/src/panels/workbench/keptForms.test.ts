import { expect, test } from "vitest";
import { type Draft, withoutAnswers } from "./keptForms";

const draft = (typed: string): Draft => ({ picked: [], typed, note: undefined, skipped: false });

test("answers that went leave what is written for the other questions", () => {
  const kept = { order: draft("after"), change: draft("not finis") };
  expect(withoutAnswers(kept, ["order"])).toEqual({ change: draft("not finis") });
  expect(withoutAnswers(kept, ["order", "change"])).toBeNull();
});
