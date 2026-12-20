import type { AppClient } from "@omp-app/client";
import type { DeviceEvent } from "@omp-app/contracts";

/**
 * How smooth the page is for its person, told to the server's 2-hour report as the client's device events (the owner,
 * Dec 20: "as much probes as possible, with cause … for all platforms"), as the desktop app tells its own
 * (`apps/qt/cpp/applog.cpp`):
 * - `hitch`: the page could not draw or take input for 200 ms or more (a 100 ms tick that came that late), with what was
 *   going on meanwhile (`doing`: scrolling, typing, clicks, a chat opening or updating); 2 s or more is a `freeze`, with
 *   the script that held it where the browser names it (Chromium's long animation frames).
 * - `scroll`: a scroll's frames, the longest gap between two and how many came over 33 ms apart.
 * - `typing`: keys pressed in a run, and the longest and mean time from a key to the frame that showed it.
 * - `rage-click`: three clicks within a second in the same spot; `dead-click`: a click on a button, link or tab after which
 *   nothing on the page changed within a second.
 * Names, counts and times only: a control is named by its label, never by what a message says.
 */

const TICK_MS = 100;
const HITCH_MS = 200;
const FREEZE_MS = 2_000;
const SCROLL_ENDS_MS = 600;
const SCROLL_FRAMES_MS = 400;
const TYPING_ENDS_MS = 1_500;
const SLOW_FRAME_MS = 33;
const RAGE_CLICKS = 3;
const RAGE_WITHIN_MS = 1_000;
const RAGE_PX = 24;
const DEAD_WAIT_MS = 1_000;
const MOST_DOINGS = 256;

const doings: { readonly at: number; readonly kind: string }[] = [];

/** Marks what the page is doing now (`chat-open`, `chat-update`, …), named in the next `hitch` if it is slow. */
export function noteDoing(kind: string, at: number = performance.now()): void {
  doings.push({ at, kind });
  if (doings.length > MOST_DOINGS) doings.shift();
}

/** What was done from `from` on: each kind and how often. */
export function doingSince(from: number): Record<string, number> {
  const counted: Record<string, number> = {};
  for (let index = doings.length - 1; index >= 0; index--) {
    const one = doings[index];
    if (one === undefined || one.at < from) break;
    counted[one.kind] = (counted[one.kind] ?? 0) + 1;
  }
  return counted;
}

/**
 * The counting, apart from the page (`watchSmoothness` feeds it the page's events and frames): what it finds goes to
 * `tell`. Times are the page's clock (`performance.now()`).
 */
export class Smoothness {
  readonly #tell: (event: DeviceEvent) => void;
  #lastWheel = 0;
  #scrollStart = 0;
  #scrollLastFrame = 0;
  #scrollFrames = 0;
  #scrollWorst = 0;
  #scrollSlow = 0;
  #scrolling = false;
  #keyWaiting = 0;
  #lastKey = 0;
  #keys = 0;
  #keysShown = 0;
  #keyWorst = 0;
  #keyTotal = 0;
  #rage: { at: number; x: number; y: number }[] = [];

  constructor(tell: (event: DeviceEvent) => void) {
    this.#tell = tell;
  }

  /** The tick came `waited` ms after the one before, at `now`; `where` names what held it, when the browser says. */
  tick(now: number, waited: number, where?: string): void {
    if (waited >= HITCH_MS) {
      const doing = doingSince(now - waited - 300);
      this.#tell({
        type: waited >= FREEZE_MS ? "freeze" : "hitch",
        ms: Math.round(waited),
        ...(Object.keys(doing).length > 0 ? { doing } : {}),
        ...(where === undefined ? {} : { where }),
      });
    }
    if (this.#scrolling && now - this.#lastWheel > SCROLL_ENDS_MS) {
      this.#scrolling = false;
      if (this.#scrollFrames > 0)
        this.#tell({
          type: "scroll",
          ms: Math.round(this.#lastWheel - this.#scrollStart),
          frames: this.#scrollFrames,
          worstMs: Math.round(this.#scrollWorst),
          slowFrames: this.#scrollSlow,
        });
    }
    if (this.#keys > 0 && now - this.#lastKey > TYPING_ENDS_MS) {
      this.#tell({
        type: "typing",
        keys: this.#keys,
        worstMs: Math.round(this.#keyWorst),
        meanMs: this.#keysShown > 0 ? Math.round(this.#keyTotal / this.#keysShown) : 0,
      });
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

  /** A click at `x`, `y` on `name`; the third in a second in the same spot is a rage click. */
  click(now: number, x: number, y: number, name: string): void {
    this.#rage = this.#rage.filter(
      (one) =>
        now - one.at <= RAGE_WITHIN_MS && Math.abs(one.x - x) + Math.abs(one.y - y) <= RAGE_PX,
    );
    this.#rage.push({ at: now, x, y });
    if (this.#rage.length === RAGE_CLICKS) {
      const doing = doingSince(now - 3_000);
      this.#tell({ type: "rage-click", name, ...(Object.keys(doing).length > 0 ? { doing } : {}) });
    }
  }
}

/** A control's name as its person sees it: its label, else what kind of control it is. Never a message's own text. */
export function controlName(element: Element): string {
  const label = element.getAttribute("aria-label") ?? element.getAttribute("title");
  if (label !== null && label.trim() !== "") return label.trim().slice(0, 80);
  const role = element.getAttribute("role") ?? element.tagName.toLowerCase();
  // A button's or tab's own words are the app's; a link's are often a message's, so it is only "a".
  if (role === "button" || role === "tab" || role === "menuitem")
    return (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60) || role;
  return role;
}

const CONTROLS =
  "button, a[href], [role=button], [role=tab], [role=menuitem], [role=option], summary";

/** The page's script that held it longest in the last long animation frame (Chromium): `invoker`, function, file. */
function longFrameScript(entry: PerformanceEntry): string | undefined {
  const scripts =
    (entry as unknown as { scripts?: readonly Record<string, unknown>[] }).scripts ?? [];
  const longest = [...scripts].sort((a, b) => Number(b.duration ?? 0) - Number(a.duration ?? 0))[0];
  if (longest === undefined) return undefined;
  const file =
    String(longest.sourceURL ?? "")
      .split("/")
      .pop() ?? "";
  const named = [longest.invoker, longest.sourceFunctionName, file].filter(
    (part) => typeof part === "string" && part !== "",
  );
  return named.length > 0 ? named.join(" · ").slice(0, 300) : undefined;
}

let watching = false;

/** Starts telling `client` how smooth this page is; once a page. */
export function watchSmoothness(client: AppClient): void {
  if (watching || typeof window === "undefined" || typeof document === "undefined") return;
  watching = true;
  const smooth = new Smoothness((event) => client.noteEvent(event));
  // The browser's own account of long frames (Chromium): the script that held the page, for the spike that follows.
  let lastLong: { readonly end: number; readonly where: string } | undefined;
  if (PerformanceObserver.supportedEntryTypes?.includes("long-animation-frame")) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const where = longFrameScript(entry);
        if (where !== undefined) lastLong = { end: entry.startTime + entry.duration, where };
      }
    }).observe({ type: "long-animation-frame", buffered: false });
  }
  let last = performance.now();
  window.setInterval(() => {
    const now = performance.now();
    const waited = now - last;
    last = now;
    // A page out of sight has its timers slowed by the browser: no spike.
    if (document.visibilityState !== "visible") return;
    const where =
      lastLong !== undefined && now - lastLong.end < waited + 500 ? lastLong.where : undefined;
    if (waited >= HITCH_MS) lastLong = undefined;
    smooth.tick(now, waited, where);
  }, TICK_MS);
  let framing = false;
  // The time the frame's work runs, not the frame's start (`requestAnimationFrame`'s argument): a key handled within a
  // frame came after its start, and key to frame read as less than nothing (-1 ms, Chromium).
  const frame = (): void => {
    smooth.frame(performance.now());
    if (smooth.wantsFrames) requestAnimationFrame(frame);
    else framing = false;
  };
  const wantFrames = (): void => {
    if (framing) return;
    framing = true;
    requestAnimationFrame(frame);
  };
  const scrolled = (): void => {
    noteDoing("scroll");
    smooth.scroll(performance.now());
    wantFrames();
  };
  document.addEventListener("wheel", scrolled, { capture: true, passive: true });
  document.addEventListener("scroll", scrolled, { capture: true, passive: true });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.repeat || ["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(event.key))
        return;
      noteDoing("typing");
      smooth.key(event.timeStamp);
      wantFrames();
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "click",
    (event) => {
      noteDoing("click");
      const target = event.target instanceof Element ? event.target : null;
      const control = target?.closest(CONTROLS) ?? null;
      smooth.click(
        performance.now(),
        event.clientX,
        event.clientY,
        control === null ? "text" : controlName(control),
      );
      if (control === null || control.matches(":disabled, [aria-disabled=true]")) return;
      watchDeadClick(client, control);
    },
    { capture: true, passive: true },
  );
}

/** A click on `control` after which nothing on the page changed, and focus did not move, within a second. */
function watchDeadClick(client: AppClient, control: Element): void {
  const focusBefore = document.activeElement;
  let changed = false;
  const watcher = new MutationObserver(() => {
    changed = true;
    watcher.disconnect();
  });
  watcher.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  window.setTimeout(() => {
    watcher.disconnect();
    if (changed || document.activeElement !== focusBefore || !control.isConnected) return;
    client.noteEvent({ type: "dead-click", name: controlName(control) });
  }, DEAD_WAIT_MS);
}
