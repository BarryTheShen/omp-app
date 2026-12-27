import { describe, expect, test } from "bun:test";
import { COMPACTION_LABELS } from "@oh-my-pi/pi-coding-agent/session/compaction/labels";
import { compactionOutcome } from "./compaction-outcome";

describe("omp's words for a /compact that finished in the background", () => {
  test("a saved compaction, by any method, with or without its token counts", () => {
    expect(compactionOutcome("Compacted. Tokens: 120000 -> 28000 (saved 92000).")).toBe("saved");
    expect(compactionOutcome("Compacted.")).toBe("saved");
    expect(compactionOutcome("Shaken. Tokens: 9000 -> 4000 (saved 5000).")).toBe("saved");
    // omp's own word for each method's saved result ("Spotlit." since omp 19.8, "Spotlighted." before).
    expect(compactionOutcome(`${COMPACTION_LABELS.spotlight.done}.`)).toBe("saved");
  });

  test("a failed or cancelled compaction, and one with nothing to compact", () => {
    expect(compactionOutcome("Compaction failed: no available model")).toBe("failed");
    expect(compactionOutcome("Shake cancelled")).toBe("failed");
    expect(compactionOutcome("Nothing to compact (session too small)")).toBe("failed");
    expect(compactionOutcome("Nothing to shake")).toBe("failed");
  });

  test("other output is not a compaction result", () => {
    expect(compactionOutcome("Compacting…")).toBeUndefined();
    expect(compactionOutcome("Compacted the notes into one file")).toBeUndefined();
    expect(compactionOutcome("Done.")).toBeUndefined();
    expect(compactionOutcome("Context window: 128000 tokens (5% used)")).toBeUndefined();
  });
});
