import { clock } from "../../clock";
import { longLength } from "../../lengths";

/** "1 h 45 min left · until 2:47 AM": what is left, then the clock time it ends at. */
export function timeLeft(until: string, now: number = Date.now()): string {
  const end = Date.parse(until);
  const minutes = Math.max(0, Math.ceil((end - now) / 60_000));
  return `${minutes === 0 ? "0 min" : longLength(minutes * 60_000)} left · until ${clock(end)}`;
}
