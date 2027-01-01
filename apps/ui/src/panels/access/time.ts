/** How long an access goes on, and a computer's state in words. */
import type { AccessMachine, AccessState } from "@omp-app/contracts";
import { moment } from "../../clock";
import { longLength } from "../../lengths";

/** Whole minutes until a time, the last one counted; 0 once it is over. */
export const minutesLeft = (until: string, now: number = Date.now()): number =>
  Math.max(0, Math.ceil((Date.parse(until) - now) / 60_000));

/** "42 min left", "1 h 5 min left". */
export const timeLeft = (until: string): string =>
  `${longLength(minutesLeft(until) * 60_000)} left`;

/** "Off", "On, 42 min left". */
export const shortState = (state: AccessState, reviewPending: boolean): string =>
  state.on ? `On, ${timeLeft(state.until)}` : reviewPending ? "Off, review required" : "Off";

/** When the server last heard of a computer that is off. */
export const lastConnected = ({ state, lastSeenAt }: AccessMachine): string | null =>
  state.on
    ? null
    : lastSeenAt === null
      ? "Never connected"
      : `Last connected ${moment(lastSeenAt)}`;
