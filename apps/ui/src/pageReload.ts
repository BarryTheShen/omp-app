/**
 * The page's own reloads (Reload, Reconnect's fallback, a new launch link, a pairing), watched. On an iPhone's Home
 * Screen app a reload could start and never finish: the page went away for the network (its new link closed "going
 * away") but stayed, its old link open, and stopped answering until the app was swiped away (the server's log,
 * 2026-11-22 20:59). So a reload tells the server's debug log as it starts; a page still here 8 seconds later says so
 * and navigates afresh (`location.replace` to the same address with a new `reload` mark); still here 20 seconds after
 * the start, it says so and asks the person to reopen the app rather than leave them on a page that does nothing. The
 * page the reload lands on tells how long it took, up to the app being up, and what of it the page and its files took. A
 * plain reload took 0.1 to 4.5 seconds on that iPhone.
 *
 * From the press on, the window says "Reloading the app…": it keeps the old page's picture until the new one has
 * something to show, and that picture answers nothing, which over a slow line read as a frozen app (2026-12-23). Of 16
 * reloads over a cross-border link in five days, 5 never landed and left no word: the start is also kept in local
 * storage, so the next time the app opens it tells of a reload the person gave up on.
 */
import type { ClientTraceReport } from "@omp-app/contracts";
import { clientTags } from "./perf/frames";

const KEY = "omp-app:reload";
/** The same start in local storage, which outlives a window that is closed while it reloads. */
const LEFT_KEY = "omp-app:reload-started";
const RETRY_PARAM = "reload";
/** A page still here this long after its reload asked for it navigates afresh. */
export const RETRY_AFTER_MS = 8_000;
/** Still here this long after: the person is asked to reopen the app. */
export const GIVE_UP_AFTER_MS = 20_000;
/** What the page says from the press on, and when it could not reload. */
export const RELOADING_WORDS = "Reloading the app…";
export const REOPEN_WORDS =
  "Could not reload the app. Close it (on an iPhone, swipe it away) and open it again.";
/** An app opened again later than this after a reload that never landed does not say how long its person waited. */
const WAITED_AT_MOST_MS = 10 * 60_000;

interface Started {
  readonly at: number;
  readonly how: string;
  readonly retried?: boolean;
}

/** What a watched reload does to the page, given by the browser (`reloadPage`) or a test. */
export interface ReloadDeps {
  readonly reload: () => void;
  readonly replace: (href: string) => void;
  readonly href: () => string;
  readonly now: () => number;
  readonly later: (run: () => void, ms: number) => void;
  /** Keeps the start for the page it lands on (session storage). */
  readonly keep: (started: Started) => void;
  readonly tell: (stage: string, how: string, marks: Record<string, number>) => void;
  readonly askToReopen: () => void;
}

/** Starts a reload and watches it: a fresh navigation after 8 seconds, the person asked to reopen after 20. */
export function watchReload(how: string, deps: ReloadDeps): void {
  const at = deps.now();
  deps.keep({ at, how });
  deps.tell("start", how, {});
  deps.reload();
  deps.later(() => {
    deps.tell("stalled", how, { after_ms: deps.now() - at });
    deps.keep({ at, how, retried: true });
    const url = new URL(deps.href());
    url.searchParams.set(RETRY_PARAM, String(deps.now()));
    deps.replace(url.href);
    deps.later(() => {
      deps.tell("stuck", how, { after_ms: deps.now() - at });
      deps.askToReopen();
    }, GIVE_UP_AFTER_MS - RETRY_AFTER_MS);
  }, RETRY_AFTER_MS);
}

let sink: ((trace: ClientTraceReport) => void) | null = null;
const waiting: ClientTraceReport[] = [];

function tell(stage: string, how: string, marks: Record<string, number>): void {
  report(["reload", stage, how], marks);
}

/**
 * Tells the server's debug log of a part of the app whose script did not come (`parts.ts`), `after_ms` after it was asked
 * for: nothing said so when the app loaded one ahead, and its person met it hours later.
 */
export function tellOfPart(part: string, how: "lost" | "remembered", afterMs: number): void {
  report(["part", how, part], { after_ms: afterMs });
}

function report(words: readonly string[], marks: Record<string, number>): void {
  const trace: ClientTraceReport = {
    marks: {
      ...marks,
      online: navigator.onLine ? 1 : 0,
      visible: document.visibilityState === "visible" ? 1 : 0,
    },
    gaps: [],
    supported: [...words, ...clientTags()],
  };
  if (sink === null) waiting.push(trace);
  else sink(trace);
}

/** The note over the page, in the banner's place, on a page that does nothing else now. */
let note: HTMLElement | null = null;

function say(words: string, role: "status" | "alert"): void {
  if (note === null) {
    note = document.createElement("div");
    note.className =
      "fixed top-[calc(var(--safe-top)+0.75rem)] left-1/2 z-[1000] w-max max-w-[min(90vw,560px)] -translate-x-1/2 rounded-lg border border-l3 bg-popover px-3.5 py-2 text-[0.8125rem] text-t1 shadow-lg";
    document.body.append(note);
  }
  note.setAttribute("role", role);
  note.textContent = words;
}

/** Runs `then` once what was just put on the page has been drawn; at once on a page nobody sees, which draws nothing. */
function afterDrawing(then: () => void): void {
  if (document.visibilityState === "hidden") {
    then();
    return;
  }
  let ran = false;
  const once = (): void => {
    if (ran) return;
    ran = true;
    then();
  };
  requestAnimationFrame(() => setTimeout(once, 0));
  setTimeout(once, 200);
}

/** Reloads the page, watched (see the file's head); `how` names who asked, for the log. */
export function reloadPage(how: string): void {
  say(RELOADING_WORDS, "status");
  watchReload(how, {
    reload: () => afterDrawing(() => window.location.reload()),
    replace: (href) => window.location.replace(href),
    href: () => window.location.href,
    now: Date.now,
    later: (run, ms) => window.setTimeout(run, ms),
    keep: (started) => {
      try {
        sessionStorage.setItem(KEY, JSON.stringify(started));
        localStorage.setItem(LEFT_KEY, JSON.stringify(started));
      } catch {
        // No storage: the reload goes ahead; the page it lands on cannot tell how long it took.
      }
    },
    tell,
    askToReopen: () => say(REOPEN_WORDS, "alert"),
  });
}

/** What of a load the page and its own files took, from its start, and how much of them came over the network. */
function loadMarks(): Record<string, number> {
  const [page] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  const files = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter(
    (one) => new URL(one.name).pathname.startsWith("/assets/"),
  );
  const last = (ends: number[]): number => Math.round(Math.max(0, ...ends));
  return {
    page_ms: last(page === undefined ? [] : [page.responseEnd]),
    files_ms: last(files.map((one) => one.responseEnd)),
    files_kb: Math.round(files.reduce((sum, one) => sum + one.transferSize, 0) / 1024),
    up_ms: Math.round(performance.now()),
  };
}

function kept(storage: () => Storage, key: string): Started | null {
  try {
    const text = storage().getItem(key);
    storage().removeItem(key);
    return text === null ? null : (JSON.parse(text) as Started);
  } catch {
    // No storage, or a mark that is not ours: nothing to tell.
    return null;
  }
}

/**
 * Sends the reload traces to the server's debug log from now on (those of before first); on the page a reload landed
 * on, tells how long it took and takes the retry's mark off the address; on a page opened after one that never landed,
 * says so. `waited` takes the wait itself, as the person had it. Returns what stops it.
 */
export function traceReloads(
  report: (trace: ClientTraceReport) => void,
  waited: (name: string, ms: number) => void = () => undefined,
): () => void {
  sink = report;
  for (const trace of waiting.splice(0)) report(trace);
  const landed = kept(() => sessionStorage, KEY);
  const left = kept(() => localStorage, LEFT_KEY);
  if (landed !== null) {
    const took = Date.now() - landed.at;
    const retried = landed.retried === true ? 1 : 0;
    tell("landed", landed.how, { took_ms: took, retried, ...loadMarks() });
    waited("reload", took);
  } else if (left !== null) {
    const since = Date.now() - left.at;
    tell("never-landed", left.how, { since_ms: since });
    if (since < WAITED_AT_MOST_MS) waited("reload (closed before it came)", since);
  }
  const url = new URL(window.location.href);
  if (url.searchParams.has(RETRY_PARAM)) {
    url.searchParams.delete(RETRY_PARAM);
    window.history.replaceState(window.history.state, "", url.href);
  }
  return () => {
    if (sink === report) sink = null;
  };
}
