import { expect, test } from "vitest";
import { noAgentsSaid } from "./agentsSaid";

test("a chat whose subagents are not read yet is not said to have none", () => {
  expect(noAgentsSaid(null)).toBe("Reading the subagents…");
  expect(noAgentsSaid(0)).toMatch(/^No subagents in this chat yet\./);
});
