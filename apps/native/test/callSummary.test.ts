import { expect, test } from "bun:test";
import { callSummary } from "../src/callSummary";

test("a call to one of Workbench's tools is about its thread, by name; another tool's line is its arguments' words", () => {
  const args = { id: "my4pqfsty6onxk", text: "**Copied.** The check runs." };
  const names = new Map([["my4pqfsty6onxk", "The backup"]]);
  expect(callSummary("thread_update", args, names)).toBe("The backup · Copied. The check runs.");
  expect(callSummary("thread_read", { id: args.id }, names)).toBe("The backup");
  expect(callSummary("thread_read", {}, names)).toBe("all threads");
  expect(callSummary("bash", { command: "ls  -l" }, names)).toBe("ls -l");
});
