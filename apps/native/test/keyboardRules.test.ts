import { expect, test } from "bun:test";
import { heightUnder, trueHeight } from "../src/keyboardRules";

const [OPENING, OPEN, CLOSING, CLOSED] = [1, 2, 3, 4];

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

test("under another page a chat goes down with its own keyboard and never up for the page's", () => {
  let was = 328;
  const under = [200, 0, 150, 328].map((now) => {
    was = heightUnder(true, now, was);
    return was;
  });
  expect(under).toEqual([200, 0, 0, 0]);
  expect(heightUnder(false, 328, was)).toBe(328);
});
