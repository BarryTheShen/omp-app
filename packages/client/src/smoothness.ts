import { type DeviceEvent, NOTICED } from "@omp-app/contracts";

/**
 * How smooth an app is for its person, counted the same way on every platform that runs this client (the web pages:
 * `apps/ui/src/perf/smoothness.ts`; the iPhone: `apps/native/src/smoothness.ts`; the desktop app counts alike in
 * `apps/qt/cpp/applog.cpp`), and told to the server's report as device events (the owner, Dec 20: "as much probes as
 * possible, with cause … for all platforms"), each with when it began: the recording says what the app did then
 * (`recorder.ts`):
 * - `hitch`: the app could not draw or take input for 200 ms or more (a 100 ms tick that came that late); 2 s or more is
 *   a `freeze`.
 * - `scroll`: a scroll's frames, the longest gap between two and how many came over 33 ms apart.
 * - `typing`: keys pressed in a run, and the longest and mean time from a key to the frame that showed it.
 * - `rage-click`: three clicks or taps within a second in the same spot.
 * - `dead-click`: a swipe from the screen's edge that nothing took, tried again at once (the iPhone).
 * Names, counts and times only.
 */

const SCROLL_ENDS_MS = 600;
const SCROLL_FRAMES_MS = 400;
const TYPING_ENDS_MS = 1_500;
const SLOW_FRAME_MS = 33;
const RAGE_CLICKS = 3;
const RAGE_WITHIN_MS = 1_000;
const RAGE_PX = 24;
const SWIPE_AGAIN_MS = 1_500;

/**
 * The counting, apart from the page (`watchSmoothness` feeds it the page's events and frames): what it finds goes to
 * `tell`. Times are the page's clock (`performance.now()`).
 */
export class Smoothness {
  readonly #tell: (event: DeviceEvent, from: number) => void;
  #lastWheel = 0;
  #scrollStart = 0;
  #scrollLastFrame = 0;
  #scrollFrames = 0;
  #scrollWorst = 0;
  #scrollSlow = 0;
  #scrolling = false;
  #keyWaiting = 0;
  #firstKey = 0;
  #lastKey = 0;
  #keys = 0;
  #keysShown = 0;
  #keyWorst = 0;
  #keyTotal = 0;
  #rage: { at: number; x: number; y: number }[] = [];
  #lostSwipe: { readonly at: number; readonly way: string } | null = null;

  /** `tell` takes each event and when it began. */
  constructor(tell: (event: DeviceEvent, from: number) => void) {
    this.#tell = tell;
  }

  /** The tick came `waited` ms after the one before, at `now`; `where` names what held it, when the browser says. */
  tick(now: number, waited: number, where?: string): void {
    if (waited >= NOTICED.hitchMs)
      this.#tell(
        {
          type: waited >= NOTICED.freezeMs ? "freeze" : "hitch",
          ms: Math.round(waited),
          ...(where === undefined ? {} : { where }),
        },
        now - waited,
      );
    if (this.#scrolling && now - this.#lastWheel > SCROLL_ENDS_MS) {
      this.#scrolling = false;
      if (this.#scrollFrames > 0)
        this.#tell(
          {
            type: "scroll",
            ms: Math.round(this.#lastWheel - this.#scrollStart),
            frames: this.#scrollFrames,
            worstMs: Math.round(this.#scrollWorst),
            slowFrames: this.#scrollSlow,
          },
          this.#scrollStart,
        );
    }
    if (this.#keys > 0 && now - this.#lastKey > TYPING_ENDS_MS) {
      this.#tell(
        {
          type: "typing",
          keys: this.#keys,
          worstMs: Math.round(this.#keyWorst),
          meanMs: this.#keysShown > 0 ? Math.round(this.#keyTotal / this.#keysShown) : 0,
        },
        this.#firstKey,
      );
      this.#keys = 0;
      this.#keysShown = 0;
      this.#keyWorst = 0;
      this.#keyTotal = 0;
      this.#keyWaiting = 0;
    }
  }

  scroll(now: number): void {
    if (!this.#scrolling) {
      this.#scrolling = true;
      this.#scrollStart = now;
      this.#scrollLastFrame = 0;
      this.#scrollFrames = 0;
      this.#scrollWorst = 0;
      this.#scrollSlow = 0;
    }
    this.#lastWheel = now;
  }

  /** A key went down at `at` (its event's time). */
  key(at: number): void {
    if (this.#keys === 0) this.#firstKey = at;
    this.#keys += 1;
    this.#lastKey = at;
    if (this.#keyWaiting === 0) this.#keyWaiting = at;
  }

  /** A frame was drawn at `now`. */
  frame(now: number): void {
    if (this.#keyWaiting !== 0) {
      const waited = now - this.#keyWaiting;
      this.#keyWorst = Math.max(this.#keyWorst, waited);
      this.#keyTotal += waited;
      this.#keysShown += 1;
      this.#keyWaiting = 0;
    }
    if (this.#scrolling && now - this.#lastWheel < SCROLL_FRAMES_MS) {
      if (this.#scrollLastFrame !== 0) {
        const gap = now - this.#scrollLastFrame;
        this.#scrollWorst = Math.max(this.#scrollWorst, gap);
        if (gap > SLOW_FRAME_MS) this.#scrollSlow += 1;
      }
      this.#scrollFrames += 1;
      this.#scrollLastFrame = now;
    }
  }

  /** Whether a frame is wanted now: while a scroll runs, or a key waits to show. */
  get wantsFrames(): boolean {
    return this.#scrolling || this.#keyWaiting !== 0;
  }

  /** The finger that went down goes on to scroll: neither it nor the ones before it were taps. */
  dragged(): void {
    this.#rage = [];
  }

  /** A click at `x`, `y` on `name`; the third in a second in the same spot is a rage click. */
  click(now: number, x: number, y: number, name: string): void {
    this.#rage = this.#rage.filter(
      (one) =>
        now - one.at <= RAGE_WITHIN_MS && Math.abs(one.x - x) + Math.abs(one.y - y) <= RAGE_PX,
    );
    this.#rage.push({ at: now, x, y });
    if (this.#rage.length === RAGE_CLICKS)
      this.#tell({ type: "rage-click", name }, this.#rage[0]?.at ?? now);
  }

  /** A swipe `way` that nothing took ended, `name` its place; a second one at once is told, as the first was meant. */
  lostSwipe(now: number, way: "left" | "right", name: string): void {
    const last = this.#lostSwipe;
    const again = last !== null && last.way === way && now - last.at <= SWIPE_AGAIN_MS;
    this.#lostSwipe = again ? null : { at: now, way };
    if (again) this.#tell({ type: "dead-click", name }, last.at);
  }
}
