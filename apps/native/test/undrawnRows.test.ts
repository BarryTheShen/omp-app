import { expect, test } from "bun:test";
import { UndrawnRows } from "../src/undrawnRows";

function watched() {
  const told: number[] = [];
  return { told, rows: new UndrawnRows((px) => told.push(px)) };
}

test("a list taken to where no row is drawn is told of once its rows are there, with how much stood empty", () => {
  const { told, rows } = watched();
  rows.laidOut({ from: 0, to: 2_000 });
  rows.stands({ from: 500, to: 1_300 }, 30_000, false);
  expect(told).toEqual([]);
  // Far off, then a little nearer, before a row is drawn there.
  rows.stands({ from: 28_000, to: 28_800 }, 30_000, false);
  rows.stands({ from: 1_700, to: 2_500 }, 30_000, false);
  expect(told).toEqual([]);
  // Laid out anew, and still not there.
  rows.laidOut({ from: 0, to: 2_100 });
  expect(told).toEqual([]);
  rows.laidOut({ from: 1_500, to: 3_000 });
  expect(told).toEqual([800]);
  rows.laidOut({ from: 1_500, to: 3_100 });
  expect(told).toEqual([800]);
});

test("the room over the first row, under the last one, and between two rows is none", () => {
  const { told, rows } = watched();
  rows.laidOut({ from: 0, to: 900 });
  // The header above, the message box's room below: only 900 points of rows there are.
  rows.stands({ from: -400, to: 400 }, 900, false);
  rows.stands({ from: 500, to: 1_300 }, 900, false);
  rows.laidOut({ from: 0, to: 870 });
  rows.stands({ from: 100, to: 900 }, 900, false);
  rows.laidOut({ from: 0, to: 900 });
  expect(told).toEqual([]);
});

test("the reader's own fling is not told, nor what it left open", () => {
  const { told, rows } = watched();
  rows.laidOut({ from: 0, to: 2_000 });
  rows.stands({ from: 5_000, to: 5_800 }, 30_000, false);
  rows.stands({ from: 9_000, to: 9_800 }, 30_000, true);
  rows.laidOut({ from: 8_500, to: 10_500 });
  expect(told).toEqual([]);
});

test("before any row was drawn there is nothing to miss", () => {
  const { told, rows } = watched();
  rows.stands({ from: 5_000, to: 5_800 }, 30_000, false);
  rows.laidOut({ from: 4_000, to: 6_000 });
  expect(told).toEqual([]);
});
