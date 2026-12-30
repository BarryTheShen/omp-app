import { expect, test } from "bun:test";
import { type AtTop, Leaps } from "../src/leaps";

const at = (offset: number, y = 5_000, key = "a"): AtTop => ({ index: 7, key, y, offset });

/** What is told as the list goes through these places; the row at the top of the screen is the same all the way. */
const told = (...places: readonly (readonly [offset: number, y: number])[]): number[] => {
  const leaps = new Leaps();
  return places.flatMap(([offset, y]) => leaps.scrolled(at(offset, y), y) ?? []);
};

test("rows above what is read that grew without the list going along are a leap by as much", () => {
  expect(told([6_000, 5_000], [5_940, 5_000], [5_880, 3_071], [5_820, 3_071])).toEqual([1_929]);
  expect(told([6_000, 5_000], [5_940, 5_000], [5_880, 5_600])).toEqual([600]);
});

test("a list that goes along with them is none, however quick the finger", () => {
  expect(told([6_000, 5_000], [5_940, 5_000], [3_951, 3_071], [3_891, 3_071])).toEqual([]);
  expect(told([6_000, 5_000], [5_600, 5_000], [5_500, 5_300], [5_060, 5_300])).toEqual([]);
});

test("a flick that begins just as rows above are measured is none, with the list gone along", () => {
  // From 20 points an event to 150: 242 are the rows'.
  expect(told([6_000, 5_000], [5_980, 5_000], [6_072, 5_242], [5_922, 5_242])).toEqual([]);
});

test("a finger that turns round or stops is none", () => {
  expect(told([6_000, 5_000], [5_700, 5_000], [5_990, 5_000], [5_990, 5_000])).toEqual([]);
});

test("rows that grew by little, or while nobody scrolled, are not told", () => {
  expect(told([6_000, 5_000], [5_980, 5_000], [5_960, 4_950])).toEqual([]);
  const leaps = new Leaps();
  leaps.scrolled(at(6_000), 5_000);
  leaps.rests();
  expect(leaps.scrolled(at(5_980, 3_000), 3_000)).toBeNull();
  // The row that was at the top is no longer there.
  expect(leaps.scrolled(at(5_960, 9_000, "b"), undefined)).toBeNull();
});
