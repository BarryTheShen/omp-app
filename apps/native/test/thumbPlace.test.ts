import { describe, expect, test } from "bun:test";
import { rowEntryIndices, type ThumbInput, thumbPlace } from "../src/thumbPlace";

const reading: ThumbInput = {
  firstEntry: 50,
  nextEntry: 52,
  firstHidden: 0.5,
  shownEntries: 6,
  entries: 200,
  olderEntries: 1000,
  atEnd: false,
  atTop: false,
};

describe("thumbPlace", () => {
  test("an older window read in above leaves the thumb where it is", () => {
    const before = thumbPlace(reading);
    // 300 entries more read in above: the same row now starts at entry 350 of 500 read, 700 left above.
    const after = thumbPlace({
      ...reading,
      firstEntry: 350,
      nextEntry: 352,
      entries: 500,
      olderEntries: 700,
    });
    expect(after.at).toBeCloseTo(before.at, 10);
    expect(after.size).toBeCloseTo(before.size, 10);
  });

  test("the place counts the entries not read yet: a chat read from its end sits near the bottom of the whole", () => {
    const place = thumbPlace(reading);
    // 1051 entries above out of 1200 - 6 the thumb can travel.
    expect(place.at).toBeCloseTo(1051 / 1194, 6);
    expect(place.size).toBeCloseTo(6 / 1200, 6);
  });

  test("at the end it is at the bottom, at the top of a fully read chat at the top", () => {
    expect(thumbPlace({ ...reading, atEnd: true }).at).toBe(1);
    expect(thumbPlace({ ...reading, firstEntry: 0, olderEntries: 0, atTop: true }).at).toBe(0);
  });

  test("at the top of what is read, with older entries not read yet, it is not at the top", () => {
    const place = thumbPlace({
      ...reading,
      firstEntry: 0,
      nextEntry: 1,
      firstHidden: 0,
      atTop: true,
    });
    expect(place.at).toBeCloseTo(1000 / 1194, 6);
  });

  test("before the count is known it places by the entries read", () => {
    const place = thumbPlace({ ...reading, olderEntries: null });
    expect(place.at).toBeCloseTo(51 / 194, 6);
  });
});

describe("rowEntryIndices", () => {
  test("a row drawn from no single entry takes the entry before it, so the indices never go back", () => {
    const rows = [
      { kind: "toolgroup" },
      { kind: "entry", entry: { id: "a" } },
      { kind: "toolgroup" },
      { kind: "entry", entry: { id: "c" } },
      { kind: "stream" },
    ];
    expect(rowEntryIndices(rows, ["a", "b", "c"])).toEqual([0, 0, 0, 2, 2]);
  });
});
