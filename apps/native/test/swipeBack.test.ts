import { expect, test } from "bun:test";
import { closesPages, swipeLetGo } from "../src/swipeBack";

test("a quick swipe from the left edge that nothing took closes the page in front, once", () => {
  let closed = 0;
  const gone = closesPages(() => {
    closed += 1;
  });
  swipeLetGo("right", 140);
  expect(closed).toBe(1);
  // One that opens the panel at the right, and a finger that rested on its way.
  swipeLetGo("left", 140);
  swipeLetGo("right", 900);
  expect(closed).toBe(1);
  gone();
  swipeLetGo("right", 140);
  expect(closed).toBe(1);
});
