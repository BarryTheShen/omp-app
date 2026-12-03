import { describe, expect, test } from "bun:test";
import type { RoleModel } from "@omp-app/contracts/chat-host";
import { rolesInUse } from "../src/rolesInUse";

const role = (name: string, modelId: string, thinkingLevel: string | null): RoleModel =>
  ({ role: name, provider: "anthropic", modelId, name: modelId, thinkingLevel }) as RoleModel;

const roles = [
  role("default", "sonnet", null),
  role("slow", "opus", "high"),
  role("plan", "opus", "low"),
];

describe("which role the chat runs", () => {
  test("a role that names a level is in use only at that level; one that names none, at any", () => {
    const opus = { provider: "anthropic", id: "opus" };
    expect(rolesInUse(roles, opus, "high").map((each) => each.role)).toEqual(["slow"]);
    expect(rolesInUse(roles, opus, "low").map((each) => each.role)).toEqual(["plan"]);
    expect(rolesInUse(roles, opus, "medium")).toEqual([]);
    expect(
      rolesInUse(roles, { provider: "anthropic", id: "sonnet" }, "off").map((each) => each.role),
    ).toEqual(["default"]);
  });

  test("another provider's model of the same id, or no model yet, is no role", () => {
    expect(rolesInUse(roles, { provider: "openai", id: "opus" }, "high")).toEqual([]);
    expect(rolesInUse(roles, null, "high")).toEqual([]);
  });
});
