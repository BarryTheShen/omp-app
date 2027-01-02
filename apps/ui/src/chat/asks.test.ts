import type { ApproveDialog } from "@omp-app/contracts/chat-host";
import { describe, expect, test } from "vitest";
import {
  type AskQuestion,
  approvalChoices,
  askAnswer,
  canSubmitAsk,
  goesOnByItself,
  goOnStep,
  NOTHING_CHOSEN,
  reviewLine,
  stepFrom,
  withOther,
} from "./asks";

const one: AskQuestion = {
  id: "db",
  question: "Which database?",
  options: [{ label: "SQLite" }, { label: "Postgres" }],
};
const two: AskQuestion = {
  id: "tests",
  question: "Tests?",
  options: [{ label: "Yes" }],
  multi: true,
};
const picked = (label: string) => ({ ...NOTHING_CHOSEN, picked: [label] });

describe("asks", () => {
  test("a lone single-answer question cannot be sent empty; with several, Submit sends the rest", () => {
    expect(canSubmitAsk([one], [NOTHING_CHOSEN])).toBe(false);
    expect(canSubmitAsk([one], [picked("SQLite")])).toBe(true);
    expect(canSubmitAsk([one, two], [NOTHING_CHOSEN, NOTHING_CHOSEN])).toBe(true);
    expect(reviewLine([one, two], [picked("SQLite"), NOTHING_CHOSEN])).toEqual({
      unanswered: 1,
      words: "You can still submit the rest",
    });
  });

  test("the button to go on: Skip while unanswered, Next, then Submit; it never ends all the questions", () => {
    const chosen = [picked("SQLite"), NOTHING_CHOSEN];
    expect(goOnStep([one, two], chosen, 0)).toEqual({ label: "Next", last: false });
    expect(goOnStep([one, two], chosen, 1)).toEqual({ label: "Skip", last: false });
    expect(goOnStep([one, two], chosen, 2)).toEqual({ label: "Submit", last: true });
    expect(goOnStep([one], [picked("Postgres")], 0)).toEqual({ label: "Submit", last: true });
    expect(goOnStep([one], [NOTHING_CHOSEN], 0)).toEqual({ label: "Submit", last: true });
  });

  test("an answer leads to the next question without one, and from the last to all the answers", () => {
    const three = [one, two, one];
    const second = [picked("SQLite"), picked("Yes"), NOTHING_CHOSEN];
    expect(stepFrom(three, [picked("SQLite"), NOTHING_CHOSEN, NOTHING_CHOSEN], 0)).toBe(1);
    // One changed afterwards does not walk through those that are answered.
    expect(stepFrom(three, second, 0)).toBe(2);
    expect(stepFrom(three, [...second.slice(0, 2), picked("Postgres")], 0)).toBe(3);
    // Skipped: on to the next, whatever it has.
    expect(stepFrom(three, [NOTHING_CHOSEN, picked("Yes"), NOTHING_CHOSEN], 0)).toBe(1);
  });

  test("only one answer that needs no look at a preview goes on by itself", () => {
    expect(goesOnByItself(one)).toBe(true);
    expect(goesOnByItself(two)).toBe(false);
    expect(goesOnByItself({ ...one, options: [{ label: "A", preview: "```x```" }] })).toBe(false);
  });

  test("the answer omp gets: typed answers and notes trimmed, empty ones left out", () => {
    expect(
      askAnswer(
        [one, two],
        [
          { picked: [], typed: "  DuckDB ", note: " fast " },
          { ...NOTHING_CHOSEN, typed: " " },
        ],
      ),
    ).toEqual({
      answers: [
        { id: "db", selectedOptions: [], customInput: "DuckDB", note: "fast" },
        { id: "tests", selectedOptions: [] },
      ],
    });
  });

  test("an approval's choices in omp's order: grants, their always, Approve Once, the session's, Deny", () => {
    const prompt: ApproveDialog["prompt"] = {
      compact: "Run bash?",
      full: "Run bash?\nls",
      session: "Allow for this session",
      grants: [
        {
          scope: "folder",
          label: "Allow in this folder",
          alwaysLabel: "Always allow in this folder",
        },
      ],
    };
    expect(approvalChoices({ prompt }).map((choice) => [choice.label, choice.kind])).toEqual([
      ["Allow in this folder", "other"],
      ["Always allow in this folder", "other"],
      ["Approve Once", "once"],
      ["Allow for this session", "other"],
      ["Deny", "deny"],
    ]);
    expect(
      approvalChoices({ prompt: { ...prompt, grants: [], session: undefined } }).map(
        (choice) => choice.label,
      ),
    ).toEqual(["Approve", "Deny"]);
  });
});

test("an answer of your own is there again after a tap on an option beside it", () => {
  const typed = { ...withOther(NOTHING_CHOSEN, true, []), typed: "neither, and here is why" };
  const slipped = withOther(typed, false, ["SQLite"]);
  // It does not go with the option.
  expect(slipped).toMatchObject({ picked: ["SQLite"], typed: undefined });
  expect(withOther(slipped, true, [])).toMatchObject({
    picked: [],
    typed: "neither, and here is why",
  });
  expect(withOther(NOTHING_CHOSEN, true, []).typed).toBe("");
});
