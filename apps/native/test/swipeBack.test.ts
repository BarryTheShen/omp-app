import "./fakeReactNative";
import { expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import { closesPages, swipeLetGo } from "../src/swipeBack";
import type { TouchedElement } from "../src/touched";

const { smoothEnds, smoothTap, watchSmoothness } = await import("../src/smoothness");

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

test("one in a sheet over the page, or in what scrolls sideways itself, does not close the page", () => {
  const nothing = () => undefined;
  const client = { noteEvent: nothing, noteUse: nothing, noteInFront: nothing };
  watchSmoothness(client as unknown as AppClient);
  let closed = 0;
  const gone = closesPages(() => {
    closed += 1;
  });
  /** A finger on what is drawn from `props`, outermost first, that goes from the left edge to the right. */
  const swipe = (...props: Record<string, unknown>[]) => {
    const on = props.reduce<TouchedElement | null>(
      (around, memoizedProps) => ({ return: around, memoizedProps }),
      null,
    );
    smoothTap(8, 400, on);
    smoothEnds(150, 410);
  };
  swipe({}, { visible: true, onRequestClose: nothing }, { value: "typed words" });
  swipe({}, { horizontal: true }, {});
  // What scrolls in native code or in a page of its own, and says nothing of it.
  swipe({}, { markdown: "Run it:\n\n```sh\ncat a-long-line\n```" }, {});
  swipe({}, { markdown: "a | b\n--- | ---\n1 | 2" }, {});
  swipe({}, { markdown: "> | a | b |\n> |---|---|\n> | 1 | 2 |" }, {});
  swipe({}, { markdown: "So\n$$E = mc^2$$" }, {});
  swipe({}, { dom: { scrollEnabled: false } }, {});
  expect(closed).toBe(0);
  swipe({}, { horizontal: false }, {});
  swipe({}, { markdown: "Two words - or `three` | four, for $5" }, {});
  expect(closed).toBe(2);
  gone();
});
