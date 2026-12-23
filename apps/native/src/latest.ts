import { useCallback, useRef } from "react";

/**
 * One function for as long as a component lives, that calls the newest `callback`: what it is handed to is not drawn
 * again for a new function, and a running gesture never gets new worklets.
 */
export function useLatest<A extends readonly unknown[], R>(
  callback: (...args: A) => R,
): (...args: A) => R {
  const latest = useRef(callback);
  latest.current = callback;
  return useCallback((...args: A) => latest.current(...args), []);
}
