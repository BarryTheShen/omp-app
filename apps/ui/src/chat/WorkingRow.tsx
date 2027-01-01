import { type ReactNode, useEffect, useState } from "react";
import { workingClock } from "./pauseClock";
import type { ChatActivity } from "./store";

/** What the store says of omp between two steps of its work, or while it writes a call (`ChatStore`'s activity). */
const NO_STEP = "Working";
const NO_STEP_AFTER_MS = 400;

/**
 * The step to name. Between two steps there is none for a tenth of a second, and with each call the line ran through
 * "Thinking", "Working", "Running bash", "Working": the step before stands until there has been none for a while.
 */
function useStep(label: string): string {
  const [step, setStep] = useState(label);
  if (label !== NO_STEP && label !== step) setStep(label);
  useEffect(() => {
    if (label !== NO_STEP) return;
    const timer = setTimeout(() => setStep(label), NO_STEP_AFTER_MS);
    return () => clearTimeout(timer);
  }, [label]);
  return step;
}

/**
 * What omp is doing and how long it has been at it. The Stop button beside the box stops it (Esc does not: a stray Esc
 * stopped chats). Pause (`onPause`) holds every agent at its next step, as omp's `/pause`; a phone has it in its ＋
 * sheet.
 *
 * The line is a grid so that the dot and the time keep their room: the step's name gives way first (its column can
 * shrink to nothing).
 */
export function WorkingRow({
  activity,
  onPause,
}: {
  readonly activity: ChatActivity;
  readonly onPause?: () => void;
}): ReactNode {
  const step = useStep(activity.label);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="flex min-w-0 items-center gap-2 px-1 pb-2 text-xs text-t3">
      <span
        className="grid flex-1 grid-cols-[auto_minmax(0,max-content)_auto_1fr] items-center gap-2"
        role="status"
      >
        <span className="size-1.5 rounded-full bg-live" aria-hidden="true" />
        <span className="truncate text-t2">{step}</span>
        <span className="whitespace-nowrap tabular-nums">{workingClock(now - activity.since)}</span>
      </span>
      {onPause !== undefined && (
        <button
          type="button"
          className="shrink-0 rounded-md px-2 py-0.5 text-t2 hover:bg-l1 hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          title="Agents pause at their next step. A reply or tool that is running finishes first."
          onClick={onPause}
        >
          Pause
        </button>
      )}
    </div>
  );
}

/**
 * The working line's room while nothing runs, on a computer: the line (or the paused one) comes and goes in it, so the
 * chat above does not move when a turn starts or ends. As tall as the line with its Pause button.
 */
export function WorkingRowSpace(): ReactNode {
  return (
    <div aria-hidden="true" className="invisible flex min-w-0 items-center px-1 pb-2 text-xs">
      <span className="py-0.5">Pause</span>
    </div>
  );
}
