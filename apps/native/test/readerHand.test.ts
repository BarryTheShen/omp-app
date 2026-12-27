import { expect, test } from "bun:test";
import { ReaderHand } from "../src/readerHand";

test("the app's own scroll, told as a momentum's end while a finger pulls, is not the reader's rest", () => {
  const hand = new ReaderHand();
  // Sent before the finger, told after it.
  hand.pulls();
  expect(hand.momentumEnded()).toBe(false);
  expect(hand.moves).toBe(true);
  // A flick goes on, and its own end is theirs.
  expect(hand.letGo(-1.4)).toBe(false);
  expect(hand.moves).toBe(true);
  expect(hand.momentumEnded()).toBe(true);
  expect(hand.moves).toBe(false);
});

test("let go without a flick the list rests at once; with nobody's finger on it no end is theirs", () => {
  const hand = new ReaderHand();
  expect(hand.momentumEnded()).toBe(false);
  hand.pulls();
  expect(hand.letGo(0.004)).toBe(true);
  expect(hand.moves).toBe(false);
  expect(hand.momentumEnded()).toBe(false);
  hand.pulls();
  expect(hand.letGo(undefined)).toBe(true);
});
