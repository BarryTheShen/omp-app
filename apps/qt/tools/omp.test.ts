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
    expect([3, 0, 10, 11, 12, 21].map((hour) => qt.windowWords(hour, 0))).toEqual([
      "between 3 and 5 a.m.",
      "between midnight and 2 a.m.",
      "between 10 a.m. and noon",
      "between 11 a.m. and 1 p.m.",
      "between noon and 2 p.m.",
      "between 9 and 11 p.m.",
    ]);
    // A sentence ending in "a.m." gets no second full stop.
    expect(qt.ended(`moves to it ${qt.windowWords(3, 0)}`)).toBe(
      "moves to it between 3 and 5 a.m.",
    );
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

describe("the server's clock and this computer's", () => {
  const [china, chicago] = [8 * 60, -6 * 60];

  test("an hour of the server's clock is said on the reader's: Chicago's 13:00 is 3 a.m. in China", () => {
    expect(qt.hoursAhead(chicago, china)).toBe(14);
    expect(qt.hoursAhead(china, chicago)).toBe(-14);
    expect(qt.hoursAhead(chicago, chicago)).toBe(0);
    expect([9, 13, 21].map((hour) => qt.hourHere(hour, 14))).toEqual([23, 3, 11]);
    expect(qt.hourHere(3, -14)).toBe(13);
    expect(qt.windowWords(13, 14)).toBe("between 3 and 5 a.m.");
    expect(qt.windowWords(9, 14)).toBe("between 11 p.m. and 1 a.m.");
  });

  test("half an hour off, or a zone not known here, the hours are the server's, and said to be", () => {
    expect(qt.hoursAhead(330, china)).toBeNull();
    expect(qt.hoursAhead(Number.NaN, china)).toBeNull();
    expect(qt.windowWords(3, null)).toBe("between 3 and 5 a.m. on the server's clock");
  });

  test("the dial's keys go around the clock, over the two hours that would end past the server's 11 p.m.", () => {
    const allowed = (hour: number) => qt.mayInstallFrom(hour, 14);
    expect(Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => !allowed(hour))).toEqual([
      12, 13,
    ]);
    expect(qt.nextHour(11, 1, allowed)).toBe(14);
    expect(qt.nextHour(14, -1, allowed)).toBe(11);
    expect(qt.nextHour(23, 1, allowed)).toBe(0);
    expect(qt.nextHour(3, 1, () => false)).toBeUndefined();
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
