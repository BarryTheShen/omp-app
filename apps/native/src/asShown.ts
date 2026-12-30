import { useRef } from "react";

/**
 * What a sheet or a full-screen picture shows, held as it was while it goes: iOS still shows it for a third of a second
 * after it was shut. What it was opened with is gone by then, and it slid away empty, or with another page of it, whose
 * text iOS stretched on the way.
 */
export function useAsShown<T>(visible: boolean, shown: T): T {
  const last = useRef(shown);
  if (visible) last.current = shown;
  return last.current;
}
