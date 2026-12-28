import { expect, it } from "vitest";
import { inOrder } from "./inOrder";

it("an answer that comes after one asked for later is not shown; one that comes before it is", () => {
  const begin = inOrder();
  const [first, second, third] = [begin(), begin(), begin()];
  // Reads that follow one another faster than they are answered still show.
  expect(first()).toBe(true);
  expect(third()).toBe(true);
  expect(second()).toBe(false);
  expect(begin()()).toBe(true);
});
