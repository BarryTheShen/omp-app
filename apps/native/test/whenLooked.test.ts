import { expect, test } from "bun:test";
import { WhenLooked } from "../src/whenLooked";

test("news in a thread counts as read only while its screen is looked at, and once when the person is back", () => {
  let said = 0;
  const seen = new WhenLooked(() => said++);
  seen.note();
  expect(said).toBe(0);
  seen.looks(true);
  expect(said).toBe(1);
  seen.note();
  expect(said).toBe(2);
  // Another screen covers it, or the app is behind others.
  seen.looks(false);
  seen.note();
  seen.note();
  expect(said).toBe(2);
  seen.looks(true);
  seen.looks(true);
  expect(said).toBe(3);
});
