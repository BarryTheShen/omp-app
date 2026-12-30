/**
 * The place a chat's list is held at while its rows are laid out (`heldPlace.ts`): the one it was left at as it opens, or
 * the text being read as the chat takes another size.
 */
import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { HeldPlace, type Place } from "../src/heldPlace";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

/** iOS says so long after a scroll where the list is. */
const TOLD_MS = 8;

/** A chat's list: rows of 100 pt each once drawn, guessed at 130 until then, below a header, on a screen of 700. */
function chat(count = 200) {
  const rows = Array.from({ length: count }, (_, at) => ({ key: `r${at}`, drawn: false }));
  /** How high a row is that was drawn: as many points as its text takes at the chat's width. */
  let drawnHeight = 100;
  const height = (row: { drawn: boolean }) => (row.drawn ? drawnHeight : 130);
  const top = (at: number) => 60 + rows.slice(0, at).reduce((sum, row) => sum + height(row), 0);
  const state = { offset: 0, ends: 0, scrolls: 0, rested: [] as number[] };
  /** What the list does by itself after a scroll: the rows on screen are drawn, and with them the ones just above. */
  const draw = () => {
    const first = rows.findIndex((row, at) => top(at) + height(row) > state.offset);
    for (let at = Math.max(0, first - 5); at < first + 12 && at < rows.length; at++) {
      const row = rows[at];
      if (row !== undefined) row.drawn = true;
    }
  };
  const held = new HeldPlace(
    {
      top: () => state.offset,
      lowest: () => top(rows.length) - 700,
      layout: (at) => {
        const row = rows[at];
        return row === undefined ? null : { y: top(at), height: height(row), measured: row.drawn };
      },
      scrollTo: (y, answers) => {
        const to = Math.min(y, top(rows.length) - 700);
        if (to === state.offset && !answers) return;
        state.offset = to;
        state.scrolls++;
        draw();
        setTimeout(() => held.told(state.offset), TOLD_MS);
      },
      toEnd: () => {
        state.ends++;
      },
    },
    (off) => state.rested.push(off),
  );
  const at = (key: string, into: number): Place => ({
    row: () => rows.findIndex((row) => row.key === key),
    into: () => into,
  });
  /** The row at the top of the screen, and how far into it that is. */
  const shown = () => {
    const first = rows.findIndex((row, index) => top(index) + height(row) > state.offset);
    return [rows[first]?.key, state.offset - top(first)] as const;
  };
  return {
    rows,
    state,
    held,
    at,
    shown,
    toEnd: () => (state.offset = top(rows.length) - 700),
    wraps: (to: number) => {
      drawnHeight = to;
    },
  };
}

test("a chat opens at the row it was left at, though the rows above it turn out lower than guessed", () => {
  const { held, at, shown, state } = chat();
  let shownAt: number | null = null;
  const from = Date.now();
  held.keep(at("r173", 40), () => {
    shownAt = Date.now() - from;
  });
  held.hold();
  jest.advanceTimersByTime(1_000);
  expect(shown()).toEqual(["r173", 40]);
  expect(state.rested).toEqual([0]);
  expect(held.held).toBe(false);
  // Shown a moment after it stood there, not at the end of the hold.
  expect(shownAt).toBeLessThan(150);
});

test("a size that changes on the way there does not make another row the one held", () => {
  const { held, at, shown, state } = chat();
  held.keep(at("r173", 40));
  held.hold();
  // The iPad's columns came in: what was at the top just then was taken, and the chat opened six questions up.
  state.offset -= 870;
  held.keep(at("r167", 10));
  held.hold();
  jest.advanceTimersByTime(1_000);
  expect(shown()).toEqual(["r173", 40]);
});

test("the list going to its end by itself meanwhile is not taken for the place reached", () => {
  const { held, at, shown, toEnd } = chat();
  let arrived = 0;
  held.keep(at("r100", 0), () => {
    arrived++;
  });
  held.hold();
  // For its first moments a list goes to its end at every layout.
  for (let pass = 0; pass < 3; pass++) {
    toEnd();
    jest.advanceTimersByTime(32);
    toEnd();
    expect(arrived).toBe(0);
  }
  jest.advanceTimersByTime(1_000);
  expect(arrived).toBe(1);
  expect(shown()).toEqual(["r100", 0]);
});

test("rows read in above move the place's row, not the text", () => {
  const { held, at, shown, rows } = chat();
  held.keep(at("r60", 30));
  held.hold();
  jest.advanceTimersByTime(200);
  rows.unshift(...Array.from({ length: 40 }, (_, older) => ({ key: `o${older}`, drawn: false })));
  jest.advanceTimersByTime(1_000);
  expect(shown()).toEqual(["r60", 30]);
});

test("a place among the last rows is as far down as the list goes", () => {
  const { held, at, state } = chat();
  let arrived = false;
  held.keep(at("r199", 0), () => {
    arrived = true;
  });
  held.hold();
  jest.advanceTimersByTime(1_000);
  expect(arrived).toBe(true);
  expect(state.rested).toEqual([0]);
});

test("rows laid out for another width show with the text being read in its place", () => {
  const { held, at, shown, state, wraps } = chat();
  const reading: Place = { row: at("r60", 0).row, into: (height) => 0.4 * height };
  held.keep(reading);
  held.hold();
  jest.advanceTimersByTime(1_000);
  expect(shown()).toEqual(["r60", 40]);
  held.keep(reading);
  held.hold();
  // The side panel shuts: the same words take fewer lines.
  wraps(70);
  expect(shown()).not.toEqual(["r60", 28]);
  held.laid();
  expect(shown()).toEqual(["r60", 28]);
  // With no place held, the list is left where it is.
  held.letGo();
  wraps(90);
  const { offset } = state;
  held.laid();
  expect(state.offset).toBe(offset);
});

test("a chat on its way to where it was left does not count as there while its rows are being laid out", () => {
  const { held, at } = chat();
  let arrived = false;
  held.keep(at("r100", 0), () => {
    arrived = true;
  });
  held.hold();
  for (let layout = 0; layout < 5; layout++) held.laid();
  expect(arrived).toBe(false);
  jest.advanceTimersByTime(100);
  expect(arrived).toBe(true);
});

test("a chat that opens shows only once its rows are laid out, not between two layouts", () => {
  const { held, at } = chat();
  let arrived = false;
  held.keep(at("r100", 0), () => {
    arrived = true;
  });
  held.hold();
  // The list draws a few more rows every other frame.
  for (let layout = 0; layout < 10; layout++) {
    if (layout % 2 === 0) held.laid();
    else held.laidOut();
    jest.advanceTimersByTime(30);
    expect(arrived).toBe(false);
  }
  jest.advanceTimersByTime(64);
  expect(arrived).toBe(true);
});

test("a finger ends it at once, and nothing moves the list after", () => {
  const { held, at, state } = chat();
  held.keep(at("r100", 0));
  held.hold();
  jest.advanceTimersByTime(100);
  held.letGo();
  state.offset = 5_000;
  held.laidOut();
  jest.advanceTimersByTime(4_000);
  expect(state.offset).toBe(5_000);
  expect(state.rested).toEqual([]);
});

test("while words keep coming in below, it is held at most three seconds, at the place all along", () => {
  const { held, at, shown, state } = chat();
  held.keep(at("r100", 25));
  held.hold();
  for (let ms = 0; ms < 2_900; ms += 50) {
    held.laidOut();
    jest.advanceTimersByTime(50);
    expect(shown()).toEqual(["r100", 25]);
  }
  expect(held.held).toBe(true);
  jest.advanceTimersByTime(200);
  expect(held.held).toBe(false);
  expect(state.rested).toEqual([0]);
});

test("a list something else keeps moving away is let go of, and that is told", () => {
  const { held, at, state } = chat();
  held.keep(at("r100", 0));
  held.hold();
  for (let ms = 0; ms < 3_100; ms += 32) {
    if (held.held) state.offset += 300;
    jest.advanceTimersByTime(32);
  }
  expect(state.rested).toEqual([300]);
});

test("for a reader at the end, the end is brought in view until the rows are laid out", () => {
  const { held, state } = chat();
  held.hold();
  jest.advanceTimersByTime(400);
  held.laidOut();
  const ends = state.ends;
  expect(ends).toBeGreaterThan(5);
  jest.advanceTimersByTime(400);
  // The quiet time starts over with that layout.
  expect(state.ends).toBeGreaterThan(ends);
  expect(state.rested).toEqual([]);
  jest.advanceTimersByTime(200);
  expect(state.rested).toEqual([0]);
});

test("a chat iOS is behind with shows only once it has moved to its place, however long that takes; or once it is let go of", () => {
  let asked = 0;
  let offset = 16_243;
  const list = new HeldPlace(
    {
      top: () => offset,
      lowest: () => 40_000,
      layout: () => ({ y: 20_243, height: 570, measured: true }),
      scrollTo: (y) => {
        asked = y;
      },
      toEnd: () => undefined,
    },
    () => undefined,
  );
  let shows = 0;
  const place: Place = { row: () => 69, into: () => 0 };
  list.keep(place, () => shows++);
  list.hold();
  jest.advanceTimersByTime(1_500);
  expect([asked, shows]).toEqual([20_243, 0]);
  offset = asked;
  jest.advanceTimersByTime(64);
  expect(shows).toBe(1);
  jest.advanceTimersByTime(5_000);
  expect(shows).toBe(1);

  // One that iOS never moves is shown where it is in the end, and so is one the reader takes.
  offset = 0;
  list.keep(place, () => shows++);
  list.hold();
  jest.advanceTimersByTime(3_200);
  expect([shows, list.held]).toEqual([2, false]);
  list.keep(place);
  list.whenThere(() => shows++);
  expect(shows).toBe(2);
  list.letGo();
  expect(shows).toBe(3);
  // With no place held there is nothing to wait for.
  list.whenThere(() => shows++);
  expect(shows).toBe(4);
});
