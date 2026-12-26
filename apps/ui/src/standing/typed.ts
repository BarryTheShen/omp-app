import { useState } from "react";

const KEPT = new Map<string, unknown>();

/**
 * What is typed in a form of an agent's; null: it is not open. Kept while this window lives, as the page is taken down
 * whenever another one is in front, and a form closes at a click beside it.
 */
export function useTyped<T>(form: string): readonly [T | null, (typed: T | null) => void] {
  const [typed, setTyped] = useState<T | null>(() => (KEPT.get(form) as T | undefined) ?? null);
  return [
    typed,
    (next) => {
      // Also after the page went: a save that was refused gives back what was typed.
      if (next === null) KEPT.delete(form);
      else KEPT.set(form, next);
      setTyped(next);
    },
  ];
}
