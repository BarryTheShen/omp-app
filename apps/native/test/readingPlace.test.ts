import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { ReadingPlace } from "../src/readingPlace";

/** A list of rows with heights, scrolled to `offset`; the numbers are the phone's of Dec 22 where a test names them. */
function setup() {
  const state = {
    rows: [
      { key: "a", height: 800 },
      { key: "read", height: 600 },
      { key: "z", height: 900 },
    ],
    offset: 850,
    view: 700,
    following: false,
    /** Where the list last said it was, when that is not where it is. */
    known: null as number | null,
  };
  const height = () => state.rows.reduce((sum, row) => sum + row.height, 0);
  const topOf = (key: string): number | null => {
    let y = 0;
    for (const row of state.rows) {
      if (row.key === key) return y - state.offset;
      y += row.height;
    }
    return null;
  };
  const told: [string, number][] = [];
  const place = new ReadingPlace(
    {
      top: () => {
        let y = 0;
        for (const row of state.rows) {
          if (y + row.height > state.offset)
            return { key: row.key, y: y - state.offset, height: row.height };
          y += row.height;
        }
        return null;
      },
      of: topOf,
      below: () => height() - (state.known ?? state.offset) - state.view,
      toEnd: () => {
        const end = height() - state.view;
        if (state.offset !== end) state.known = null;
        state.offset = end;
      },
      standsAtEnd: () => {
        state.known = height() - state.view;
      },
      following: () => state.following,
    },
    (what, px) => told.push([what, px]),
  );
  /** Rows of this height land above, and the list moves its place by `corrected`. */
  const land = (height: number, corrected: number) => {
    state.rows = [{ key: `older-${height}`, height }, ...state.rows];
    state.offset += corrected;
    place.changed();
  };
  return { state, place, told, land };
}

describe("text that moves by itself in the chat", () => {
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  test("an older window landing above is told only when the row being read did not keep its place", () => {
    const { place, told, land } = setup();
    place.rests();
    land(2_798, 2_798);
    jest.advanceTimersByTime(1_000);
    expect(told).toEqual([]);
    // Taken for 747 pt and measured 2,798: the text went about 2,000 pt.
    land(2_798, 747);
    jest.advanceTimersByTime(1_000);
    expect(told).toEqual([["the text being read", 2_051]]);
  });

  test("a landing measured over a few frames, each put right, is no move", () => {
    const { state, place, told, land } = setup();
    place.rests();
    land(747, 747);
    jest.advanceTimersByTime(100);
    state.rows[0] = { key: "older-747", height: 2_798 };
    place.changed();
    // Put right 450 ms after the first change: past the first look, before the one that makes sure.
    jest.advanceTimersByTime(350);
    state.offset += 2_051;
    jest.advanceTimersByTime(1_000);
    expect(told).toEqual([]);
  });

  test("new text below, a finger, and the keyboard are no moves", () => {
    const { state, place, told } = setup();
    place.rests();
    state.rows = [...state.rows, { key: "new", height: 400 }];
    place.changed();
    jest.advanceTimersByTime(1_000);
    // A finger takes the list elsewhere while rows change.
    place.changed();
    place.moves();
    state.offset -= 500;
    place.changed();
    jest.advanceTimersByTime(1_000);
    place.rests();
    place.changed();
    jest.advanceTimersByTime(1_000);
    expect(told).toEqual([]);
  });

  test("following the chat, its end leaving the screen is told; a frame behind it is not", () => {
    const { state, place, told } = setup();
    state.following = true;
    state.offset = 1_600;
    place.rests();
    state.rows = [...state.rows, { key: "new", height: 315 }];
    place.changed();
    jest.advanceTimersByTime(420);
    state.offset += 315;
    jest.advanceTimersByTime(1_000);
    expect(told).toEqual([]);
    state.rows = [...state.rows, { key: "newer", height: 200 }];
    place.changed();
    jest.advanceTimersByTime(1_000);
    expect(told).toEqual([["the chat's end", 200]]);
  });

  test("a list put at its end without a word stands there: nothing is told, however tall its rows", () => {
    const { state, place, told } = setup();
    state.following = true;
    state.offset = 1_600;
    state.known = -state.view;
    place.changed();
    jest.advanceTimersByTime(1_000);
    expect(told).toEqual([]);
    // From then on it is known where it is: an end that really leaves is told, and put back.
    state.rows = [...state.rows, { key: "new", height: 300 }];
    place.changed();
    jest.advanceTimersByTime(1_000);
    expect(told).toEqual([["the chat's end", 300]]);
    expect(state.offset).toBe(1_900);
  });

  test("a figure that grows above what is read, in the same message, is no move: the list goes along", () => {
    const { state, place, told } = setup();
    place.rests();
    const figure = (by: number, corrected: number) => {
      state.rows = state.rows.map((row) =>
        row.key === "read" ? { ...row, height: row.height + by } : row,
      );
      state.offset += corrected;
      place.grew("read", by);
      place.changed();
      jest.advanceTimersByTime(2_000);
    };
    figure(242, 242);
    figure(-60, -60);
    expect(told).toEqual([]);
    // One the list did not go along with is.
    figure(180, 0);
    expect(told).toEqual([["the text being read", 180]]);
  });

  test("a figure that grows in the row under the first one, behind the top bar, is no move of the first", () => {
    const { state, place, told } = setup();
    place.rests();
    place.grew("z", 300);
    state.rows = state.rows.map((row) => (row.key === "z" ? { ...row, height: 1_200 } : row));
    state.offset += 300;
    place.changed();
    jest.advanceTimersByTime(2_000);
    expect(told).toEqual([]);
  });

  test("a row that is gone (its steps joined into one) says nothing", () => {
    const { state, place, told } = setup();
    place.rests();
    state.rows = [{ key: "joined", height: 200 }];
    state.offset = 0;
    place.changed();
    jest.advanceTimersByTime(1_000);
    expect(told).toEqual([]);
  });

  test("a list that glides to its top by a tap on the clock is no text that moved by itself", () => {
    const { state, place, told } = setup();
    place.rests();
    // iOS moves it for a good third of a second, and says so only once it is there; rows come in on the way.
    while (state.offset > 0) {
      state.offset = Math.max(0, state.offset - 75);
      place.changed();
      jest.advanceTimersByTime(50);
    }
    place.rests();
    jest.advanceTimersByTime(1_000);
    expect(told).toEqual([]);
  });
});
