// Where a PDF's pages stand and in what pieces they are drawn (`qml/pdfpages.mjs`).
import { expect, test } from "bun:test";
import {
  gridOf,
  layOut,
  maxZoom,
  pagesBetween,
  piece,
  piecesBetween,
  placeAt,
  pointOf,
  sheetAt,
} from "../qml/pdfpages.mjs";

const LETTER = { width: 612, height: 792 };
const pages = (count: number) => Array.from({ length: count }, () => LETTER);

test("a page is as wide as the panel, a sheet no larger than Excel shows it", () => {
  const letter = layOut(pages(2), 628, 1, false);
  expect([letter.widths, letter.tops, letter.height]).toEqual([[612, 612], [48, 848], 1648]);
  const sheets = layOut(
    [
      { width: 300, height: 180 },
      { width: 3000, height: 90 },
    ],
    1016,
    1,
    true,
  );
  expect(sheets.widths).toEqual([400, 1000]);
  expect(maxZoom([LETTER], 628, false)).toBe(4);
  // 3,000 points are 4,000 pixels in Excel, eight times this panel.
  expect(maxZoom([{ width: 3000, height: 90 }], 516, true)).toBe(8);
});

test("only the pages near the view are there", () => {
  const layout = layOut(pages(300), 628, 1, false);
  expect(pagesBetween(layout, -600, 1500)).toEqual([0, 1]);
  const [first, last] = pagesBetween(layout, 80_000, 82_000);
  expect((last ?? 0) - (first ?? 0)).toBeLessThan(4);
  // Between two pages: the one after.
  expect(pagesBetween(layout, 842, 846)).toEqual([1, 0]);
  expect(pagesBetween(layOut([], 628, 1, false), 0, 900)).toEqual([0, -1]);
});

test("a point of a page is found again once the pages have another size", () => {
  const sizes = pages(20);
  const before = layOut(sizes, 628, 1, false);
  const after = layOut(sizes, 928, 2, false);
  const place = placeAt(before, 314, 848 + 396);
  expect(place).toEqual({ page: 1, across: 0.5, down: 0.5, past: 0 });
  const there = pointOf(after, place);
  expect(there.x).toBe(8 + 912);
  expect(there.y).toBeCloseTo((after.tops[1] ?? 0) + (after.heights[1] ?? 0) / 2, 5);
  // The gap after a page does not grow.
  expect(pointOf(after, placeAt(before, 8, 845)).y).toBe((after.tops[1] ?? 0) - 3);
});

test("a page's pieces cover it once, and no picture is large", () => {
  for (const [width, height] of [
    [612, 792],
    [800, 19_200],
    [19_200, 700],
    [2049, 1025],
  ] as const) {
    const { columns, rows } = gridOf(width, height);
    let area = 0;
    for (let at = 0; at < columns * rows; at += 1) {
      const part = piece(width, height, at);
      area += part.width * part.height;
      expect(part.width).toBeLessThanOrEqual(2048);
      expect(part.height).toBeLessThanOrEqual(1024);
      expect(part.x + part.width).toBeLessThanOrEqual(width);
      // What Qt draws of it, a pixel in as many short, is the page's own size again.
      expect((part.wholeHeight * (part.height - 1)) / part.height).toBeCloseTo(height, 0);
    }
    expect(area).toBe(width * height);
  }
  expect(piecesBetween(19, 100, 19_000, 5_100, 7_050)).toEqual([5, 6]);
  expect(piecesBetween(19, 100, 19_000, -600, 900)).toEqual([0, 0]);
});

test("the sheet in view is marked, a short last one once it was gone to", () => {
  const sizes = [
    { width: 300, height: 600 },
    { width: 300, height: 3000 },
    { width: 300, height: 60 },
    { width: 300, height: 60 },
  ];
  const layout = layOut(sizes, 1016, 1, true);
  const sheets = sizes.map((_, page) => ({ name: `S${page}`, page }));
  const shown = (top: number, before: number, moved = true) =>
    sheetAt(sheets, layout, top, 700, before, moved);
  expect(shown(0, 0)).toBe(0);
  expect(shown((layout.tops[1] ?? 0) - 48, 0)).toBe(1);
  const end = layout.height - 700;
  expect(shown(end, 0)).toBe(1);
  expect(shown(end, 2)).toBe(2);
  expect(shown(end, 3)).toBe(3);
  expect(shown(end - 60, 3)).toBe(1);
  // Nobody moved: the view got lower. One that is out of it is not marked all the same.
  expect(shown(end - 60, 3, false)).toBe(3);
  expect(shown(end - 700, 3, false)).toBe(1);
});
