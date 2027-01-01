import type { WorkThreadSummary } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { dueOf, dueWords } from "./etas";

/** A moment where the test runs. */
const at = (day: number, hour: number, minute = 0): number =>
  new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(24, 11);

test("names the time with its day, unless it is today's; a week on with the date", () => {
  expect(dueWords({ at: at(24, 12, 30) }, NOW)).toEqual({ text: "by 12:30 PM", late: false });
  expect(dueWords({ at: at(25, 9) }, NOW).text).toBe("by tomorrow 9:00 AM");
  expect(dueWords({ at: at(26, 20) }, NOW).text).toBe("by Sat 8:00 PM");
  expect(dueWords({ at: at(31, 9) }, NOW).text).toBe("by Dec 31, 9:00 AM");
});

test("says what was promised first once it moved", () => {
  expect(dueWords({ at: at(24, 14), was: at(24, 12, 30) }, NOW).text).toBe(
    "by 2:00 PM, was 12:30 PM",
  );
  expect(dueWords({ at: at(26, 20), was: at(24, 12, 30) }, NOW).text).toBe(
    "by Sat 8:00 PM, was 12:30 PM",
  );
  expect(dueWords({ at: at(26, 20), was: at(26, 9) }, NOW).text).toBe(
    "by Sat 8:00 PM, was 9:00 AM",
  );
});

test("says that it passed", () => {
  expect(dueWords({ at: at(24, 10, 30) }, NOW)).toEqual({ text: "due 10:30 AM", late: true });
  expect(dueWords({ at: at(23, 20) }, NOW).text).toBe("due yesterday 8:00 PM");
});

test("an open thread that does not wait on the reader says it, and no other", () => {
  const thread = { id: "one", state: "open", unanswered: 0 } as unknown as WorkThreadSummary;
  const etas = { one: { at: at(24, 12, 30) } };
  expect(dueOf(thread, etas, NOW)?.text).toBe("by 12:30 PM");
  expect(dueOf({ ...thread, unanswered: 1 }, etas, NOW)).toBeNull();
  expect(dueOf({ ...thread, state: "closed" }, etas, NOW)).toBeNull();
  expect(dueOf(thread, {}, NOW)).toBeNull();
});
