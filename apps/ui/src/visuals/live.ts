/**
 * Which figures build up: only those drawn live, while their reply streams or within a few seconds after (the reply
 * saved and drawn again). A figure loaded with the chat's history, scrolled back to, or drawn again for a new theme
 * shows finished. Decided per figure: the time its build-up started is kept by its key, so a figure drawn again
 * mid-build (the streamed text replaced by the saved one) goes on where it was instead of starting over.
 */

/** How long a build-up lasts at most: a figure drawn again after it shows finished. */
const BUILD_MS = 3500;
/** How long after its "Drawing…" placeholder a figure still counts as live. */
const LIVE_AFTER_PLACEHOLDER_MS = 5000;

const started = new Map<string, number>();
const placeholders: { kind: string; start: string; at: number }[] = [];

function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A figure is still being written: its placeholder shows. Its first characters identify it once it is complete. */
export function notePlaceholder(kind: string, body: string): void {
  const start = body.slice(0, 64);
  const now = performance.now();
  const known = placeholders.find(
    (one) => one.kind === kind && (one.start.startsWith(start) || start.startsWith(one.start)),
  );
  if (known) {
    known.at = now;
    if (start.length > known.start.length) known.start = start;
    return;
  }
  placeholders.push({ kind, start, at: now });
  if (placeholders.length > 32) placeholders.shift();
}

/**
 * How far into its build-up figure `key` is, in ms; null when it shows finished. `streaming`: the reply holding it is
 * still streaming (a figure first drawn then is live).
 */
export function buildElapsed(
  key: string,
  kind: string,
  body: string,
  streaming: boolean,
): number | null {
  const now = performance.now();
  const since = started.get(key);
  if (since !== undefined) return now - since < BUILD_MS ? now - since : null;
  if (reducedMotion()) return null;
  const fresh =
    streaming ||
    placeholders.some(
      (one) =>
        one.kind === kind && now - one.at < LIVE_AFTER_PLACEHOLDER_MS && body.startsWith(one.start),
    );
  if (!fresh) {
    // Seen finished once: it stays finished, even if a reply streaming later holds the same figure.
    started.set(key, now - BUILD_MS);
    return null;
  }
  started.set(key, now);
  return 0;
}

/**
 * The charts under tables in rendered Markdown (`[data-vc]`): those drawn live get `vc-live` and how far their
 * build-up is (`--vc-elapsed`), so the page's CSS plays the rest of it. Run after every render, as the streamed
 * Markdown's HTML is written anew for each piece of the reply.
 */
export function stageCharts(root: Element, streaming: boolean): void {
  for (const chart of root.querySelectorAll<HTMLElement>("[data-vc]")) {
    const key = chart.dataset.vc ?? "";
    const elapsed = buildElapsed(key, "chart", key, streaming);
    if (elapsed === null) {
      chart.classList.remove("vc-live");
      continue;
    }
    chart.style.setProperty("--vc-elapsed", `${Math.round(elapsed)}ms`);
    chart.classList.add("vc-live");
  }
}
