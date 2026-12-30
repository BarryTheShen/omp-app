import { type AppClient, notePlace, noteStep, Smoothness } from "@omp-app/client";
import { AppState, Dimensions } from "react-native";
import { waitsInFront } from "../../ui/src/perf/waits";
import { RIGHT_EDGE } from "./sideSwipe";
import { swipeLetGo } from "./swipeBack";
import { type TouchedElement, touchedName, touchedPage, touchedPlace } from "./touched";

/**
 * How smooth the phone app is for its person, counted by the client's `Smoothness` as the web pages count theirs and
 * told to the server's report: a JavaScript thread held 200 ms or more (a 100 ms tick that came that late) is a lag
 * spike, 2 s a freeze; typing from a change of the box's text to the next frame; three taps within a second in one
 * spot. What the person does goes into the app's recording (`recorder.ts`), which says what the app did around each,
 * and how long they use the app is counted here: in front of them. Crashes are told already (`diagnostics.ts`), scrolls
 * where they are drawn (`scrollFrames.ts`), text that moves by itself in the chat (`readingPlace.ts`). The box calls
 * `smoothKey`, the app's root view `smoothTap`, `smoothMoves` and `smoothEnds`, the navigator `smoothScreen`.
 */

const TICK_MS = 100;
/** How far a finger moves at most in a tap (points): past that iOS scrolls what is under it. */
const TAP_PT = 10;
/** How far sideways it goes at least in a swipe (points). */
const SWIPE_PT = 40;

let current: AppClient | undefined;
let smooth: Smoothness | undefined;
let framing = false;
/** The screen on show, for a rage tap's name: a bare "tap" left open where the finger kept trying (2026-12-21). */
let screen = "";
/** How many screens are under it: none, and a swipe back has nowhere to go. */
let under = 0;
/**
 * Where and when the finger went down, whether that was on the page itself (`touchedPage`), and whether it moved away from
 * there; null once a scroll or a swipe took it.
 */
let down: {
  readonly x: number;
  readonly y: number;
  readonly at: number;
  readonly onPage: boolean;
  away: boolean;
} | null = null;
/** When a finger or a key was last on the app. */
let touched = Number.NEGATIVE_INFINITY;

/** When the person last touched the app or typed (`performance.now()`): what looks at the screen waits until they rest. */
export const lastTouch = (): number => touched;

/** Starts counting (once), telling the client the app connected with last: a server switch makes a new one. */
export function watchSmoothness(client: AppClient): void {
  current = client;
  if (smooth !== undefined) return;
  const counting = new Smoothness((event, from) => current?.noteEvent(event, from));
  smooth = counting;
  let last = performance.now();
  let away = AppState.currentState === "background";
  const tick = (): void => {
    const now = performance.now();
    const waited = now - last;
    last = now;
    if (AppState.currentState !== "active") return;
    current?.noteUse(Math.min(waited, 1_000));
    counting.tick(now, waited);
  };
  // None in the background: nobody uses the app there, and ten looks a second would keep the phone awake while it stays
  // connected (`stayConnected.ts`).
  let ticking = away ? undefined : setInterval(tick, TICK_MS);
  AppState.addEventListener("change", (state) => {
    // `inactive` is the app under Control Center or on its way out: still the one in front.
    if (state === "background" && !away) {
      away = true;
      clearInterval(ticking);
      waitsInFront(false);
      current?.noteInFront(false);
    } else if (state === "active" && away) {
      away = false;
      last = performance.now();
      ticking = setInterval(tick, TICK_MS);
      current?.noteInFront(true);
      waitsInFront(true);
    }
  });
}

function frame(): void {
  smooth?.frame(performance.now());
  if (smooth?.wantsFrames === true) requestAnimationFrame(frame);
  else framing = false;
}

/** The box's text changed: a key, timed to the frame that shows it. */
export function smoothKey(): void {
  touched = performance.now();
  if (smooth === undefined) return;
  noteStep("types");
  smooth.key(performance.now());
  if (framing) return;
  framing = true;
  requestAnimationFrame(frame);
}

/** The screen now on show (the navigator's name for it, as the crash steps have it), and how many are under it. */
export function smoothScreen(name: string, screensUnder: number): void {
  screen = name;
  under = screensUnder;
  noteStep(`screen ${name}`);
  notePlace({ screen: name });
}

/** A finger went down at `x`, `y` on `on` (the root view's capture, which takes nothing from the touch). */
export function smoothTap(x: number, y: number, on?: TouchedElement | null): void {
  touched = performance.now();
  if (smooth === undefined) return;
  down = { x, y, at: touched, onPage: touchedPage(on), away: false };
  const named = touchedName(on);
  const place = touchedPlace(x, y, Dimensions.get("window"));
  noteStep(`tap ${named ?? place}`);
  smooth.click(
    performance.now(),
    x,
    y,
    `tap ${named ?? (screen === "" ? place : `on ${screen} ${place}`)}`,
  );
}

/** The finger moved away from where it went down, and was no tap: said once for each finger. */
function noTap(): void {
  if (down === null || down.away) return;
  down.away = true;
  noteStep("finger scrolls");
  smooth?.dragged();
}

/** The finger is at `x`, `y` now (the root view's, so on every screen): away from where it went down, it was no tap. */
export function smoothMoves(x: number, y: number): void {
  touched = performance.now();
  if (down !== null && Math.hypot(x - down.x, y - down.y) > TAP_PT) noTap();
}

/** A scroll or a swipe took the finger: quick flicks down a thread were told as taps nothing answered. */
export function smoothScrolls(): void {
  noTap();
  down = null;
}

/**
 * The finger went up at `x`, `y`, and nothing had taken it (`smoothScrolls`): a swipe in from the screen's edge was
 * lost then (three in a second to get from the details panel to the chats list, 2026-12-28). One that would have closed a
 * page does so all the same (`swipeBack.ts`).
 */
export function smoothEnds(x: number, y: number): void {
  const from = down;
  down = null;
  if (from === null) return;
  const across = x - from.x;
  const window = Dimensions.get("window");
  const inFrom = across > 0 ? from.x : window.width - from.x;
  const sideways = Math.abs(across) >= SWIPE_PT && Math.abs(across) > Math.abs(y - from.y);
  if (!sideways || inFrom > RIGHT_EDGE) return;
  const way = across > 0 ? "right" : "left";
  const took = Math.round(performance.now() - from.at);
  noteStep(
    `swipe ${way} that nothing took: ${Math.round(Math.abs(across))} pt in ${took} ms, ${under} screens under it`,
  );
  smooth?.lostSwipe(
    performance.now(),
    way,
    `swipe ${way} on ${screen} ${touchedPlace(from.x, from.y, window)}`,
  );
  if (from.onPage) swipeLetGo(way, took);
}
