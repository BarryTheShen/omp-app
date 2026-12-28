/** What is this far below or above the view is drawn ahead, so scrolling meets drawn pages. */
const DRAW_AHEAD = "600px 0px";
/** What is farther from the view than this is let go of: a few pages each way stay. */
const KEEP_WITHIN = "3000px 0px";

/** Draws places of a long document as they come near the view, and lets go of them once they are far from it. */
export class NearView {
  readonly #near: IntersectionObserver;
  readonly #far: IntersectionObserver;
  readonly #draws = new Map<Element, () => void>();
  readonly #letsGo = new Map<Element, () => void>();

  constructor(root: HTMLElement | null) {
    const watch = (rootMargin: string, near: boolean, work: Map<Element, () => void>) => {
      const observer = new IntersectionObserver(
        (entries) => {
          for (const { target, isIntersecting } of entries) {
            const run = isIntersecting === near ? work.get(target) : undefined;
            if (run === undefined) continue;
            work.delete(target);
            observer.unobserve(target);
            run();
          }
        },
        { root, rootMargin },
      );
      return observer;
    };
    this.#near = watch(DRAW_AHEAD, true, this.#draws);
    this.#far = watch(KEEP_WITHIN, false, this.#letsGo);
  }

  /** Runs `draw` once, when `place` is near the view (at once when it is). */
  whenNear(place: Element, draw: () => void): void {
    this.#draws.set(place, draw);
    this.#near.observe(place);
  }

  /** Runs `letGo` once, when `place` is far from the view. */
  whenFar(place: Element, letGo: () => void): void {
    this.#letsGo.set(place, letGo);
    this.#far.observe(place);
  }

  /** `place` is gone. */
  forget(place: Element): void {
    this.#draws.delete(place);
    this.#near.unobserve(place);
  }

  stop(): void {
    this.#near.disconnect();
    this.#far.disconnect();
  }
}
