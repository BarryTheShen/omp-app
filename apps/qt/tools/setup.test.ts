import { describe, expect, test } from "bun:test";
import { answerOf, planFor, QUESTIONS } from "../qml/setup.mjs";

const current = {
  look: { themeMode: "dark", style: "tern", groupTools: true, closeAfter: 12 },
  lookTheirs: false,
  config: {},
  notifying: false,
};

describe("the setup questions", () => {
  test("follow the web's ten-step order and preserve each question's answer type", () => {
    expect(QUESTIONS.map(({ id }) => id)).toEqual([
      "uses", "devices", "away", "notify", "themeMode", "style", "groupTools", "closeAfter", "approval", "waitForReset",
    ]);
    expect(answerOf(QUESTIONS[0]!, ["coding", "study"])).toEqual(["coding", "study"]);
    expect(answerOf(QUESTIONS[1]!, ["phone"])).toEqual(["phone"]);
    expect(answerOf(QUESTIONS[2]!, ["true"])).toBe(true);
    expect(answerOf(QUESTIONS[7]!, ["never"])).toBeNull();
    expect(answerOf(QUESTIONS[7]!, ["24"])).toBe(24);
    expect(answerOf(QUESTIONS[9]!, ["false"])).toBe(false);
  });

  test("skipping every question creates no changes but retains the next-step recap", () => {
    expect(planFor({}, current)).toEqual({ changes: [], steps: ["sign-in"] });
  });

  test("combines purposes, then lets explicit answers override the preset", () => {
    const plan = planFor({ uses: ["coding", "study"], approval: "write", waitForReset: true }, current);
    expect(plan.changes).toEqual([
      { where: "omp", key: "defaultThinkingLevel", from: null, to: "high", theirs: false },
      { where: "omp", key: "tools.approvalMode", from: null, to: "write", theirs: false },
      { where: "omp", key: "todo.eager", from: null, to: "default", theirs: false },
      { where: "omp", key: "retry.waitForUsageReset", from: null, to: true, theirs: false },
    ]);
  });

  test("maps app-side answers to look setters and notification choices to the completion setting", () => {
    const plan = planFor({ themeMode: "system", style: "paper", groupTools: false, closeAfter: null, notify: true }, {
      ...current,
      config: { "completion.notify": { value: "off", source: "default" } },
      notifying: false,
    });
    expect(plan.changes).toEqual([
      { where: "look", key: "themeMode", from: "dark", to: "system", theirs: false },
      { where: "look", key: "style", from: "tern", to: "paper", theirs: false },
      { where: "look", key: "groupTools", from: true, to: false, theirs: false },
      { where: "look", key: "closeAfter", from: 12, to: null, theirs: false },
      { where: "omp", key: "completion.notify", from: "off", to: "on", theirs: false },
    ]);
    expect(plan.steps).toEqual(["notifications", "sign-in"]);
  });

  test("does not propose values that already match and leaves notification opt-out unchanged", () => {
    const plan = planFor({ approval: "write", notify: false }, {
      ...current,
      config: {
        "tools.approvalMode": { value: "write", source: "user" },
        "completion.notify": { value: "on", source: "user" },
      },
    });
    expect(plan.changes).toEqual([]);
  });
});
