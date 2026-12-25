import type { SignedOut } from "@omp-app/contracts/chat-host";
import { useEffect, useRef, useState } from "react";

const LOOK_AGAIN_MS = 10_000;

/**
 * Whether a missing sign-in still is (`ask`, `stillSignedOut`), looked at again every ten seconds until it is there:
 * signed in from one chat, every other one that says it is signed out stops saying so. Null until the first answer, and
 * where there is nobody to ask.
 */
export function useStillSignedOut(
  ask: ((what: SignedOut) => Promise<boolean>) | undefined,
  what: SignedOut,
): boolean | null {
  const [missing, setMissing] = useState<boolean | null>(null);
  const asked = useRef({ ask, what });
  asked.current = { ask, what };
  const asks = ask !== undefined;
  const which = `${what.name} ${what.account ?? ""}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `which` is the sign-in asked about, through the ref
  useEffect(() => {
    if (!asks) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = (): void => {
      const { ask, what } = asked.current;
      ask?.(what)
        // A chat that cannot say (its server is out of reach) leaves the row as it is.
        .catch(() => true)
        .then((is) => {
          if (!live) return;
          setMissing(is);
          if (is) timer = setTimeout(look, LOOK_AGAIN_MS);
        });
    };
    look();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [asks, which]);
  return missing;
}
