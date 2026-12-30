import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import { UndrawnRows } from "../src/undrawnRows";

let now = 0;
const clock = spyOn(performance, "now").mockImplementation(() => now);
beforeEach(() => {
  now = 0;
});
afterAll(() => clock.mockRestore());

/** The rows of a list, each change of it a few pictures of the screen after the one before. */
function watched() {
  const told: (number | string)[] = [];
  const rows = new UndrawnRows((px, ms, reader) => told.push(reader ? `${px} pt, ${ms} ms` : px));
  return {
    told,
    turned: () => rows.turned(),
    rows: {
      laidOut: (...drawn: Parameters<UndrawnRows["laidOut"]>) => {
        now += 40;
        rows.laidOut(...drawn);
      },
      stands: (...shown: Parameters<UndrawnRows["stands"]>) => {
        now += 40;
        rows.stands(...shown);
      },
    },
  };
}

test("a list taken to where no row is drawn is told of once its rows are there, with how much stood empty", () => {
  const { told, rows } = watched();
  rows.laidOut({ from: 0, to: 2_000 });
  rows.stands({ from: 500, to: 1_300 }, 30_000, "app");
  expect(told).toEqual([]);
  // Far off, then a little nearer, before a row is drawn there.
  rows.stands({ from: 28_000, to: 28_800 }, 30_000, "app");
  rows.stands({ from: 1_700, to: 2_500 }, 30_000, "app");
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
  rows.stands({ from: -400, to: 400 }, 900, "app");
  rows.stands({ from: 500, to: 1_300 }, 900, "app");
  rows.laidOut({ from: 0, to: 870 });
  rows.stands({ from: 100, to: 900 }, 900, "app");
  rows.laidOut({ from: 0, to: 900 });
  expect(told).toEqual([]);
});

test("what the reader's own fling leaves open is told as theirs, until rows show there", () => {
  const { told, rows } = watched();
  rows.laidOut({ from: 0, to: 2_000 });
  rows.stands({ from: 5_000, to: 5_800 }, 30_000, "app");
  rows.stands({ from: 9_000, to: 9_800 }, 30_000, "reader");
  rows.laidOut({ from: 8_500, to: 10_500 });
  expect(told).toEqual(["800 pt, 80 ms"]);
  // Off to where nothing is, and back again before anything was drawn there.
  rows.stands({ from: 10_000, to: 10_800 }, 30_000, "reader");
  rows.stands({ from: 9_500, to: 10_300 }, 30_000, "reader");
  now += 3_000;
  rows.laidOut({ from: 8_500, to: 11_500 });
  expect(told).toEqual(["800 pt, 80 ms", "300 pt, 40 ms"]);
});

test("the app's long way to a chat's end is not told", () => {
  const { told, rows } = watched();
  rows.laidOut({ from: 0, to: 2_000 });
  rows.stands({ from: 9_000, to: 9_800 }, 30_000, "jump");
  rows.laidOut({ from: 8_500, to: 10_500 });
  expect(told).toEqual([]);
});

test("rows that came before the screen could show the room were never missed", () => {
  const { told, rows } = watched();
  // 8 ms after the list went there, and 22: one picture of the screen at most, which the film does not have.
  for (const sooner of [32, 18]) {
    rows.laidOut({ from: 0, to: 2_000 });
    rows.stands({ from: 5_000, to: 5_800 }, 30_000, "app");
    now -= sooner;
    rows.laidOut({ from: 4_000, to: 6_000 });
    expect(told).toEqual([]);
  }
});

test("what an iPad's turn leaves open under iOS's own picture of it is not told; what comes after it is", () => {
  const { told, rows, turned } = watched();
  rows.laidOut({ from: 0, to: 2_000 });
  turned();
  rows.stands({ from: 5_000, to: 5_800 }, 30_000, "app");
  rows.laidOut({ from: 4_000, to: 6_000 });
  expect(told).toEqual([]);
  now += 1_000;
  rows.stands({ from: 9_000, to: 9_800 }, 30_000, "app");
  rows.laidOut({ from: 8_000, to: 10_000 });
  expect(told).toEqual([800]);
});

test("before any row was drawn there is nothing to miss", () => {
  const { told, rows } = watched();
  rows.stands({ from: 5_000, to: 5_800 }, 30_000, "app");
  rows.laidOut({ from: 4_000, to: 6_000 });
  expect(told).toEqual([]);
});
