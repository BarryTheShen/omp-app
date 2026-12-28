import type { AppClient } from "@omp-app/client";
import type { ClientTraceReport } from "@omp-app/contracts";
import { type RefObject, useLayoutEffect, useRef } from "react";
import { clientTags } from "./frames";

/**
 * Whether the text someone reads at a chat's end goes back down. Under a reader who follows, a line goes up as new ones
 * come in; one that goes down again was put too high, or the end was drawn in steps, and with most steps omp takes that
 * looks like flashing (the owner, Dec 27, 2026: "weird flashing (fast moving up and down …)"). Nothing saw it before: the
 * probes watched the reader's scrolls, and this is none.
 */

/** A line lower by less than this is a rounding, no move one sees. */
const LEAST_PX = 8;
/** The hand's press, or a shortcut, this long before explains it: a card shut by its reader. */
const HAND_MS = 1_000;
/** At most this many are told in a minute, and as many traces a page. */
const MOST_A_MINUTE = 10;

/** Under all of a chat's entries: one that comes in over such a row, a long reply, takes it down. */
const UNDER_ALL = /^live:(working|shell|tools)/;

/** A row as it stood on the screen. */
export interface SeenRow {
  readonly key: string;
  readonly kind: string;
  /** From the list's top edge. */
  readonly top: number;
  readonly height: number;
}

/** A row's kind and heights as one word of a trace. */
const word = (...parts: readonly (string | number)[]): string =>
  parts
    .join("-")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "")
    .slice(0, 60);

/**
 * How far down the text went from one look to the next, by the topmost entry seen in both, and what changed meanwhile, as
 * words: a row's heights (`entry-109-72`), one that came (`came-toolgroup-49`) or went. Null when it did not.
 */
export function wentDown(
  before: readonly SeenRow[],
  now: readonly SeenRow[],
): { readonly px: number; readonly changed: readonly string[] } | null {
  const was = new Map(before.map((row) => [row.key, row]));
  const top = now.find((row) => was.has(row.key) && !UNDER_ALL.test(row.key));
  const px = top === undefined ? 0 : Math.round(top.top - (was.get(top.key)?.top ?? top.top));
  if (px < LEAST_PX) return null;
  const is = new Set(now.map((row) => row.key));
  return {
    px,
    changed: [
      ...now.flatMap((row) => {
        const old = was.get(row.key);
        if (old === undefined) return [word("came", row.kind, Math.round(row.height))];
        return Math.abs(old.height - row.height) < 1
          ? []
          : [word(row.kind, Math.round(old.height), Math.round(row.height))];
      }),
      ...before.flatMap((row) =>
        is.has(row.key) ? [] : [word("went", row.kind, Math.round(row.height))],
      ),
    ].slice(0, 20),
  };
}

let hand = Number.NEGATIVE_INFINITY;
let listening = false;

/** Notes the hand's presses and shortcuts on the page; once a page. */
function noteHand(): void {
  if (listening) return;
  listening = true;
  const quietly = { capture: true, passive: true } as const;
  const pressed = (): void => {
    hand = performance.now();
  };
  document.addEventListener("pointerdown", pressed, quietly);
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.key === "Enter") pressed();
    },
    quietly,
  );
}

let sink: ((trace: ClientTraceReport) => void) | null = null;
const told: number[] = [];

/** Sends each text that went down to `report`, the server's debug log. Returns the function that stops it. */
export function traceStillness(report: (trace: ClientTraceReport) => void): () => void {
  sink = report;
  return () => {
    if (sink === report) sink = null;
  };
}

/** The rows on the screen, topmost first, of those `drawn`, by key. */
function rowsSeen(element: HTMLElement, drawn: ReadonlyMap<unknown, Element>): SeenRow[] {
  const edge = element.getBoundingClientRect();
  const rows: SeenRow[] = [];
  for (const [key, row] of drawn) {
    if (!row.isConnected) continue;
    const box = row.getBoundingClientRect();
    if (box.bottom <= edge.top || box.top >= edge.bottom) continue;
    rows.push({
      key: String(key),
      kind: (row as HTMLElement).dataset.kind ?? "row",
      top: box.top - edge.top,
      height: box.height,
    });
  }
  return rows.sort((a, b) => a.top - b.top);
}

/**
 * Tells of a text that went down under a reader who follows (`following`, `reader`: when they last scrolled), as a
 * `jump` of the device and in the server's log with the rows that changed. `drawn` are the list's rows by key. Returns the
 * look at the list, to be called once each drawing of it is on the screen.
 */
export function useStillness(
  scrollRef: RefObject<HTMLElement | null>,
  drawn: ReadonlyMap<unknown, Element>,
  following: RefObject<boolean>,
  reader: RefObject<{ readonly at: number }>,
  client: Pick<AppClient, "noteEvent">,
): () => void {
  const last = useRef<{ readonly rows: readonly SeenRow[]; readonly view: number } | null>(null);
  useLayoutEffect(noteHand, []);
  return () => {
    const element = scrollRef.current;
    const before = last.current;
    const now = performance.now();
    if (
      element === null ||
      element.clientHeight === 0 ||
      !following.current ||
      now - Math.max(reader.current.at, hand) < HAND_MS
    ) {
      last.current = null;
      return;
    }
    const seen = { rows: rowsSeen(element, drawn), view: element.clientHeight };
    last.current = seen;
    // A view of another height moves its text with the box below it.
    if (before === null || before.view !== seen.view) return;
    const down = wentDown(before.rows, seen.rows);
    if (down === null) return;
    while (told[0] !== undefined && now - told[0] > 60_000) told.shift();
    if (told.length >= MOST_A_MINUTE) return;
    told.push(now);
    client.noteEvent({ type: "jump", name: "the text at a chat's end", px: down.px }, now);
    sink?.({
      marks: { down_px: down.px, view_px: seen.view, rows: seen.rows.length },
      gaps: [],
      supported: ["text-down", ...clientTags(), ...down.changed],
    });
  };
}
