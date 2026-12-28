import { expect, test } from "bun:test";
import { heightUnder, pulledDown, pulledOnto, tookPlace, trueHeight } from "../src/keyboardRules";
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

test("under another page a chat goes down with its own keyboard and never up for the page's", () => {
  let was = 328;
  const under = [200, 0, 150, 328].map((now) => {
    was = heightUnder(true, now, was);
    return was;
  });
  expect(under).toEqual([200, 0, 0, 0]);
  expect(heightUnder(false, 328, was)).toBe(328);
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
