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
  expect(leftWith(asked, answers, kept).map((left) => left.question.id)).toEqual([
    "back",
    "ahead",
    "said",
  ]);
  expect(leftWith(asked, undefined, kept)).toEqual([]);
  expect(withdrawnFor(answers.get("back"))).toBe("It has a name by now.");
  expect(withdrawnFor(answers.get("skipped"))).toBeNull();
});
