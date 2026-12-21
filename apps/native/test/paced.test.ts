import { expect, test } from "bun:test";
import { paced } from "../src/paced";

test("a burst of changes runs once at once and once at the window's end, never more often", async () => {
  let clock = 0;
  const runs: number[] = [];
  const glance = paced(
    () => runs.push(clock),
    40,
    () => clock,
  );
  glance.poke();
  expect(runs).toEqual([0]);
  // Changes every few ms inside the window: none runs now, one is kept for its end.
  for (const at of [5, 10, 20, 30]) {
    clock = at;
    glance.poke();
  }
  expect(runs).toEqual([0]);
  clock = 40;
  await Bun.sleep(60);
  expect(runs).toEqual([0, 40]);
  // A quiet window after it: the next change runs once its window is over, not before.
  clock = 50;
  glance.poke();
  expect(runs).toEqual([0, 40]);
  glance.stop();
  await Bun.sleep(60);
  expect(runs).toEqual([0, 40]);
});
