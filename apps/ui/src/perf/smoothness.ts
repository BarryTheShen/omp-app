import { type AppClient, HITCH_MS, noteDoing, Smoothness } from "@omp-app/client";

/**
 * How smooth the page is for its person (every page: browser, Zen panel, desktop page, lite), counted by the client's
 * `Smoothness` from the page's own events and frames: lag spikes and freezes with what was going on and, in Chromium,
 * the script that held the page (long animation frames); scrolls; typing; rage clicks; and dead clicks, a click on a
 * button, link or tab after which nothing on the page changed within a second. A control is named by its label, never
 * by what a message says.
 */

const TICK_MS = 100;
const DEAD_WAIT_MS = 1_000;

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
      // A double or triple click on text that selected it is how a word or paragraph is selected, not rage: the
      // desktop's 30 "rage clicks on text" in a day were that (2026-12-21). Clicks that select nothing still count.
      const selecting =
        control === null && event.detail >= 2 && !(window.getSelection()?.isCollapsed ?? true);
      if (!selecting)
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
