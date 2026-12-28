import { useState } from "react";

const KEPT = new Map<string, unknown>();

/**
 * What is typed in a form (an agent's, a task's, a goal's); null: it is not open. Kept while this window lives, as the
 * page is taken down whenever another one is in front, and a form closes at a click beside it. It is set as `useState`
 * is: to a value, or from what is typed by then.
 */
export function useTyped<T extends string | object>(
  form: string,
): readonly [T | null, (typed: T | null | ((now: T | null) => T | null)) => void] {
  const [typed, setTyped] = useState<T | null>(() => (KEPT.get(form) as T | undefined) ?? null);
  return [
    typed,
    (to) => {
      const next = typeof to === "function" ? to((KEPT.get(form) as T | undefined) ?? null) : to;
      // Also after the page went: a save that was refused gives back what was typed.
      if (next === null) KEPT.delete(form);
      else KEPT.set(form, next);
      setTyped(next);
    },
  ];
}
