import { useCallback, useState } from "react";

/** The chat list's folded sections (Agents, Pinned, Chats…), by label, kept in this browser. */
const FOLDED = "omp-app.ui.list.folded";
/** The chats whose helpers show under them, by id, the last unfolded last. */
const UNFOLDED = "omp-app.ui.list.helpers";
/** A chat unfolded long ago and never folded again is let go. */
const KEPT = 100;

function read(key: string): ReadonlySet<string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return new Set(Array.isArray(kept) ? kept.filter((name) => typeof name === "string") : []);
  } catch {
    return new Set();
  }
}

function useKeptSet(key: string): readonly [ReadonlySet<string>, (name: string) => void] {
  const [names, setNames] = useState(() => read(key));
  const toggle = useCallback(
    (name: string): void => {
      setNames((now) => {
        const next = new Set(now);
        if (!next.delete(name)) next.add(name);
        const kept = [...next].slice(-KEPT);
        try {
          localStorage.setItem(key, JSON.stringify(kept));
        } catch {
          // No local storage: so until the page goes.
        }
        return new Set(kept);
      });
    },
    [key],
  );
  return [names, toggle];
}

/** Which of the list's sections are folded, and what folds or unfolds one. */
export const useFolded = () => useKeptSet(FOLDED);

/** Which chats have their helpers unfolded, and what folds or unfolds one's: folded at first. */
export const useUnfoldedHelpers = () => useKeptSet(UNFOLDED);
