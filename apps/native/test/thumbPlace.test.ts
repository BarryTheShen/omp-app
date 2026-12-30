import { describe, expect, test } from "bun:test";
import {
  type CountedRow,
  type CountedRows,
  EntryPlaces,
  entryAt,
  LateEvents,
  pointPlace,
  rowEntry,
  rowsAt,
  type ThumbInput,
  ThumbWay,
  thumbJumped,
  thumbPlace,
} from "../src/thumbPlace";

const entry = (place: number): CountedRow => ({ kind: "entry", entry: { id: `e${place}` } });
/** Rows given as each one's entry (its place among `entries`), or null for one drawn from no single entry. */
const counted = (rows: readonly (number | null)[], entries: number): CountedRows => ({
  rows: rows.map((place) => (place === null ? { kind: "toolgroup" } : entry(place))),
  places: new EntryPlaces().of(Array.from({ length: entries }, (_, at) => ({ id: `e${at}` }))),
  entries,
});

const reading: ThumbInput = {
  top: 51,
  bottom: 57,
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
      top: 351,
      bottom: 357,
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
    expect(thumbPlace({ ...reading, top: 0, bottom: 6, olderEntries: 0, atTop: true }).at).toBe(0);
  });

  test("at the top of what is read, with older entries not read yet, it is not at the top", () => {
    const place = thumbPlace({ ...reading, top: 0, bottom: 6, atTop: true });
    expect(place.at).toBeCloseTo(1000 / 1194, 6);
  });

  test("before the count is known it places by the entries read", () => {
    const place = thumbPlace({ ...reading, olderEntries: null });
    expect(place.at).toBeCloseTo(51 / 194, 6);
  });

  // A short chat of 12 entries whose rows are long replies (the phone's reports): each row 1 entry, rows 0–7 short
  // (100 pt), row 8 a reply of 2,000 pt, rows 9–11 short; a 700 pt screen.
  const heights = [100, 100, 100, 100, 100, 100, 100, 100, 2000, 100, 100, 100];
  const each = counted(
    heights.map((_, index) => index),
    heights.length,
  );
  const placeAt = (offset: number, view = 700) => {
    const edge = (y: number) => {
      let rowTop = 0;
      for (let row = 0; row < heights.length; row += 1) {
        const height = heights[row] ?? 0;
        if (y < rowTop + height || row === heights.length - 1) {
          return entryAt(each, row, (y - rowTop) / height);
        }
        rowTop += height;
      }
      return heights.length;
    };
    return thumbPlace({
      top: edge(offset),
      bottom: edge(offset + view),
      entries: heights.length,
      olderEntries: 0,
      atEnd: false,
      atTop: false,
    });
  };

  test("a tall reply coming into view at the bottom moves the thumb about as far as the text, not by a step", () => {
    // The screen's bottom just above the tall reply, then 9 pt into it.
    const before = placeAt(800 - 700 - 2);
    const after = placeAt(800 - 700 + 7);
    expect(Math.abs(after.at - before.at)).toBeLessThan(0.02);
    expect(Math.abs(after.size - before.size)).toBeLessThan(0.02);
  });

  test("scrolling through a chat moves the thumb a little at each step, never back", () => {
    let previous = placeAt(0).at;
    const end = heights.reduce((sum, height) => sum + height, 0) - 700;
    for (let offset = 10; offset <= end; offset += 10) {
      const at = placeAt(offset).at;
      expect(at).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(at - previous).toBeLessThan(0.05);
      previous = at;
    }
    expect(previous).toBeCloseTo(1, 6);
  });
});

describe("where rows start, in entries", () => {
  const starts = (of: CountedRows) => [
    ...of.rows.map((_, index) => entryAt(of, index, 0)),
    entryAt(of, of.rows.length - 1, 1),
  ];

  test("rows sharing an entry are spread up to the next entry's, so the starts only grow", () => {
    expect(starts(counted([0, null, null, 2, null], 3))).toEqual([0, 2 / 3, 4 / 3, 2, 2.5, 3]);
    // A reply whose text stands on both sides of its tool calls: two rows of one entry.
    expect(starts(counted([0, 1, null, 1, 2], 3))).toEqual([0, 1, 1 + 1 / 3, 1 + 2 / 3, 2, 3]);
    expect(starts(counted([null, null], 4))).toEqual([0, 2, 4]);
  });

  test("entries before the first row draw nothing and belong to it: a short scroll from the top moves the thumb a little", () => {
    // The phone's report (Dec 22): 12 entries, the first row at entry 2, the screen 78 % of the chat; a 6 pt scroll
    // from the top put the thumb at 76 %.
    const of = counted([2, 6, 10], 12);
    expect(entryAt(of, 0, 0)).toBe(0);
    const at = (fraction: number) => {
      const top = entryAt(of, 0, fraction);
      return thumbPlace({
        top,
        bottom: top + 0.78 * 12,
        entries: 12,
        olderEntries: 0,
        atEnd: false,
        atTop: fraction === 0,
      }).at;
    };
    expect(at(0)).toBe(0);
    expect(at(0.01)).toBeLessThan(0.05);
  });

  test("a row's two ends meet the rows beside it", () => {
    const of = counted([0, null, 1, 3], 4);
    expect(entryAt(of, 0, 1)).toBe(entryAt(of, 1, 0));
    expect(entryAt(of, 2, 1)).toBe(entryAt(of, 3, 0));
    expect(entryAt(of, 3, 1)).toBe(4);
  });

  test("a row drawn from no single entry takes the entry before it, so the places never go back", () => {
    const of = counted([null, 0, null, 2, null], 3);
    expect(of.rows.map((_, index) => rowEntry(of, index))).toEqual([0, 0, 0, 2, 2]);
  });
});

describe("each entry's place", () => {
  test("follows entries added at the end, read in above, and given their file's id", () => {
    const places = new EntryPlaces();
    const [a, b, live] = [{ id: "a" }, { id: "b" }, { id: "live-1" }];
    const at = (entries: readonly { id: string }[], id: string) => places.of(entries).get(id);
    expect(at([a, b], "b")).toBe(1);
    expect(at([a, b, live], "live-1")).toBe(2);
    expect(at([a, b, { id: "c" }], "c")).toBe(2);
    expect(at([{ id: "z" }, a, b, { id: "c" }], "b")).toBe(2);
    expect(at([{ id: "z" }, a, b, { id: "c" }], "z")).toBe(0);
  });
});

test("the rows at the screen's edges are those that stand there, whatever the list said last", () => {
  // The phone's of Dec 23, 16:15: row 9 was named with row 14 at the top.
  const tops = [
    0, 700, 1400, 2100, 2800, 3500, 4200, 4900, 5500, 6175, 6300, 6420, 6540, 6660, 6791, 7000,
    7400, 7700,
  ];
  const layout = (row: number) =>
    tops[row] === undefined
      ? undefined
      : { y: tops[row], height: (tops[row + 1] ?? 8200) - tops[row] };
  for (const near of [0, 9, 14, 17, 40])
    expect(rowsAt(layout, tops.length, near, 6795, 7669)).toEqual({ start: 14, end: 16 });
  expect(rowsAt(layout, tops.length, 9, -120, 754)).toEqual({ start: 0, end: 1 });
  expect(rowsAt(layout, 0, -1, 0, 800)).toEqual({ start: 0, end: 0 });
});

test("a thumb that went as far as a short chat did is no jump; one that left a long chat's place is", () => {
  const at = (place: number) => ({ at: place, size: 0.1 });
  // Dec 24, 10:35: 18 pt of the 42 a chat of three rows can scroll.
  expect(thumbJumped(at(0.92), at(0.83), 18, 42)).toBe(false);
  expect(thumbJumped(at(1), at(0.87), 49, 7487)).toBe(true);
});

describe("LateEvents", () => {
  test("an event from before the rows were laid out anew is late, until the content has its new height", () => {
    const events = new LateEvents();
    // A header of 158, rows 7,600 high and a foot of 152.
    expect(events.isLate(7_910 - 7_910, 0)).toBe(false);
    // A row turned out 1,200 higher: two events still have the content from before.
    expect(events.isLate(7_910 - 9_110, 16)).toBe(true);
    expect(events.isLate(7_910 - 9_110, 33)).toBe(true);
    expect(events.isLate(9_110 - 9_110, 50)).toBe(false);
  });

  test("a content higher for good than what is counted is late a quarter of a second, and then no more", () => {
    const events = new LateEvents();
    expect(events.isLate(0, 0)).toBe(false);
    expect(events.isLate(40, 100)).toBe(true);
    expect(events.isLate(40, 340)).toBe(true);
    expect(events.isLate(40, 351)).toBe(false);
    expect(events.isLate(40, 367)).toBe(false);
  });

  test("what the pixels round is not late, nor is the first event", () => {
    const events = new LateEvents();
    expect(events.isLate(12, 0)).toBe(false);
    expect(events.isLate(12.67, 16)).toBe(false);
    expect(events.isLate(11.8, 33)).toBe(false);
  });
});

test("in a chat read whole the thumb goes as far as the text does, whatever its rows hold", () => {
  // The phone's of Dec 30: two messages with twelve folded steps between them, 1,692 pt in a view of 766.
  const at = (offset: number) => pointPlace(offset, 766, 1692);
  expect(at(0)).toEqual({ at: 0, size: 766 / 1692 });
  expect(at(926).at).toBe(1);
  // Pulled past its ends it stays there.
  expect([at(-60).at, at(990).at]).toEqual([0, 1]);
  for (let offset = 0; offset < 926; offset += 1)
    expect(thumbJumped(at(offset), at(offset + 37), 37, 926)).toBe(false);
  // Shorter than the screen: none.
  expect(pointPlace(0, 766, 500).size).toBe(1);
});

test("what the thumb is placed by is asked as it comes up, and stays while it shows", () => {
  const way = new ThumbWay();
  let whole = false;
  const by = (now: number) => way.byPoints(now, () => whole);
  expect(by(1_000)).toBe(false);
  // The last row measured, or the last window read, while the reader scrolls.
  whole = true;
  expect([by(1_500), by(2_300)]).toEqual([false, false]);
  expect(by(3_300)).toBe(true);
  // A reply begins below.
  whole = false;
  expect([by(4_000), by(4_800)]).toEqual([true, true]);
  expect(by(6_000)).toBe(false);
});
