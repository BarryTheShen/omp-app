import type { Watch } from "@omp-app/contracts";
import { describe, expect, it } from "vitest";
import { everyWords, watchWords } from "./words";

const NOW = new Date(2026, 11, 26, 14, 30).getTime();
const HOUR = 3_600_000;
const watch = (change: Partial<Watch>): Watch => ({
  name: "cert",
  about: "The new certificate",
  command: "look",
  thread: null,
  until: null,
  every: null,
  keep: false,
  running: false,
  startedAt: NOW - 10 * 60_000,
  next: null,
  bad: 0,
  over: null,
  ...change,
});
const says = (change: Partial<Watch>): string => watchWords(watch(change), NOW);

describe("a watch's line", () => {
  it("says what it does now", () => {
    expect(says({ running: true })).toBe("Runs since 2:20 PM");
    expect(says({ every: 600_000, next: NOW })).toBe("Looks every 10 min, last 2:20 PM");
    expect(says({ keep: true, next: NOW + 60_000 })).toBe("Starts again 2:31 PM");
    expect(says({ keep: true, running: true, bad: 7, until: NOW + 24 * HOUR })).toBe(
      "Runs since 2:20 PM · 7 errors in a row · until tomorrow 2:30 PM",
    );
    expect(says({ keep: true, running: true, bad: 2 })).toBe("Runs since 2:20 PM");
  });

  it("says how it ended", () => {
    const at = NOW - 24 * HOUR;
    expect(says({ over: { at, how: "well" } })).toBe("Ended yesterday 2:30 PM");
    expect(says({ every: 600_000, over: { at, how: "well" } })).toBe(
      "Found what it looked for yesterday 2:30 PM",
    );
    expect(says({ over: { at, how: "badly" } })).toBe("Ended with an error yesterday 2:30 PM");
    expect(says({ until: at, over: { at, how: "time" } })).toBe(
      "Its time was up yesterday 2:30 PM",
    );
  });

  it("says how often as it was chosen", () => {
    expect([30_000, 90_000, 600_000, 6 * HOUR, 24 * HOUR, 48 * HOUR].map(everyWords)).toEqual([
      "30 s",
      "90 s",
      "10 min",
      "6 h",
      "1 day",
      "2 days",
    ]);
  });
});
