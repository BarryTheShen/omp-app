/**
 * Whether the place someone reads is flung back and forth: a list's scroll place turning round far more often than a
 * finger can. Two hands on a list do that at every frame (the finger, and code that puts the list back to its end), and
 * no probe saw it (the owner, Dec 25, 2026: "it was flashing up and down"). Fed with each scroll event.
 */
import type { AppClient } from "@omp-app/client";
import { useMemo } from "react";

/** This many turns within `WITHIN_MS`; a thumb shaken as fast as it goes makes five or six. */
const TURNS = 8;
/** With no finger on the list only the app moves it, and that goes one way: this many are two hands already. */
const TURNS_ALONE = 3;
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

/** The swing with the text at `y` now, and how far it is flung when it is (told once, then counted anew). */
export function swingOn(
  was: Swing,
  y: number,
  at: number,
  finger = true,
): { swing: Swing; flung: number | null } {
  if (Number.isNaN(was.end)) return { swing: { ...was, end: y }, flung: null };
  const by = y - was.end;
  if (by === 0 || (was.way !== 0 && Math.sign(by) === was.way))
    return { swing: { ...was, end: y }, flung: null };
  if (Math.abs(by) < LEAST_PT) return { swing: was, flung: null };
  const turns = [
    ...was.turns.filter((turn) => at - turn.at < WITHIN_MS),
    ...(was.way === 0 ? [] : [{ at, by: Math.abs(by) }]),
  ];
  const flung =
    turns.length < (finger ? TURNS : TURNS_ALONE)
      ? null
      : Math.max(...turns.map((turn) => turn.by));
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

/**
 * How far the text went on the screen, over the list's places. A short chat stands at its end over an empty room, and
 * the keyboard changes the list's height and that room's in turns: the list's place goes to and fro by as much at every
 * frame while its text stays at the end (each "went back and forth" of the simulator, up to 176 pt; the videos show none).
 * So a move counts only as far as it is one from the list's start and from its end alike.
 */
export class TextTravel {
  #was: { readonly y: number; readonly below: number } | null = null;
  #at = 0;

  to({ contentOffset: { y }, contentSize, layoutMeasurement }: ListPlace): number {
    const below = contentSize.height - layoutMeasurement.height - y;
    const [down, nearer] = this.#was === null ? [0, 0] : [y - this.#was.y, this.#was.below - below];
    this.#was = { y, below };
    if (down * nearer > 0) this.#at += Math.abs(down) < Math.abs(nearer) ? down : nearer;
    return this.#at;
  }
}

export interface SwingWatch {
  /** Called at each scroll event of the list: whether a finger is on it, or its scroll has not come to rest. */
  moved(place: ListPlace, finger: boolean): void;
  /** The app moved the list itself: to its end, or to the place it holds. */
  put(to: "end" | "held"): void;
  /** Rows were laid out, over so much empty room at the end (`endSpace.ts`). */
  laid(room: number): void;
  /** What happened to the list last, in words for a trace. */
  steps(): readonly string[];
}

/**
 * The steps before a swing go with it, one trace in `TRACE_EVERY_MS`: they say whose hands were on the list. The newest
 * `STEPS_KEPT`, fewer when they are longer than `TRACE_CHARS`: the server's log cuts the rest off a longer line.
 */
const STEPS_KEPT = 48;
const TRACE_CHARS = 270;
const TRACE_EVERY_MS = 30_000;

/** One step: the list at `y`, or (without a place) put there by the app, or laid out; `ms` after the step before. */
interface Step {
  readonly ms: number;
  readonly put?: "end" | "held" | `laid-${number}`;
  readonly place?: { readonly y: number; readonly rows: number; readonly list: number };
}

/**
 * The steps as short words, the last ones that fit: `y109-r647-l538-16` (rows and list only where they changed), `end-3`,
 * `laid-38-245` (over 38 points of room).
 */
function inWords(steps: readonly Step[]): string[] {
  let was: Step["place"];
  const words = steps.map(({ ms, put, place }) => {
    if (place === undefined) return `${put}-${ms}`;
    const same = was?.rows === place.rows && was.list === place.list;
    was = place;
    return `y${place.y}${same ? "" : `-r${place.rows}-l${place.list}`}-${ms}`;
  });
  return words.join(",").length > TRACE_CHARS ? inWords(steps.slice(1)) : words;
}

/** Tells the server when the list `name` is flung back and forth, and what led to it. */
export function swingWatch(
  client: Pick<AppClient, "noteEvent" | "noteTrace">,
  name: string,
  now: () => number = Date.now,
): SwingWatch {
  let swing = STEADY;
  const text = new TextTravel();
  let steps: Step[] = [];
  let last = now();
  let tracedAt = Number.NEGATIVE_INFINITY;
  const step = (what: Omit<Step, "ms">) => {
    const at = now();
    steps = [...steps.slice(1 - STEPS_KEPT), { ...what, ms: Math.min(9_999, at - last) }];
    last = at;
    return at;
  };
  return {
    moved: (place, finger) => {
      const at = step({
        place: {
          y: Math.round(place.contentOffset.y),
          rows: Math.round(place.contentSize.height),
          list: Math.round(place.layoutMeasurement.height),
        },
      });
      const seen = swingOn(swing, text.to(place), at, finger);
      swing = seen.swing;
      if (seen.flung === null) return;
      const px = Math.round(seen.flung);
      client.noteEvent({ type: "jump", name: `${name}: the text went back and forth`, px });
      if (at - tracedAt < TRACE_EVERY_MS) return;
      tracedAt = at;
      const supported = ["swing", "native", name, ...inWords(steps)];
      client.noteTrace({ marks: { px }, gaps: [], supported });
    },
    put: (to) => void step({ put: to }),
    laid: (room) => void step({ put: `laid-${room}` }),
    steps: () => inWords(steps),
  };
}

export const useSwingWatch = (client: AppClient, name: string): SwingWatch =>
  useMemo(() => swingWatch(client, name), [client, name]);
