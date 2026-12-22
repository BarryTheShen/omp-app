/**
 * Your accounts' usage windows as omp reads them, for the Usage panel and the dashboards, the web's and the iPhone app's:
 * no DOM, React's hooks only.
 */
import type { AppClient } from "@omp-app/client";
import { UsageLimitStore, UsageLimitsResult } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { follow } from "../follow";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { failureText } from "./problems";

/**
 * How often the "resets in" words move on. The limits themselves come from the server, which reads them every 5 minutes
 * and every minute near a limit, and sends each read (`changed`, #2781).
 */
const CLOCK_EVERY_MS = 60_000;

/**
 * The accounts as this device saw them last: shown at once, after a reload or a launch too, with the time they were read.
 * The phone kept none, and its Usage tab said "Reading…" for 3.8 s on a usual open, up to 67 s (2026-12-22).
 */
const kept = lastSeen<UsageLimitsResult>("accounts", checkedBy(UsageLimitsResult));

/** The accounts' windows, and each fresh reading the server sends, for a part of `screen`. */
export function useLimits(
  client: AppClient,
  screen: "usage" | "dashboard",
): {
  readonly result: UsageLimitsResult | null;
  readonly problem: string | null;
  readonly now: Date;
} {
  const [result, show] = useLastSeen(kept);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let alive = true;
    const read = (found: UsageLimitsResult): void => {
      show(found);
      if (!alive) return;
      setProblem(null);
      setNow(new Date());
    };
    const stop = follow(client.subscribe(UsageLimitStore, "changed"), read);
    client
      .port(UsageLimitStore)
      .read({})
      .then(read)
      .catch(
        (failure: unknown) =>
          alive && setProblem(`Could not read your accounts' usage: ${failureText(failure)}`),
      );
    const timer = setInterval(() => setNow(new Date()), CLOCK_EVERY_MS);
    return () => {
      alive = false;
      stop();
      clearInterval(timer);
    };
  }, [client, show]);
  useWaitProbe(client, `${screen}: your accounts`, result === null && problem === null, screen);
  return { result, problem, now };
}
