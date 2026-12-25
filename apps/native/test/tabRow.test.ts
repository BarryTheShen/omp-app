import { expect, test } from "bun:test";
import { tabRowOffset } from "../src/tabRow";

/** A row 660 points long in 390 points of room, as the dashboard's on a phone. */
const at = (x: number, width: number) => tabRowOffset({ x, width }, 390, 660);

test("a tab past the edge comes to the middle of the row", () => {
  expect(at(380, 70)).toBe(220);
});

test("the row stops at its own ends", () => {
  expect(at(12, 90)).toBe(0);
  expect(at(580, 68)).toBe(270);
});

test("a row that fits stays where it is", () => {
  expect(tabRowOffset({ x: 580, width: 68 }, 800, 660)).toBe(0);
});
