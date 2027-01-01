/**
 * The day's briefing folds to one line once it was read: open until this device showed it for a moment, then closed
 * from the next time on. No DOM: the web app and the iPhone app each draw it.
 */
import { useEffect, useState } from "react";
import { ownLastSeen } from "../../lastSeen";

/** When the briefing read last was written. */
const read = ownLastSeen<number>("briefing-read");
/** How long it shows before it counts as read. */
export const BRIEFING_READ_MS = 4000;

/** Whether the briefing written `at` shows whole, and the press that opens or folds it. */
export function useBriefingFold(at: number | null): readonly [boolean, () => void] {
  // Decided as it first shows: it does not fold under the eyes of whoever reads it.
  const [shown, setShown] = useState<{ readonly at: number | null; readonly open: boolean }>({
    at,
    open: at !== null && read.get() !== at,
  });
  const now = shown.at === at ? shown : { at, open: at !== null && read.get() !== at };
  if (now !== shown) setShown(now);
  const { open } = now;
  useEffect(() => {
    if (at === null || !open) return;
    const timer = setTimeout(() => read.set(at), BRIEFING_READ_MS);
    return () => clearTimeout(timer);
  }, [at, open]);
  return [open, () => setShown({ at, open: !open })];
}
