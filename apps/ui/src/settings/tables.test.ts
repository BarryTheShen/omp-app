import { describe, expect, test } from "vitest";
import { loadSettingsData } from "./data";
import { newRow, rowsOf, type Table, tableOf, tableValue } from "./tables";

const table = (key: string): Table => tableOf(key) as Table;
/** What a value is after it was shown as rows and saved again. */
const again = (key: string, value: unknown) => {
  const rows = rowsOf(table(key), value);
  return rows === null ? null : tableValue(table(key), rows);
};

describe("omp's settings that are tables", () => {
  test("each of omp's table settings has its rows, and shows omp's default", async () => {
    const records = (await loadSettingsData()).settings.filter((def) => def.type === "record");
    expect(records.length).toBeGreaterThan(5);
    for (const def of records) {
      expect(tableOf(def.key), def.key).toBeDefined();
      expect(rowsOf(table(def.key), def.default), def.key).toEqual([]);
    }
  });

  test("what is shown and saved without a change stays as it was", () => {
    const kept: [string, unknown][] = [
      ["retry.fallbackChains", { default: [], "a/b": ["c/d", "e/f:low"], "local/*": [] }],
      ["tools.approval", { bash: "prompt", edit: "deny" }],
      [
        "bash.patterns",
        [
          { match: "git *", approval: "allow" },
          { match: "git push*", approval: "prompt" },
          { match: "git *", approval: "deny" },
        ],
      ],
      ["task.agentModelOverrides", { task: "a/b", scout: ["a/b", "c/d"] }],
      ["task.agentCompactionThresholdOverrides", { task: 90_000, scout: "80%" }],
      ["providers.maxInFlightRequests", { anthropic: 4 }],
    ];
    for (const [key, value] of kept) expect(again(key, value), key).toEqual({ value });
  });

  test("a value the rows cannot show stays JSON", () => {
    expect(rowsOf(table("tools.approval"), { bash: "sometimes" })).toBeNull();
    expect(rowsOf(table("tools.approval"), { bash: { ask: true } })).toBeNull();
    expect(rowsOf(table("tools.approval"), ["bash"])).toBeNull();
    expect(
      rowsOf(table("bash.patterns"), [{ match: "a", approval: "allow", note: "x" }]),
    ).toBeNull();
    expect(rowsOf(table("retry.fallbackChains"), { default: [{ model: "a" }] })).toBeNull();
  });

  test("rows are saved as omp reads them: empty ones left out, a half one or a name twice refused", () => {
    const tools = table("tools.approval");
    expect(tableValue(tools, [newRow(tools), { name: " bash ", text: "allow" }])).toEqual({
      value: { bash: "allow" },
    });
    expect(
      tableValue(tools, [
        { name: "bash", text: "allow" },
        { name: "bash", text: "deny" },
      ]),
    ).toEqual({ wrong: "bash is listed twice." });
    const chains = table("retry.fallbackChains");
    expect(tableValue(chains, [{ name: "", text: "a/b\n" }])).toEqual({
      wrong: "Enter the role or model of “a/b”.",
    });
    expect(tableValue(chains, [{ name: "default", text: " a/b \n\n c/d " }])).toEqual({
      value: { default: ["a/b", "c/d"] },
    });
    const limits = table("providers.maxInFlightRequests");
    for (const text of ["", "0", "-1", "two", "1.5"])
      expect(tableValue(limits, [{ name: "openai", text }])).toHaveProperty("wrong");
  });
});
