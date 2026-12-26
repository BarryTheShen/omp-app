import { useEffect, useState } from "react";

/**
 * What the server answers about a file, asked once and never again by itself; `ask` is a new function for another file.
 * `failure` is what went wrong on the way, or, by `setFailure`, afterwards.
 */
export function useAnswer<T>(ask: () => Promise<T>): {
  readonly answer: T | null;
  readonly failure: string | null;
  readonly setFailure: (why: string) => void;
} {
  const [answer, setAnswer] = useState<T | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    ask().then(
      (result) => live && setAnswer(result),
      (error: unknown) =>
        live && setFailure(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      live = false;
    };
  }, [ask]);
  return { answer, failure, setFailure };
}
