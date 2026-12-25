/**
 * Whether the place someone reads is flung back and forth: a list's scroll place turning round far more often than a
 * finger can. Two hands on a list do that at every frame (the finger, and code that puts the list back to its end), and
 * no probe saw it (the owner, Dec 25, 2026: "it was flashing up and down"). Fed with each scroll event.
 */
import type { AppClient } from "@omp-app/client";
import { useMemo } from "react";

/** This many turns within `WITHIN_MS`; a thumb shaken as fast as it goes makes five or six. */
const TURNS = 8;
const WITHIN_MS = 1_000;
/** A move back by less is no turn: a list at rest can tremble by a point as its rows are measured. */
const LEAST_PT = 8;

export interface Swing {
  /** The furthest it got in the way it goes now. */
  readonly end: number;
  /** Which way it goes: 1 down the text, -1 up, 0 not known yet. */
  readonly way: -1 | 0 | 1;
  /** When it turned, and by how much, within the last `WITHIN_MS`. */
  readonly turns: readonly { readonly at: number; readonly by: number }[];
}

export const STEADY: Swing = { end: Number.NaN, way: 0, turns: [] };

/** The swing with the list at `y` now, and how far it is flung when it is (told once, then counted anew). */
export function swingOn(was: Swing, y: number, at: number): { swing: Swing; flung: number | null } {
  if (Number.isNaN(was.end)) return { swing: { ...was, end: y }, flung: null };
  const by = y - was.end;
  if (by === 0 || (was.way !== 0 && Math.sign(by) === was.way))
    return { swing: { ...was, end: y }, flung: null };
  if (Math.abs(by) < LEAST_PT) return { swing: was, flung: null };
  const turns = [
    ...was.turns.filter((turn) => at - turn.at < WITHIN_MS),
    ...(was.way === 0 ? [] : [{ at, by: Math.abs(by) }]),
  ];
  const flung = turns.length < TURNS ? null : Math.max(...turns.map((turn) => turn.by));
  return {
    swing: { end: y, way: by > 0 ? 1 : -1, turns: flung === null ? turns : [] },
    flung,
  };
}

/** Where a list is: its place, its rows' height and its own. */
export interface ListPlace {
  readonly contentOffset: { readonly y: number };
  readonly contentSize: { readonly height: number };
  readonly layoutMeasurement: { readonly height: number };
}

export interface SwingWatch {
  /** Called at each scroll event of the list. */
  moved(place: ListPlace): void;
  /** The app moved the list itself: to its end, or to the place it holds. */
  put(to: "end" | "held"): void;
}

/** So many steps before a swing go with it, one trace in `TRACE_EVERY_MS`: they say whose hands were on the list. */
const STEPS_KEPT = 48;
const TRACE_EVERY_MS = 30_000;

/** Tells the server when the list `name` is flung back and forth, and what led to it. */
export function swingWatch(
  client: Pick<AppClient, "noteEvent" | "noteTrace">,
  name: string,
  now: () => number = Date.now,
): SwingWatch {
  let swing = STEADY;
  let steps: string[] = [];
  let last = now();
  let tracedAt = Number.NEGATIVE_INFINITY;
  const step = (what: string) => {
    const at = now();
    steps = [...steps.slice(1 - STEPS_KEPT), `${what}-ms${Math.min(9_999, Math.round(at - last))}`];
    last = at;
    return at;
  };
  return {
    moved: ({ contentOffset: { y }, contentSize, layoutMeasurement }) => {
      const at = step(
        `y${Math.round(y)}-rows${Math.round(contentSize.height)}-list${Math.round(layoutMeasurement.height)}`,
      );
      const seen = swingOn(swing, y, at);
      swing = seen.swing;
      if (seen.flung === null) return;
      const px = Math.round(seen.flung);
      client.noteEvent({ type: "jump", name: `${name}: the text went back and forth`, px });
      if (at - tracedAt < TRACE_EVERY_MS) return;
      tracedAt = at;
      client.noteTrace({ marks: { px }, gaps: [], supported: ["swing", "native", name, ...steps] });
    },
    put: (to) => void step(to),
  };
}

export const useSwingWatch = (client: AppClient, name: string): SwingWatch =>
  useMemo(() => swingWatch(client, name), [client, name]);
