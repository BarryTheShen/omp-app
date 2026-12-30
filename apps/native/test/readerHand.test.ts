import { expect, test } from "bun:test";
import { ReaderHand } from "../src/readerHand";

test("the app's own scroll, told as a momentum's end while a finger pulls, is not the reader's rest", () => {
  const hand = new ReaderHand();
  // Sent before the finger, told after it.
  hand.pulls();
  expect(hand.momentumEnded(900)).toBe(false);
  expect(hand.moves).toBe(true);
  // A flick goes on, and its own end is theirs.
  expect(hand.letGo(-1.4)).toBe(false);
  expect(hand.moves).toBe(true);
  expect(hand.momentumEnded(400)).toBe(true);
  expect(hand.moves).toBe(false);
});

test("let go without a flick the list rests at once; with nobody's finger on it no end is theirs", () => {
  const hand = new ReaderHand();
  expect(hand.momentumEnded(900)).toBe(false);
  hand.pulls();
  expect(hand.letGo(0.004)).toBe(true);
  expect(hand.moves).toBe(false);
  expect(hand.momentumEnded(900)).toBe(false);
  hand.pulls();
  expect(hand.letGo(undefined)).toBe(true);
});

test("a tap on the clock is the reader's hand until the list is at its top", () => {
  const hand = new ReaderHand();
  expect(hand.toTop).toBe(false);
  hand.tapsClock(874);
  expect(hand.moves).toBe(true);
  expect(hand.toTop).toBe(true);
  // The way's own scrolls before the last one are told of as momentums' ends as well.
  expect(hand.momentumEnded(50_120)).toBe(false);
  expect(hand.momentumEnded(1_748)).toBe(false);
  expect(hand.moves).toBe(true);
  expect(hand.momentumEnded(874.3)).toBe(true);
  expect(hand.moves).toBe(false);
  expect(hand.toTop).toBe(false);
  // Its end can stay untold.
  hand.tapsClock(0);
  hand.rests();
  expect(hand.moves).toBe(false);
  expect(hand.toTop).toBe(false);
});

test("a finger that takes the list on its way to the top goes where it likes", () => {
  const hand = new ReaderHand();
  hand.tapsClock(0);
  hand.pulls();
  expect(hand.toTop).toBe(false);
  expect(hand.momentumEnded(0)).toBe(false);
  expect(hand.letGo(-2)).toBe(false);
  expect(hand.momentumEnded(3_000)).toBe(true);
});
