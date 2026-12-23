import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stayAt } from "./stayAt";

let resized: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  resized = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      readonly #heard: () => void;
      constructor(heard: () => void) {
        this.#heard = heard;
      }
      observe(): void {
        resized.push(this.#heard);
      }
      disconnect(): void {
        resized = resized.filter((heard) => heard !== this.#heard);
      }
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A page whose content grows by `grow`, and how often a part of it was scrolled to. */
function page() {
  let height = 1000;
  const element = Object.defineProperties(new EventTarget(), {
    firstElementChild: { value: {} },
    scrollHeight: { get: () => height },
  }) as HTMLElement;
  const part = () => ({ scrollIntoView: vi.fn() }) as unknown as HTMLElement;
  return {
    element,
    part,
    grow() {
      height += 100;
      for (const heard of resized) heard();
    },
  };
}
const times = (part: HTMLElement): number => vi.mocked(part.scrollIntoView).mock.calls.length;

test("a jump holds its part while the page fills, until the reader moves the page", () => {
  const { element, part, grow } = page();
  const statistics = part();
  stayAt(element, statistics);
  expect(times(statistics)).toBe(1);
  grow();
  grow();
  expect(times(statistics)).toBe(3);
  element.dispatchEvent(new Event("wheel"));
  grow();
  expect(times(statistics)).toBe(3);
});

test("the next jump takes over, and a hold ends by itself", () => {
  const { element, part, grow } = page();
  const usage = part();
  const speed = part();
  stayAt(element, usage);
  stayAt(element, speed);
  grow();
  expect([times(usage), times(speed)]).toEqual([1, 2]);
  vi.advanceTimersByTime(10_000);
  grow();
  expect(times(speed)).toBe(2);
});
