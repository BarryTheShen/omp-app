/** Keys that scroll a list that has the focus: WebKit animates them, as it does the wheel. */
export const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

/** How long a wheel or a scroll key may go without scrolling before it counts as one at an edge, which moves nothing. */
const NO_SCROLL_MS = 150;
/** Whether the page says itself when a scroll has ended. */
const TELLS_END = "onscrollend" in globalThis;
/** A scroll that stood still for this long has ended without the page saying so: its list was hidden in the middle of it. */
const NO_END_MS = 2_000;

/** Whether keys pressed there write, and scroll nothing. */
export const writesIn = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest("input, textarea") !== null);

/**
 * The reader's own scroll of a list, from the wheel, the key or (with `touch`) the finger that starts it to its end. A
 * position written meanwhile stops it in WebKit and is lost under a finger on an iPhone, so what must be written waits
 * for the end. The page itself says when a scroll has ended (`scrollend`); where it does not, one that went no further
 * for `NO_SCROLL_MS` has.
 */
export class ScrollUnderWay {
  /** It has not ended yet. */
  on = false;
  readonly #stop = new AbortController();
  /** The list scrolled since that wheel, key or finger. */
  #moved = false;
  #fingers = 0;
  #idle = 0;

  constructor(
    list: HTMLElement,
    /** Hears that it goes on, or has ended. */
    changed: (on: boolean) => void,
    touch = false,
  ) {
    const set = (on: boolean): void => {
      window.clearTimeout(this.#idle);
      if (this.on === on) return;
      this.on = on;
      changed(on);
    };
    const end = (): void => {
      if (this.on && this.#fingers === 0) set(false);
    };
    const input = (): void => {
      set(true);
      this.#moved = false;
      window.clearTimeout(this.#idle);
      this.#idle = window.setTimeout(end, NO_SCROLL_MS);
    };
    const passive = { passive: true, signal: this.#stop.signal } as const;
    list.addEventListener("wheel", input, passive);
    list.addEventListener(
      "keydown",
      (event) => {
        if (!writesIn(event.target) && SCROLL_KEYS.has(event.key)) input();
      },
      passive,
    );
    list.addEventListener(
      "scroll",
      () => {
        if (!this.on) return;
        this.#moved = true;
        window.clearTimeout(this.#idle);
        this.#idle = window.setTimeout(end, TELLS_END ? NO_END_MS : NO_SCROLL_MS);
      },
      passive,
    );
    list.addEventListener("scrollend", () => this.#moved && end(), passive);
    if (touch) {
      const lifted = (event: TouchEvent): void => {
        this.#fingers = event.touches.length;
        if (!this.on) return;
        // The glide a finger leaves behind goes on as a scroll, and moves the end on with it.
        window.clearTimeout(this.#idle);
        this.#idle = window.setTimeout(end, NO_SCROLL_MS);
      };
      list.addEventListener(
        "touchstart",
        (event) => {
          this.#fingers = event.touches.length;
          input();
        },
        passive,
      );
      list.addEventListener("touchend", lifted, passive);
      list.addEventListener("touchcancel", lifted, passive);
    }
  }

  stop(): void {
    window.clearTimeout(this.#idle);
    this.on = false;
    this.#stop.abort();
  }
}
