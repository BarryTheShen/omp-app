import { describe, expect, test } from "bun:test";
import { interviewPrompt as webPrompt, readProposal as webRead } from "../../ui/src/setup/proposal";
import {
  interviewPrompt,
  PROPOSAL_LANGUAGE,
  proposalPlan,
  readProposal,
} from "../qml/proposal.mjs";

const def = (key: string, over: Record<string, unknown>) => ({
  key,
  tab: "interaction",
  group: null,
  label: key,
  description: "",
  ...over,
});
const DEFS = [
  def("tools.approvalMode", {
    type: "enum",
    values: ["always-ask", "write", "yolo"],
    default: "yolo",
    label: "Ask first",
  }),
  def("retry.waitForUsageReset", { type: "boolean", default: false }),
  def("todo.remindersMax", {
    type: "number",
    choices: [
      { value: "1", label: "1" },
      { value: "3", label: "3" },
    ],
    default: 1,
  }),
  def("hindsight.apiToken", { type: "string", secret: true }),
  def("compaction.idleEnabled", { type: "boolean", terminalOnly: true }),
  def("task.agentModelOverrides", { type: "record", tab: "tasks" }),
  def("theme.dark", { type: "string", tab: "appearance", default: "titanium" }),
] as never[];
const PROPOSALS = [
  JSON.stringify([
    { key: "tools.approvalMode", value: "write", why: "You review file changes" },
    { key: "tools.approvalMode", value: "yolo" },
    { key: "retry.waitForUsageReset", value: "yes" },
    { key: "todo.remindersMax", value: 3 },
    { key: "todo.remindersMax", value: 7 },
    { key: "hindsight.apiToken", value: "x" },
    { key: "no.such", value: 1 },
    null,
  ]),
  "not json",
  '{"key":"x"}',
];

describe("a chat's proposed settings", () => {
  test("are read as the web reads them, and asked for with the web's words", () => {
    for (const text of PROPOSALS)
      expect(readProposal(text, DEFS)).toEqual(webRead(text, DEFS) as never);
    expect(interviewPrompt(DEFS)).toBe(webPrompt(DEFS));
    expect(PROPOSAL_LANGUAGE).toBe("omp-app-setup");
  });

  test("become changes from the values in force; one already in force is none, one you set yourself is marked", () => {
    const text = JSON.stringify([
      { key: "tools.approvalMode", value: "write", why: "You review file changes" },
      { key: "retry.waitForUsageReset", value: false },
      { key: "todo.remindersMax", value: 3 },
    ]);
    const { changes, left } = proposalPlan(text, DEFS, {
      "todo.remindersMax": { source: "global", value: 1 },
    });
    expect(left).toEqual([]);
    expect(changes).toEqual([
      {
        where: "omp",
        key: "tools.approvalMode",
        from: "yolo",
        to: "write",
        theirs: false,
        why: "You review file changes",
        label: "Ask first",
      },
      {
        where: "omp",
        key: "todo.remindersMax",
        from: 1,
        to: 3,
        theirs: true,
        why: "",
        label: "todo.remindersMax",
      },
    ]);
  });
});
