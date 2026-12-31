import {
  WORK_THREAD_ANSWERED_IN_CHAT,
  WORK_THREAD_WENT_AHEAD,
  WORK_THREAD_WITHDRAWN,
  type WorkThreadAnswer,
  type WorkThreadQuestion,
} from "@omp-app/contracts";
import { expect, test } from "vitest";
import { leftWith, withdrawnFor } from "./leftWords";
import { EMPTY_DRAFT } from "./round";

const question = (id: string): WorkThreadQuestion => ({
  id,
  question: `${id}?`,
  options: [{ label: "Yes" }, { label: "No" }],
  multi: false,
});
const answer = (more: Partial<WorkThreadAnswer>): WorkThreadAnswer => ({
  picked: [],
  skipped: false,
  ...more,
});

test("words written to a question that ended without them are found, a choice alone and one's own answers are not", () => {
  const half = { ...EMPTY_DRAFT, typed: "Half a na" };
  const answers = new Map([
    ["back", answer({ skipped: true, note: `${WORK_THREAD_WITHDRAWN} It has a name by now.` })],
    ["ahead", answer({ picked: ["Yes"], note: `${WORK_THREAD_WENT_AHEAD} say so.` })],
    ["said", answer({ typed: "Yes", note: WORK_THREAD_ANSWERED_IN_CHAT })],
    ["skipped", answer({ skipped: true })],
    ["theirs", answer({ picked: ["No"], note: "As before" })],
    ["chosen", answer({ skipped: true, note: `${WORK_THREAD_WITHDRAWN} Too late.` })],
  ]);
  const asked = [...answers.keys(), "open"].map(question);
  const kept = {
    ...Object.fromEntries(asked.map(({ id }) => [id, half])),
    chosen: { ...EMPTY_DRAFT, picked: ["Yes"] },
  };
  expect(leftWith(asked, answers, kept, () => false).map((left) => left.question.id)).toEqual([
    "back",
    "ahead",
    "said",
  ]);
  expect(leftWith(asked, undefined, kept, () => true)).toEqual([]);
  expect(withdrawnFor(answers.get("back"))).toBe("It has a name by now.");
  expect(withdrawnFor(answers.get("skipped"))).toBeNull();
});

test("words of the person's that lost to another answer of theirs are found where they were sent from", () => {
  const asked = [question("order"), question("name")];
  const kept = {
    order: { ...EMPTY_DRAFT, typed: "By date " },
    name: { ...EMPTY_DRAFT, note: "Short" },
  };
  const sentHere = (more: Partial<WorkThreadAnswer>) =>
    leftWith(asked, new Map([["order", answer(more)]]), kept, () => true).map(
      (left) => left.question.id,
    );
  expect(sentHere({ typed: "By date" })).toEqual([]);
  expect(sentHere({ typed: "By name" })).toEqual(["order"]);
  expect(sentHere({ picked: ["Yes"] })).toEqual(["order"]);
  expect(sentHere({ skipped: true })).toEqual([]);
});
