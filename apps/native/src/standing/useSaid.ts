import { useCallback, useState } from "react";

/**
 * Why the last change in a part of the page was refused, and what takes each change: its reason stands there until the
 * next one. The change's own promise comes back, for the switch that shows the press meanwhile.
 */
export function useSaid(): readonly [string | null, (work: Promise<void>) => Promise<void>] {
  const [problem, setProblem] = useState<string | null>(null);
  const act = useCallback((work: Promise<void>): Promise<void> => {
    setProblem(null);
    work.catch((failure: unknown) =>
      setProblem(failure instanceof Error ? failure.message : String(failure)),
    );
    return work;
  }, []);
  return [problem, act];
}
