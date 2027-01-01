import { afterEach, expect, test } from "vitest";
import { atMoment, clock, day, moment, setHours24 } from "./clock";

const at = (date: number, hour: number, minute = 0, month = 11, year = 2026) =>
  new Date(year, month, date, hour, minute).getTime();
const NOW = at(24, 15, 30);
afterEach(() => setHours24(null));

test("the time of day has no zero in front with AM and PM, and two figures in 24 hours", () => {
  const all = [at(24, 0, 5), at(24, 9, 4), at(24, 12), at(24, 13, 4)];
  setHours24(false);
  expect(all.map(clock)).toEqual(["12:05 AM", "9:04 AM", "12:00 PM", "1:04 PM"]);
  setHours24(true);
  expect(all.map(clock)).toEqual(["00:05", "09:04", "12:00", "13:04"]);
});

test("a moment has its day where that is not today", () => {
  setHours24(false);
  const words = (time: number) => moment(time, NOW);
  expect(words(at(24, 23, 59))).toBe("11:59 PM");
  expect(words(at(25, 0))).toBe("tomorrow 12:00 AM");
  expect(words(at(23, 13, 4))).toBe("yesterday 1:04 PM");
  expect(words(at(18, 13, 4))).toBe("Fri 1:04 PM");
  expect(words(at(17, 13, 4))).toBe("Dec 17, 1:04 PM");
  expect(words(at(31, 9))).toBe("Dec 31, 9:00 AM");
  expect(words(at(3, 9, 0, 0, 2027))).toBe("Jan 3, 9:00 AM");
  expect(words(at(3, 9, 0, 0))).toBe("Jan 3, 2026, 9:00 AM");
  expect(atMoment(at(24, 16), NOW)).toBe("at 4:00 PM");
  expect(atMoment(at(25, 16), NOW)).toBe("tomorrow 4:00 PM");
  expect(day(at(3, 9), NOW)).toBe("Dec 3");
});
