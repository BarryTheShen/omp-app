import { afterEach, expect, test, vi } from "vitest";
import { NearView } from "./nearView";

afterEach(() => vi.unstubAllGlobals());

test("a page is drawn as it comes near, let go of far away, and drawn again on the way back", () => {
  /** Where each place stands, in px from the view. */
  const at = new Map<object, number>();
  const observers: { look: () => void }[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      readonly #seen = new Set<object>();
      readonly look: () => void;
      constructor(hear: (entries: object[]) => void, { rootMargin }: { rootMargin: string }) {
        const reach = Number.parseInt(rootMargin, 10);
        this.look = () =>
          hear(
            [...this.#seen].map((target) => ({
              target,
              isIntersecting: (at.get(target) ?? 0) <= reach,
            })),
          );
        observers.push(this);
      }
      observe = (place: object) => this.#seen.add(place);
      unobserve = (place: object) => this.#seen.delete(place);
    },
  );
  const view = new NearView(null);
  const drawn = new Set<number>();
  const pages = Array.from({ length: 100 }, () => ({}) as Element);
  const draws = (page: Element, number: number): void =>
    view.whenNear(page, () => {
      drawn.add(number);
      view.whenFar(page, () => {
        drawn.delete(number);
        draws(page, number);
      });
    });
  pages.forEach(draws);
  const scrollTo = (top: number): void => {
    pages.forEach((page, number) => void at.set(page, Math.abs(number * 1_000 - top)));
    for (const { look } of observers) look();
  };
  for (let top = 0; top <= 99_000; top += 500) scrollTo(top);
  expect([...drawn].sort((a, b) => a - b)).toEqual([96, 97, 98, 99]);
  scrollTo(0);
  expect([...drawn]).toEqual([0]);
});
