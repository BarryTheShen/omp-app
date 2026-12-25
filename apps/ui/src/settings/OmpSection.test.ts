import { describe, expect, test } from "vitest";
import { dialHourWords } from "./HourDial";
import {
  everyWords,
  hoursAhead,
  installHours,
  menuChoices,
  NIGHT_PRESETS,
  nightsLabel,
  windowWords,
} from "./ompUpdates";

describe("Settings → App → omp's words for the update schedule", () => {
  test("how often, as a person says it", () => {
    expect(everyWords(1)).toBe("Every night");
    expect(everyWords(2)).toBe("Every second night");
    expect(everyWords(3)).toBe("Every third night");
    expect(everyWords(5)).toBe("Every 5 nights");
    expect(everyWords(7)).toBe("Every week");
    expect(everyWords(14)).toBe("Every 2 weeks");
  });

  test("the install's two hours, as the night job says them, across noon and midnight", () => {
    expect(windowWords(3)).toBe("between 3 and 5 a.m.");
    expect(windowWords(0)).toBe("between midnight and 2 a.m.");
    expect(windowWords(10)).toBe("between 10 a.m. and noon");
    expect(windowWords(11)).toBe("between 11 a.m. and 1 p.m.");
    expect(windowWords(12)).toBe("between noon and 2 p.m.");
    expect(windowWords(21)).toBe("between 9 and 11 p.m.");
  });

  test("an hour of the server's clock is said on the reader's: Chicago's 13:00 is 3 a.m. in China", () => {
    const [winter, summer] = [new Date("2026-12-25T04:00:00Z"), new Date("2026-07-01T04:00:00Z")];
    const [china, chicago] = [8 * 60, -6 * 60];
    expect(hoursAhead("America/Chicago", winter, china)).toBe(14);
    expect(hoursAhead("America/Chicago", summer, china)).toBe(13);
    // At the server's midnight.
    expect(hoursAhead("America/Chicago", new Date("2026-12-25T06:00:00Z"), china)).toBe(14);
    expect(hoursAhead("Asia/Shanghai", winter, chicago)).toBe(-14);
    expect(hoursAhead("America/Chicago", winter, chicago)).toBe(0);
    expect(windowWords(13, 14)).toBe("between 3 and 5 a.m.");
    expect(windowWords(8, 14)).toBe("between 10 p.m. and midnight");
    expect(windowWords(9, 14)).toBe("between 11 p.m. and 1 a.m.");
    expect(windowWords(3, -14)).toBe("between 1 and 3 p.m.");
    // The day's order here, without the two hours that would end past the server's 11 p.m.
    const hours = installHours(14);
    expect(hours).toHaveLength(22);
    expect(hours[0]).toEqual({ value: 10, label: "between midnight and 2 a.m." });
    expect(hours[3]).toEqual({ value: 13, label: "between 3 and 5 a.m." });
    expect(hours.at(-1)).toEqual({ value: 9, label: "between 11 p.m. and 1 a.m." });
  });

  test("a zone that is half an hour off, or not known here, leaves the hours on the server's clock and says so", () => {
    const now = new Date("2026-12-25T04:00:00Z");
    expect(hoursAhead("Asia/Kolkata", now, 8 * 60)).toBeNull();
    expect(hoursAhead("Mars/Olympus", now, 8 * 60)).toBeNull();
    expect(hoursAhead(null)).toBeNull();
    expect(windowWords(3, null)).toBe("between 3 and 5 a.m. on the server's clock");
    expect(installHours(null)[0]).toEqual({
      value: 0,
      label: "between midnight and 2 a.m. on the server's clock",
    });
  });

  test("the dial reads each hour out on a 12-hour clock", () => {
    expect([0, 1, 11, 12, 13, 21].map(dialHourWords)).toEqual([
      "12 a.m.",
      "1 a.m.",
      "11 a.m.",
      "12 p.m.",
      "1 p.m.",
      "9 p.m.",
    ]);
  });
});

describe("the menu of how often", () => {
  const labels = (value: number) =>
    menuChoices(NIGHT_PRESETS, value, nightsLabel).map((row) => row.label);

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
