import { expect, test } from "bun:test";
import type { UsageLimitsResult } from "@omp-app/contracts";
import { heldBack, lastGood } from "./held-back";

const NOW = Date.parse("2026-12-25T15:00:00Z");

const limits = (used: Readonly<Record<string, number>>): UsageLimitsResult => ({
  state: "ready",
  fetchedAt: "2026-12-25T15:00:00Z",
  providers: Object.entries(used).map(([providerId, usedPercent]) => ({
    providerId,
    windows: [
      {
        label: "5h",
        usedPercent,
        durationMs: 5 * 3_600_000,
        resetsAt: "2026-12-25T17:00:00Z",
        accounts: 1,
      },
    ],
  })),
});

test("from 60 % of its provider's 5-hour window an agent begins nothing; an unknown provider counts as the fullest", () => {
  const used = limits({ anthropic: 61.7, "openai-codex": 20 });
  expect(heldBack(used, "anthropic", NOW)).toContain("61 % of the 5-hour limit is used");
  expect(heldBack(used, "openai-codex", NOW)).toBeNull();
  expect(heldBack(used, null, NOW)).toContain("61 %");
  expect(heldBack(limits({ anthropic: 59.9 }), "anthropic", NOW)).toBeNull();
  // Not to be read, or a provider without such a window: nothing holds it back.
  expect(heldBack({ state: "unavailable", reason: "omp gave none" }, null, NOW)).toBeNull();
  expect(heldBack(used, "ollama", NOW)).toBeNull();
});

test("a reading that failed lets nothing begin past 60 %; the window's own end does", () => {
  const used = limits({ anthropic: 90 });
  const kept = lastGood(used, { state: "unavailable", reason: "omp did not answer" });
  expect(kept).toBe(used);
  expect(heldBack(used, "anthropic", NOW + 119 * 60_000)).toContain("90 %");
  expect(heldBack(used, "anthropic", NOW + 120 * 60_000)).toBeNull();
  expect(heldBack(used, null, NOW + 120 * 60_000)).toBeNull();
  const fresh = limits({ anthropic: 5 });
  expect(lastGood(used, fresh)).toBe(fresh);
});
