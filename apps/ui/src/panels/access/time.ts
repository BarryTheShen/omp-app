import { clock } from "../../clock";
import { longLength } from "../../lengths";

/** Whole minutes until a time, the last one counted; 0 once it is over. */
export const minutesLeft = (until: string, now: number = Date.now()): number =>
  Math.max(0, Math.ceil((Date.parse(until) - now) / 60_000));

/** "1 h 45 min left · until 2:47 AM": what is left, then the clock time it ends at. */
export function timeLeft(until: string, now: number = Date.now()): string {
  const minutes = minutesLeft(until, now);
  return `${minutes === 0 ? "0 min" : longLength(minutes * 60_000)} left · until ${clock(Date.parse(until))}`;
}
