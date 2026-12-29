/** The rule is omp's: whatever the person set, a chat is summed up where omp would sum it up. */
import { expect, test } from "bun:test";
import {
  resolveThresholdTokens,
  shouldCompact,
} from "@oh-my-pi/pi-agent-core/compaction/compaction";
import { applyModelCompactionThreshold } from "@oh-my-pi/pi-coding-agent/config/compaction-threshold";
import { summedUpAt } from "./summed-up";

type Set = Readonly<Record<string, unknown>>;

const WINDOWS = [1, 7, 8_000, 16_384, 19_000, 32_768, 200_000, 400_000, 1_000_000, 2_000_000];
const NAMES = [
  { provider: "anthropic", id: "claude-opus-5-6" },
  { provider: "anthropic", id: "claude-haiku-5.5" },
  { provider: "openrouter", id: "anthropic/claude-opus-5-6" },
];

/** What omp makes of the same settings, by its own functions. */
function omps(set: Set, contextWindow: number, name: (typeof NAMES)[number]): number | null {
  // As its settings have them where nothing is set.
  const all = { enabled: true, thresholdPercent: -1, thresholdTokens: -1, ...set };
  const { modelThresholds, modelThresholdsEnabled = true, ...rest } = all as Set;
  const settings = applyModelCompactionThreshold(
    rest as unknown as Parameters<typeof applyModelCompactionThreshold>[0] &
      Parameters<typeof resolveThresholdTokens>[1],
    modelThresholdsEnabled === true ? modelThresholds : undefined,
    name,
  );
  return shouldCompact(Number.MAX_SAFE_INTEGER, contextWindow, settings)
    ? resolveThresholdTokens(contextWindow, settings)
    : null;
}

const MODELS = {
  "anthropic/*": 400_000,
  "anthropic/claude-opus-*": "f300000",
  "anthropic/claude-haiku-5.5": "95.5%",
  "openrouter/*": null,
  "openrouter/anthropic/*": 95_000,
};

const SETS: readonly Set[] = [
  {},
  { enabled: false },
  { strategy: "off" },
  { strategy: "handoff" },
  { reserveTokens: 0 },
  { reserveTokens: 16_384 },
  { reserveTokens: 60_000 },
  { thresholdPercent: 0.5 },
  { thresholdPercent: 50 },
  { thresholdPercent: 100 },
  { thresholdTokens: 1 },
  { thresholdTokens: 400_000 },
  { thresholdTokens: 150_000, thresholdPercent: 10 },
  { modelThresholds: MODELS },
  { modelThresholds: MODELS, modelThresholdsEnabled: false },
  { modelThresholds: MODELS, thresholdPercent: 70 },
  { modelThresholds: MODELS, thresholdTokens: 20_000, reserveTokens: 100_000 },
];

test("a chat is summed up where omp sums it up, for every way to set it and windows of any size", () => {
  for (const set of SETS)
    for (const contextWindow of WINDOWS)
      for (const name of NAMES)
        expect({
          set,
          contextWindow,
          name,
          at: summedUpAt({ compaction: set }, { ...name, contextWindow }),
        }).toEqual({ set, contextWindow, name, at: omps(set, contextWindow, name) });
  // Whoever set nothing at all has no `compaction` there.
  expect(summedUpAt({}, { provider: "p", id: "m", contextWindow: 1_000_000 })).toBe(690_000);
});

test("what cannot be read counts as not set", () => {
  const set = {
    modelThresholds: { "p/m": "a lot", "p/*": -3, "*": "120%" },
    thresholdPercent: "50",
    reserveTokens: "none",
  };
  const model = { provider: "p", id: "m", contextWindow: 200_000 };
  expect(summedUpAt({ compaction: set }, model)).toBe(170_000);
  expect(summedUpAt({ compaction: "off" }, model)).toBe(170_000);
});
