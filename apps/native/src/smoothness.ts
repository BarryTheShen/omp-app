import { type AppClient, noteDoing, Smoothness } from "@omp-app/client";
import { AppState } from "react-native";

/**
 * How smooth the phone app is for its person, counted by the client's `Smoothness` as the web pages count theirs and
 * told to the server's 2-hour report (the owner, Dec 20: "as much probes as possible, with cause … for all platforms"):
 * a JavaScript thread held 200 ms or more (a 100 ms tick that came that late) is a lag spike, 2 s a freeze, with what was
 * going on (scrolling, typing, taps, a chat opening or updating); a scroll's frames; typing from a change of the box's
 * text to the next frame; three taps within a second in one spot. Crashes are told already (`diagnostics.ts`).
 * The transcript calls `smoothScroll`, the box `smoothKey`, the app's root view `smoothTap`.
 */

const TICK_MS = 100;

let current: AppClient | undefined;
let smooth: Smoothness | undefined;
let framing = false;
/** The screen on show, for a rage tap's name: a bare "tap" left open where the finger kept trying (2026-12-21). */
let screen = "";

/** Starts counting (once), telling the client the app connected with last: a server switch makes a new one. */
export function watchSmoothness(client: AppClient): void {
  current = client;
  if (smooth !== undefined) return;
  const counting = new Smoothness((event) => current?.noteEvent(event));
  smooth = counting;
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    const waited = now - last;
    last = now;
    // In the background the app is suspended or its timers slowed: no spike.
    if (AppState.currentState !== "active") return;
    counting.tick(now, waited);
  }, TICK_MS);
}

function frame(): void {
  smooth?.frame(performance.now());
  if (smooth?.wantsFrames === true) requestAnimationFrame(frame);
  else framing = false;
}

function wantFrames(): void {
  if (framing) return;
  framing = true;
  requestAnimationFrame(frame);
}

/** The transcript moved (its `onScroll`). */
export function smoothScroll(): void {
  if (smooth === undefined) return;
  noteDoing("scroll");
  smooth.scroll(performance.now());
  wantFrames();
}

/** The box's text changed: a key, timed to the frame that shows it. */
export function smoothKey(): void {
  if (smooth === undefined) return;
  noteDoing("typing");
  smooth.key(performance.now());
  wantFrames();
}

/** The screen now on show (the navigator's name for it, as the crash steps have it). */
export function smoothScreen(name: string): void {
  screen = name;
}

/** A finger went down at `x`, `y` (the root view's capture, which takes nothing from the touch). */
export function smoothTap(x: number, y: number): void {
  if (smooth === undefined) return;
  noteDoing("click");
  smooth.click(performance.now(), x, y, screen === "" ? "tap" : `tap on ${screen}`);
}
