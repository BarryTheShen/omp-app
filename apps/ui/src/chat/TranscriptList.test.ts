import { Virtualizer } from "@tanstack/react-virtual";
import { describe, expect, test } from "vitest";
import { movesView, spareChangeAtRest, withRowsToMeasure } from "./TranscriptList";

describe("the spare room a rest sets above an iPhone's transcript", () => {
  test("at the chat's beginning, room the reader sees goes whatever its size", () => {
    // 340 px of room above "Beginning of the chat" with the view at the very top, 120 px wanted for rows not measured
    // yet: the reader saw only blank room with the keyboard up.
    expect(spareChangeAtRest(340, 120, 0, false)).toBe(-340);
    // The view's top inside the room: all of it goes too.
    expect(spareChangeAtRest(340, 120, 200, false)).toBe(-340);
  });

  test("room the reader does not see waits for a drift of 500 px, and room rows still to be measured need stays", () => {
    // The band above the view: a small drift waits, a big one is set.
    expect(spareChangeAtRest(340, 120, 340, false)).toBe(0);
    expect(spareChangeAtRest(340, 120, 5_000, false)).toBe(0);
    expect(spareChangeAtRest(2_000, 120, 5_000, false)).toBe(-1_880);
    // Older messages still to read, and rows shown not measured yet: their room is kept even in view.
    expect(spareChangeAtRest(340, 600, 0, true)).toBe(0);
    expect(spareChangeAtRest(340, 1_200, 0, true)).toBe(860);
  });

  test("room nothing needs goes at once", () => {
    expect(spareChangeAtRest(120, 0, 5_000, false)).toBe(-120);
    expect(spareChangeAtRest(0, 0, 0, false)).toBe(0);
  });
});

describe("the rows an iPhone's transcript draws at rest", () => {
  test("rows read above the view and not measured yet come first, the nearest of them, up to the most at once", () => {
    const unmeasured = new Set([2, 4, 8, 9]);
    const notMeasured = (index: number) => unmeasured.has(index);
    expect(withRowsToMeasure([10, 11, 12], notMeasured, 3)).toEqual([4, 8, 9, 10, 11, 12]);
    expect(withRowsToMeasure([10, 11, 12], notMeasured, 24)).toEqual([2, 4, 8, 9, 10, 11, 12]);
  });

  test("with every row above measured, or none drawn, the rows drawn are TanStack's", () => {
    expect(withRowsToMeasure([3, 4], () => false, 24)).toEqual([3, 4]);
    expect(withRowsToMeasure([], () => true, 24)).toEqual([]);
  });
});

describe("the line being read while the reader scrolls up", () => {
  /** A list of 200 rows of text, 800 px high, at its end; each row is as high as its text takes at the width. */
  function textList() {
    let width = 1_000;
    const high = (index: number) =>
      20 + 24 * Math.ceil(((200 + ((index * 7919) % 1500)) * 8) / width);
    let scrolled: (offset: number, scrolling: boolean) => void = () => undefined;
    const element = {
      scrollTop: 0,
      ownerDocument: { defaultView: globalThis },
    } as unknown as HTMLDivElement;
    const list = new Virtualizer<HTMLDivElement, Element>({
      count: 200,
      getScrollElement: () => element,
      estimateSize: () => 72,
      getItemKey: (index) => `row-${index}`,
      anchorTo: "end",
      overscan: 6,
      scrollToFn: (offset, { adjustments = 0 }) => {
        element.scrollTop = offset + adjustments;
      },
      observeElementRect: (_list, hear) => hear({ width, height: 800 }),
      observeElementOffset: (_list, hear) => {
        scrolled = hear;
        hear(0, false);
      },
    });
    list.shouldAdjustScrollPositionOnItemSizeChange = movesView;
    list._didMount();
    list._willUpdate();
    const draw = (): void => {
      for (let pass = 0; pass < 4; pass += 1)
        for (const { index } of list.getVirtualItems()) list.resizeItem(index, high(index));
    };
    const to = (top: number, scrolling: boolean): void => {
      element.scrollTop = top;
      scrolled(top, scrolling);
    };
    const toEnd = (): void => {
      to(list.getTotalSize() - 800, false);
      draw();
      to(list.getTotalSize() - 800, false);
    };
    for (let index = 0; index < 200; index += 1) list.resizeItem(index, high(index));
    toEnd();
    return {
      narrower: () => {
        width = 700;
        draw();
        toEnd();
      },
      /** One wheel step of 100 px up: how far the line in the middle moved besides. */
      stepUp: (): number => {
        to(element.scrollTop - 100, true);
        const line = list.getVirtualItemForOffset(element.scrollTop + 400);
        const at = (line?.start ?? 0) - element.scrollTop;
        draw();
        scrolled(element.scrollTop, true);
        const now = list.measurementsCache[line?.index ?? 0]?.start ?? 0;
        return Math.round(now - element.scrollTop - at);
      },
    };
  }

  test("rows measured at another width before do not move it", () => {
    const list = textList();
    const steps = () =>
      Array.from({ length: 60 }, () => list.stepUp()).filter((moved) => moved !== 0);
    expect(steps()).toEqual([]);
    list.narrower();
    expect(steps()).toEqual([]);
  });
});
