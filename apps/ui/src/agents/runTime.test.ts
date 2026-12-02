import { describe, expect, it } from "vitest";
import { markRunTime, runTimeAt } from "./runTime";

describe("a subagent's run time between omp's reports", () => {
  it("counts on from the last report while the agent runs", () => {
    const mark = markRunTime(null, 60_000, 1_000_000, true);
    expect(runTimeAt(mark, 1_000_000, true)).toBe(60_000);
    expect(runTimeAt(mark, 1_007_000, true)).toBe(67_000);
  });

  it("does not go back when the next report is behind what was shown", () => {
    const first = markRunTime(null, 60_000, 1_000_000, true);
    // Shown 70 s by now; omp's next report says 68 s.
    const next = markRunTime(first, 68_000, 1_010_000, true);
    expect(runTimeAt(next, 1_010_000, true)).toBe(70_000);
    // It counts on from the report once that passes what was shown.
    expect(runTimeAt(next, 1_013_000, true)).toBe(71_000);
  });

  it("shows omp's own figure once the agent has stopped", () => {
    const first = markRunTime(null, 60_000, 1_000_000, true);
    const done = markRunTime(first, 64_000, 1_010_000, false);
    expect(runTimeAt(done, 1_050_000, false)).toBe(64_000);
  });
});
