import type { AppClient } from "@omp-app/client";
import {
  WORK_THREAD_ETAS_SECTION,
  WorkThreadEtas,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { useMemo } from "react";
import { useStatusSection } from "../../status/useStatus";
import { waitsOnYou } from "./threads";

const NONE: WorkThreadEtas = {};

/** When each open thread's work is there, as its chat said (`thread-etas`); empty on a server from before. */
export function useThreadEtas(client: AppClient): WorkThreadEtas {
  const own = useStatusSection<unknown>(client, "threads", WORK_THREAD_ETAS_SECTION);
  // A server from before the threads' own scope has them beside the running chats and the to-dos.
  const older = useStatusSection<unknown>(client, own.hub ? null : "app", WORK_THREAD_ETAS_SECTION);
  const { value } = own.hub ? own : older;
  return useMemo(() => {
    const read = WorkThreadEtas.safeParse(value);
    return read.success ? read.data : NONE;
  }, [value]);
}

/** What a thread says of its time: "by 12:30 PM", "by Sat 8:00 PM, was 12:30 PM", "due 12:30 PM" once it passed. */
export interface Due {
  readonly text: string;
  readonly late: boolean;
}

export const TIME = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });
const WEEKDAY = new Intl.DateTimeFormat("en", { weekday: "short" });
const DAY = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });

/** Calendar days from `now` to `at`, where the reader is. */
function daysTo(at: number, now: number): number {
  const midnight = (time: number): number => new Date(time).setHours(0, 0, 0, 0);
  return Math.round((midnight(at) - midnight(now)) / 86_400_000);
}

/** A moment in the fewest words that name it from today: its time, with the day unless it is today's. */
export function moment(at: number, now: number): string {
  const days = daysTo(at, now);
  if (days === 0) return TIME.format(at);
  if (days === 1) return `tomorrow ${TIME.format(at)}`;
  if (days === -1) return `yesterday ${TIME.format(at)}`;
  return Math.abs(days) < 7 ? `${WEEKDAY.format(at)} ${TIME.format(at)}` : DAY.format(at);
}

export function dueWords(eta: WorkThreadEtas[string], now: number): Due {
  const late = now > eta.at;
  const was =
    eta.was === undefined
      ? ""
      : `, was ${daysTo(eta.was, eta.at) === 0 ? TIME.format(eta.was) : moment(eta.was, now)}`;
  return { text: `${late ? "due" : "by"} ${moment(eta.at, now)}${was}`, late };
}

/** A thread's time as its row and head say it; null without one, closed, or while it waits on the reader. */
export function dueOf(thread: WorkThreadSummary, etas: WorkThreadEtas, now: number): Due | null {
  const eta = etas[thread.id];
  return eta === undefined || thread.state !== "open" || waitsOnYou(thread)
    ? null
    : dueWords(eta, now);
}
