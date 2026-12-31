import { expect, test } from "vitest";
import {
  type Draft,
  isOtherLabel,
  withChoice,
  withOther,
  withoutAnswers,
  withoutSent,
} from "./keptForms";

const draft = (typed: string): Draft => ({ picked: [], typed, note: undefined, skipped: false });

test("answers that went leave what is written for the other questions", () => {
  const kept = { order: draft("after"), change: draft("not finis") };
  expect(withoutAnswers(kept, ["order"])).toEqual({ change: draft("not finis") });
  expect(withoutAnswers(kept, ["order", "change"])).toBeNull();
});

test("an answer written further after its Send stays", () => {
  const sent = { order: draft("by date"), change: draft("yes") };
  expect(withoutSent({ ...sent, change: draft("yes, but later") }, sent)).toEqual({
    change: draft("yes, but later"),
  });
  expect(withoutSent({ ...sent }, sent)).toBeNull();
});

test("with one answer to give, a choice and what is written in Other… take each other's place", () => {
  const recommended: Draft = { ...draft(""), picked: ["Saved"], typed: undefined };
  const written = withOther(recommended, "Later", false);
  expect(written).toMatchObject({ picked: [], typed: "Later" });
  expect(withChoice(written, "Saved", false)).toMatchObject({
    picked: ["Saved"],
    typed: undefined,
  });
});

test("where several may be picked, Other… is one more", () => {
  const two = withOther(
    { ...draft(""), picked: ["Web", "Phone"], typed: undefined },
    "Watch",
    true,
  );
  expect(two).toMatchObject({ picked: ["Web", "Phone"], typed: "Watch" });
  expect(withChoice(two, "Web", true)).toMatchObject({ picked: ["Phone"], typed: "Watch" });
  expect(withOther(two, undefined, true)).toMatchObject({
    picked: ["Web", "Phone"],
    typed: undefined,
  });
});

test("a choice that is only Other is the card's own", () => {
  expect(["Other", "Other…", " other: ", "Other phone"].map(isOtherLabel)).toEqual([
    true,
    true,
    true,
    false,
  ]);
});
