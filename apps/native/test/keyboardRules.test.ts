import { describe, expect, test } from "bun:test";
import {
  cardCap,
  counts,
  heightHere,
  PLACE,
  pulledDown,
  pulledOnto,
  tookPlace,
  trueHeight,
} from "../src/keyboardRules";
import { panelRoom } from "../src/slides";

const [UNKNOWN, OPENING, OPEN, CLOSING, CLOSED] = [0, 1, 2, 3, 4];

/** The heights the app goes by for what Reanimated says of the keyboard, word for word. */
const followed = (words: readonly (readonly [number, number])[], stays = false): number[] => {
  let was = 0;
  return words.map(([state, height]) => {
    was = trueHeight(state, height, was, stays);
    return was;
  });
};

test("coming back to the app with the keyboard up moves nothing", () => {
  // As the owner's phone said it eight times: open at 0, and at 328 again 8 to 20 ms later.
  expect(
    followed([
      [OPEN, 328],
      [OPEN, 0],
      [OPEN, 328],
    ]),
  ).toEqual([328, 328, 328]);
});

test("a keyboard that goes, and one that stays without a height, are followed down", () => {
  expect(
    followed([
      [OPENING, 120],
      [OPEN, 328],
      [CLOSING, 90],
      [CLOSED, 0],
      [OPEN, 0],
    ]),
  ).toEqual([120, 328, 90, 0, 0]);
  expect(trueHeight(OPEN, 0, 328, true)).toBe(0);
});

test("a panel that gives way to the keyboard is gone only once the keyboard stands in all of its place", () => {
  // As a busy iPad said it: the keyboard was on the glass, and for a second there was no word of its height.
  const said = [
    [CLOSED, 0],
    [UNKNOWN, 0],
    [OPEN, 0],
    [OPENING, 299],
    [OPEN, 336],
  ] as const;
  const gone = said.map(([state, now]) =>
    tookPlace(state, now, panelRoom({ full: 336, now }, 12, 0, 1)),
  );
  expect(gone).toEqual([false, false, false, false, true]);
});

describe("the keyboard under another page", () => {
  /** The heights a part takes, picture by picture, for how it stands and what the keyboard does. */
  const taken = (
    from: number,
    pictures: readonly (readonly [place: number, state: number, height: number])[],
  ): number[] => {
    let inFull = true;
    let was = from;
    return pictures.map(([place, state, height]) => {
      inFull = counts(place, state, height, inFull);
      was = heightHere(place, inFull, height, was);
      return was;
    });
  };
  const { front, back, covered, hidden } = PLACE;

  test("a part goes down with its own keyboard and never up for the page's", () => {
    expect(
      taken(328, [
        [covered, CLOSING, 200],
        [covered, CLOSED, 0],
        [covered, OPENING, 150],
        [covered, OPEN, 328],
      ]),
    ).toEqual([200, 0, 0, 0]);
  });

  test("it stands still as that page goes back with the keyboard still up, by a tap or under a finger", () => {
    const goes = [
      [back, OPEN, 328],
      [back, OPEN, 328],
      [back, CLOSING, 90],
      [back, CLOSED, 0],
      [front, CLOSED, 0],
    ] as const;
    expect(taken(0, [[covered, OPEN, 328], ...goes])).toEqual([0, 0, 0, 0, 0, 0]);
    // Its own keyboard was up as the page came: it stood there until nothing of it was seen any more.
    expect(taken(328, [[covered, OPEN, 328], [hidden, OPEN, 328], ...goes])).toEqual([
      328, 0, 0, 0, 0, 0, 0,
    ]);
  });

  test("a keyboard that comes up for the part itself lifts it at once, however soon", () => {
    expect(
      taken(0, [
        [covered, OPEN, 328],
        [back, CLOSED, 0],
        [back, OPENING, 120],
        [back, OPEN, 328],
      ]),
    ).toEqual([0, 0, 120, 328]);
    // From one field to the other, never down between.
    expect(
      taken(0, [
        [covered, OPEN, 328],
        [back, OPENING, 328],
        [back, OPEN, 328],
      ]),
    ).toEqual([0, 328, 328]);
  });
});

test("a tall card over the box changes with the keyboard, in no step longer than the keyboard's own", () => {
  const [screen, full] = [852, 336];
  expect(cardCap(screen, 0, full)).toBeCloseTo(0.55 * screen);
  expect(cardCap(screen, full, full)).toBe((screen - full) / 2);
  // A higher keyboard than the last one leaves half of what is over it as well.
  expect(cardCap(screen, 380, full)).toBe((screen - 380) / 2);
  for (let up = 0; up < full; up++)
    expect(Math.abs(cardCap(screen, up + 1, full) - cardCap(screen, up, full))).toBeLessThan(1);
});

test("the text pulled down onto the box closes the keyboard, and scrolling above it does not", () => {
  // The box begins at 436 pt and the keyboard at 526, as on a phone 852 pt tall.
  const box = 436;
  expect(pulledOnto(box, 300, 435)).toBe(false);
  expect(pulledOnto(box, 300, 436)).toBe(true);
  // Beside the box, where the text shows past its corners: a tap that slips a little is no pull.
  expect(pulledOnto(box, 440, 450)).toBe(false);
  expect(pulledOnto(box, 440, 460)).toBe(true);
  // Up again from there is a scroll.
  expect(pulledOnto(box, 500, 440)).toBe(false);
});

test("a swipe down over the box's keys closes it, one to a side or a tap that slips does not", () => {
  expect(pulledDown(3, 24)).toBe(true);
  expect(pulledDown(0, 12)).toBe(false);
  expect(pulledDown(30, 24)).toBe(false);
  expect(pulledDown(-30, 24)).toBe(false);
  expect(pulledDown(0, -40)).toBe(false);
});
