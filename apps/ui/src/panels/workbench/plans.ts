/**
 * How the plan stands in a feature one chat asked another for, which waits for the person's yes (`thread-plans`): the line
 * under the thread's title. No DOM: the web app and the phone draw it.
 */
import type { AppClient } from "@omp-app/client";
import {
  WORK_THREAD_PLANS_SECTION,
  type WorkThreadId,
  type WorkThreadPlan,
  WorkThreadPlans,
} from "@omp-app/contracts";
import { useMemo } from "react";
import { moment } from "../../clock";
import { useStatusSection } from "../../status/useStatus";

/** "The plan waits for your yes", "You said yes, tomorrow 9:00 AM". */
export function planWords({ stands, at }: WorkThreadPlan, now: number): string {
  switch (stands) {
    case "waits":
      return "The plan is waiting for your approval";
    case "yes":
      return `You approved, ${moment(at, now)}`;
    case "answered":
      return `You answered the plan, ${moment(at, now)}`;
    case "changes":
      return "You asked for changes";
    case "no":
      return "You declined";
  }
}

/** What a thread's plan says of it; null without one, and on a server from before. */
export function usePlanWords(client: AppClient, id: WorkThreadId, now: number): string | null {
  const { value } = useStatusSection<unknown>(client, "threads", WORK_THREAD_PLANS_SECTION);
  const plans = useMemo(() => {
    const read = WorkThreadPlans.safeParse(value);
    return read.success ? read.data : null;
  }, [value]);
  const plan = plans?.[id] ?? null;
  return plan === null ? null : planWords(plan, now);
}
