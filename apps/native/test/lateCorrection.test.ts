import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { LateCorrection } from "../src/lateCorrection";

const NOW = new Date("2026-12-29T01:52:31Z").getTime();
beforeEach(() => void setSystemTime(NOW));
afterEach(() => void setSystemTime());
const after = (ms: number) => void setSystemTime(NOW + ms);

/** A field a button just took `text` out of. */
function taken(text: string, keyboardGone?: boolean): LateCorrection {
  const late = new LateCorrection();
  late.took(text, keyboardGone);
  return late;
}

test("a sent text that comes back with its end corrected is the keyboard's, not the reader's", () => {
  const late = taken("In addition, test this on real pairs\n\ninstead of fictional if u havent");
  after(30);
  expect(late.is("In addition, test this on real pairs\n\ninstead of fictional if u haven’t")).toBe(
    true,
  );
  // A correction of the last two words, and of one with a space or a line's end after it.
  expect(taken("we could off course ").is("we could of course ")).toBe(true);
  // Behind a busy app.
  after(1_500);
  expect(late.is("In addition, test this on real pairs\n\ninstead of fictional if u haven’t")).toBe(
    true,
  );
  after(2_500);
  expect(late.is("In addition, test this on real pairs\n\ninstead of fictional if u haven’t")).toBe(
    false,
  );
});

test("so is a message of a word or two", () => {
  expect(taken("havent").is("haven’t")).toBe(true);
  expect(taken("snaps doen").is("snaps down")).toBe(true);
  expect(taken("omw").is("On my way!")).toBe(true);
  expect(taken("teh").is("the")).toBe(true);
});

test("what the reader types or pastes right after a send stays", () => {
  const late = taken("test this on real pairs instead of fictional if u havent");
  after(80);
  expect(late.is("a")).toBe(false);
  expect(late.is("and one more thing")).toBe(false);
  expect(taken("ok").is("k")).toBe(false);
  expect(taken("ok").is("The ")).toBe(false);
  // Pictures alone went: there was no word to correct.
  expect(taken("").is("Now")).toBe(false);
});

test("nothing was sent, or long ago: every change is the reader's", () => {
  expect(new LateCorrection().is("hello there")).toBe(false);
  const late = taken("ok then");
  after(600);
  expect(late.is("ok then")).toBe(false);
});

test("with the keyboard on its way down nobody types: any change is the keyboard's", () => {
  const late = taken("snaps doen", true);
  after(400);
  expect(late.is("x")).toBe(true);
  after(600);
  expect(late.is("x")).toBe(false);
});
