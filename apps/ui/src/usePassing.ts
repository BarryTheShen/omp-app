import { useEffect, useState } from "react";

/** How long words of a failed action stand: long enough to be read, and gone before they are taken for a state. */
export const FAILED_FOR_MS = 12_000;

/** And of one that did what it says, on its own button. */
export const COPIED_FOR_MS = 2_000;

/** Words that stand for `ms` and go by themselves; the same words said again stand as long once more. */
export function usePassing(ms: number): [string | null, (words: string | null) => void] {
  const [said, setSaid] = useState<{ readonly words: string } | null>(null);
  useEffect(() => {
    if (said === null) return;
    const timer = setTimeout(() => setSaid(null), ms);
    return () => clearTimeout(timer);
  }, [said, ms]);
  const [say] = useState(
    () =>
      (words: string | null): void =>
        setSaid(words === null ? null : { words }),
  );
  return [said?.words ?? null, say];
}
