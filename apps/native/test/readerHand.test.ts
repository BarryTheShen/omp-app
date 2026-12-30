import { afterEach, expect, setSystemTime, test } from "bun:test";
import { GLIDES_WITHIN_MS, ReaderHand } from "../src/readerHand";

afterEach(() => {
  setSystemTime();
});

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

/** A scroll event with the list at `y`; `theirs`: React Native lays it to the reader. */
const at = (y: number, theirs: boolean) => ({
  contentOffset: { y },
  responderIgnoreScroll: !theirs,
});

test("iOS's glide to the list's top, for a tap on the clock, is the reader's until it rests there", () => {
  const hand = new ReaderHand();
  hand.scrolls(at(4_886, false));
  // Up by the app itself, as what stood at the end went.
  expect(hand.scrolls(at(4_846, false))).toBeNull();
  expect(hand.moves).toBe(false);
  expect(hand.scrolls(at(4_630, true))).toBe("begins");
  expect(hand.moves).toBe(true);
  // It begins once, and goes on.
  expect(hand.scrolls(at(2_100, true))).toBeNull();
  expect(hand.toTop).toBe(true);
  hand.rests();
  expect(hand.moves).toBe(false);
  expect(hand.toTop).toBe(false);
  // A finger that takes the list over in the middle of a glide goes where it likes.
  hand.scrolls(at(2_000, true));
  hand.pulls();
  expect(hand.toTop).toBe(false);
});

test("a finger's own pull up is no glide, and neither is a way down", () => {
  const hand = new ReaderHand();
  hand.scrolls(at(1_000, false));
  hand.pulls();
  expect(hand.scrolls(at(900, true))).toBeNull();
  hand.letGo(0);
  expect(hand.scrolls(at(950, true))).toBeNull();
  expect(hand.moves).toBe(false);
});

test("from the finger's coming down on the clock nothing else moves the list, for as long as a glide may begin", () => {
  setSystemTime(new Date(1_000_000));
  const hand = new ReaderHand();
  hand.onClock();
  expect(hand.moves).toBe(true);
  // The app's own scroll, sent before and told now, is not the reader's rest.
  expect(hand.momentumEnded(900)).toBe(false);
  setSystemTime(new Date(1_000_000 + GLIDES_WITHIN_MS));
  expect(hand.moves).toBe(false);
  // At its top within that time, the list rests at once.
  hand.onClock();
  hand.scrolls(at(300, false));
  hand.scrolls(at(0, true));
  hand.rests();
  expect(hand.moves).toBe(false);
});

test("a glide the app's own scroll cut short is the app's to finish", () => {
  const hand = new ReaderHand();
  hand.scrolls(at(2_825, false));
  // iOS begins; a line sent to the end before the app heard of it ends that, told in this order (iOS 18.5).
  expect(hand.scrolls(at(2_588, true))).toBe("begins");
  hand.glided(2_588);
  expect(hand.scrolls(at(2_825, false))).toBe("cut short");
  expect(hand.momentumEnded(2_825)).toBe(false);
  // Until it is there nothing else moves the list.
  expect(hand.moves).toBe(true);
  expect(hand.goesOn).toBe(true);
  hand.scrolls(at(1_200, false));
  expect(hand.momentumEnded(0)).toBe(true);
  expect(hand.moves).toBe(false);
  expect(hand.goesOn).toBe(false);
});

test("a glide that came to the top, or that a finger stopped, is finished", () => {
  const hand = new ReaderHand();
  hand.scrolls(at(2_825, false));
  hand.scrolls(at(1_400, true));
  hand.glided(0);
  expect(hand.scrolls(at(30, false))).toBeNull();
  hand.scrolls(at(20, true));
  hand.glided(10);
  hand.pulls();
  expect(hand.scrolls(at(40, false))).toBeNull();
  hand.letGo(0);
  expect(hand.moves).toBe(false);
  // The finger let go of it again without a pull, and the rows above it grew.
  hand.glided(900);
  expect(hand.scrolls(at(880, false))).toBeNull();
  expect(hand.scrolls(at(960, false))).toBeNull();
});
