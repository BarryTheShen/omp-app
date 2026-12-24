import { expect, test } from "bun:test";
import { signInEndsIn, signInWarning } from "../src/index";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const now = Date.UTC(2027, 0, 1);

test("a sign-in's end is said three days before and once more a day before, each once", () => {
  const endsAt = now + 10 * DAY;
  expect(signInWarning(endsAt, now)).toBeNull();
  const first = signInWarning(endsAt, endsAt - 3 * DAY);
  expect(first).toEqual({ endsAt, before: 3 * DAY });
  expect(signInWarning(endsAt, endsAt - 2 * DAY, first ?? undefined)).toBeNull();
  const last = signInWarning(endsAt, endsAt - DAY, first ?? undefined);
  expect(last).toEqual({ endsAt, before: DAY });
  // Its tokens are made anew on the last day: the end moves by hours and is the same one.
  expect(signInWarning(endsAt + 8 * HOUR, endsAt, last ?? undefined)).toBeNull();
  expect(signInWarning(endsAt, endsAt + 1)).toBeNull();
  // Signed in again meanwhile, then the new one nears its end: said again.
  expect(signInWarning(endsAt, endsAt - HOUR, { endsAt, before: 0 })).toBeNull();
  const next = endsAt + 27 * DAY;
  expect(signInWarning(next, next - 2 * DAY, last ?? undefined)).toEqual({
    endsAt: next,
    before: 3 * DAY,
  });
});

test("how long is left is said in days, then in hours", () => {
  for (const [left, words] of [
    [3 * DAY, "in 3 days"],
    [2.4 * DAY, "in 2 days"],
    [36 * HOUR, "in 2 days"],
    [35 * HOUR, "in 35 hours"],
    [2 * HOUR, "in 2 hours"],
    [1.2 * HOUR, "in an hour"],
    [0.3 * HOUR, "in less than an hour"],
  ] as const)
    expect(signInEndsIn(now + left, now)).toBe(words);
});
