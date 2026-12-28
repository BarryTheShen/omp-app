import { useCallback, useLayoutEffect, useRef } from "react";

/** Says whether what uses this is still on the page, for an answer that comes seconds later. */
export function useHere(): () => boolean {
  const here = useRef(true);
  useLayoutEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return useCallback(() => here.current, []);
}
