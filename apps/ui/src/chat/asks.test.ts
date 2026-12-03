import type { ApproveDialog } from "@omp-app/contracts/chat-host";
import { describe, expect, test } from "vitest";
import {
  type AskQuestion,
  approvalChoices,
  askAnswer,
  canSubmitAsk,
  goOnStep,
  NOTHING_CHOSEN,
  reviewLine,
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
      words: "Submit still sends the rest",
    });
  });

  test("the button to go on: Skip while unanswered, Next, then Submit on Review", () => {
    const chosen = [picked("SQLite"), NOTHING_CHOSEN];
    expect(goOnStep([one, two], chosen, 0)).toEqual({ label: "Next", last: false });
    expect(goOnStep([one, two], chosen, 1)).toEqual({ label: "Skip", last: false });
    expect(goOnStep([one, two], chosen, 2)).toEqual({ label: "Submit", last: true });
    expect(goOnStep([one], [picked("Postgres")], 0)).toEqual({ label: "Submit", last: true });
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
    expect(approvalChoices(prompt).map((choice) => [choice.label, choice.kind])).toEqual([
      ["Allow in this folder", "other"],
      ["Always allow in this folder", "other"],
      ["Approve Once", "once"],
      ["Allow for this session", "other"],
      ["Deny", "deny"],
    ]);
    expect(
      approvalChoices({ ...prompt, grants: [], session: undefined }).map((choice) => choice.label),
    ).toEqual(["Approve", "Deny"]);
  });
});
