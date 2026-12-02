/**
 * A subagent's run time between omp's reports. omp reports how long it has run (`durationMs`) only now and then (after
 * a tool call or a message), so the figure shown counts on from the last report, by this machine's clock from when the
 * report arrived here (the server's clock is not compared with it), and never goes back when the next report is a
 * little behind what was shown.
 */
export interface RunTimeMark {
  /** omp's figure in its last report, in ms. */
  readonly reported: number;
  /** When that report arrived here, in ms. */
  readonly at: number;
  /** What was shown when it arrived: the figure does not go below it while the agent runs. */
  readonly floor: number;
}

/** The run time to show at `now`: counted on from the report while it runs, omp's own figure once it has stopped. */
export function runTimeAt(mark: RunTimeMark, now: number, running: boolean): number {
  if (!running) return mark.reported;
  return Math.max(mark.floor, mark.reported + Math.max(0, now - mark.at));
}

/** A new report arrived at `now`. */
export function markRunTime(
  previous: RunTimeMark | null,
  reported: number,
  now: number,
  running: boolean,
): RunTimeMark {
  return { reported, at: now, floor: previous === null ? 0 : runTimeAt(previous, now, running) };
}
