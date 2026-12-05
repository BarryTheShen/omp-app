// Settings → App → omp's words in the Qt app (`qml/omp.mjs`), held to the web app's own cases (`OmpSection.test.ts`
// for `OmpSection.tsx` and `HourDial.tsx`).
import { describe, expect, test } from "bun:test";
import * as qt from "../qml/omp.mjs";

describe("Settings → App → omp's words for the update schedule", () => {
  test("how often, as a person says it", () => {
    expect([1, 2, 3, 5, 7, 14].map(qt.everyWords)).toEqual([
      "Every night",
      "Every second night",
      "Every third night",
      "Every 5 nights",
      "Every week",
      "Every 2 weeks",
    ]);
  });

  test("the install's two hours, as the night job says them, across noon and midnight", () => {
    expect([3, 0, 10, 11, 12, 21].map(qt.windowWords)).toEqual([
      "between 3 and 5 a.m.",
      "between midnight and 2 a.m.",
      "between 10 a.m. and noon",
      "between 11 a.m. and 1 p.m.",
      "between noon and 2 p.m.",
      "between 9 and 11 p.m.",
    ]);
    // A sentence ending in "a.m." gets no second full stop.
    expect(qt.ended(`moves to it ${qt.windowWords(3)}`)).toBe("moves to it between 3 and 5 a.m.");
    expect(qt.ended("is ready")).toBe("is ready.");
  });

  test("the dial reads each hour out on a 12-hour clock, a.m. outside and p.m. inside", () => {
    expect([0, 1, 11, 12, 13, 21].map(qt.dialHourWords)).toEqual([
      "12 a.m.",
      "1 a.m.",
      "11 a.m.",
      "12 p.m.",
      "1 p.m.",
      "9 p.m.",
    ]);
    const center = qt.DIAL.size / 2;
    expect(qt.dialPoint(0)).toEqual({ x: center, y: center - qt.DIAL.outer });
    expect(qt.dialPoint(12)).toEqual({ x: center, y: center - qt.DIAL.inner });
    const three = qt.dialPoint(3);
    expect(Math.round(three.x)).toBe(center + qt.DIAL.outer);
    expect(Math.round(three.y)).toBe(center);
  });
});

describe("the menu of how often", () => {
  const labels = (value: number) =>
    qt
      .menuChoices(qt.NIGHT_PRESETS, value, qt.nightsLabel)
      .map((row: { label: string }) => row.label);

  test("a preset set: the presets and Custom… only", () => {
    expect(labels(3)).toEqual([
      "Every night",
      "Every 2 nights",
      "Every 3 nights",
      "Every week",
      "Every 2 weeks",
      "Custom…",
    ]);
  });

  test("a value set by Custom… is a row of its own in its place, so the menu shows what is set", () => {
    expect(labels(5)).toEqual([
      "Every night",
      "Every 2 nights",
      "Every 3 nights",
      "Every 5 nights",
      "Every week",
      "Every 2 weeks",
      "Custom…",
    ]);
  });
});
