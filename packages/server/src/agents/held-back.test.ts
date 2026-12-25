import { expect, test } from "bun:test";
import type { UsageLimitsResult } from "@omp-app/contracts";
import { heldBack } from "./held-back";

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
  expect(heldBack(used, "anthropic")).toContain("61 % of the 5-hour limit is used");
  expect(heldBack(used, "openai-codex")).toBeNull();
  expect(heldBack(used, null)).toContain("61 %");
  expect(heldBack(limits({ anthropic: 59.9 }), "anthropic")).toBeNull();
  // Nothing read yet, or a provider without such a window: nothing holds it back.
  expect(heldBack(undefined, "anthropic")).toBeNull();
  expect(heldBack({ state: "unavailable", reason: "omp gave none" }, null)).toBeNull();
  expect(heldBack(used, "ollama")).toBeNull();
});
