import { useEffect, useState } from "react";

/** Something on its way this long says so ("Sending…"): on a good line it is there before that, and nothing flashes. */
export const SAID_AFTER_MS = 1_000;

/** Whether what shows this has been there for `ms`. */
export function useLate(ms = SAID_AFTER_MS): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return late;
}
