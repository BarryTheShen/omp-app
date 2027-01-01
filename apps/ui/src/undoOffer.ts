/**
 * The undo line: what was just done and, for eight seconds, the way back ("6 chats paused · Undo"). Every place that
 * can take something back offers it here, and one line shows at a time: a newer one takes the older one's place. No DOM:
 * the web app and the iPhone app each draw it (`UndoLine.tsx`).
 */
import { asSentence } from "@omp-app/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";

export const UNDO_MS = 8000;

export interface UndoOffer {
  /** What was done, without a full stop: "6 chats paused". */
  readonly text: string;
  /** Takes it back; null for a line that only says something (an undo that failed). */
  readonly undo: (() => Promise<unknown>) | null;
}

let offer: UndoOffer | null = null;
/** An undo that failed while a newer line was there: said once that one is gone, so that its Undo is not lost. */
let failed: UndoOffer | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The places that can draw the line now, the newest last: a page over the others draws it, those under it do not. */
let places: readonly symbol[] = [];
const listeners = new Set<() => void>();

function show(next: UndoOffer | null): void {
  offer = next ?? failed;
  if (next === null) failed = null;
  keepUndo(false);
  for (const listener of listeners) listener();
}

/** Shows what was done with its Undo, in place of the one shown before. */
export function offerUndo(text: string, undo: () => Promise<unknown>): void {
  show({ text, undo });
}

/** Keeps the line for as long as a pointer or the focus is on it; then its time starts again. */
export function keepUndo(kept: boolean): void {
  clearTimeout(timer);
  if (offer !== null && !kept) timer = setTimeout(() => show(null), UNDO_MS);
}

/** Undo was pressed: the line goes at once, and comes back with the reason when it did not work. */
export function pressUndo(): void {
  const undo = offer?.undo;
  show(null);
  undo?.().catch((failure: unknown) => {
    const said: UndoOffer = {
      text: `Could not undo. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
      undo: null,
    };
    if (offer === null) show(said);
    else failed = said;
  });
}

export const closeUndo = (): void => show(null);

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The line to draw in this place, null while there is none or a place over this one draws it. */
export function useUndoLine(): UndoOffer | null {
  const [place] = useState(() => Symbol("undo line"));
  useEffect(() => {
    places = [...places, place];
    for (const listener of listeners) listener();
    return () => {
      places = places.filter((each) => each !== place);
      for (const listener of listeners) listener();
    };
  }, [place]);
  return useSyncExternalStore(subscribe, () => (places.at(-1) === place ? offer : null));
}
