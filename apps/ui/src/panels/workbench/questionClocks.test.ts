import { WORK_THREAD_WENT_AHEAD } from "@omp-app/contracts";
import { expect, it } from "vitest";
import { clockWords, wentAhead } from "./questionClocks";

it("says when a question goes ahead in the reader's own day", () => {
  const now = new Date(2026, 11, 26, 9, 0).getTime();
  const words = (day: number, hour: number) =>
    clockWords({ at: new Date(2026, 11, day, hour).getTime(), pick: "Yes", undo: "Say so." }, now);
  expect(words(26, 14)).toBe("Continues with “Yes” at 2:00 PM unless you answer.");
  expect(words(27, 14)).toBe("Continues with “Yes” tomorrow 2:00 PM unless you answer.");
  expect(words(29, 14)).toBe("Continues with “Yes” Tue 2:00 PM unless you answer.");
  expect(words(26, 8)).toBe("Continues with “Yes” now unless you answer.");
});

it("knows an answer nobody gave by its note", () => {
  expect(wentAhead({ note: `${WORK_THREAD_WENT_AHEAD} Say so.` })).toBe(true);
  expect(wentAhead({ note: "Say so." })).toBe(false);
  expect(wentAhead(undefined)).toBe(false);
});
