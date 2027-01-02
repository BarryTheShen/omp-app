/**
 * Your accounts' usage windows as omp reads them, for the Usage panel and the dashboards, the web's and the iPhone app's:
 * no DOM, React's hooks only.
 */
import type { AppClient } from "@omp-app/client";
import { asSentence, UsageLimitStore, UsageLimitsResult } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { follow } from "../follow";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { failureText } from "./problems";

/**
 * How often the "resets in" words move on, and the limits are asked for again while someone looks: by itself the server
 * reads them every 5 minutes, every minute near a limit, and sends each read (`changed`, #2781).
 */
const CLOCK_EVERY_MS = 60_000;

/**
 * A reading older than this is said to be old: the server reads twice in that time, so the line was gone. The panel said
 * 84 % for minutes after a computer was back, an hour after that was so (Dec 26).
 */
const OLD_AFTER_MS = 10 * 60_000;

/** When an old reading was taken; null for one that tells how things are now. */
export function oldReadingAt(result: UsageLimitsResult | null, now: Date): Date | null {
  if (result?.state !== "ready") return null;
  const at = new Date(result.fetchedAt);
  return now.getTime() - at.getTime() > OLD_AFTER_MS ? at : null;
}

/** Whether the page is behind another one; an app without pages runs its timers in front only. */
const behind = (): boolean => typeof document !== "undefined" && document.hidden;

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
    const ask = (): void => {
      client
        .port(UsageLimitStore)
        .read({})
        .then(read)
        .catch(
          (failure: unknown) =>
            alive &&
            setProblem(`Could not load your accounts' usage. ${asSentence(failureText(failure))}`),
        );
    };
    const stop = follow(client.subscribe(UsageLimitStore, "changed"), read);
    // At once on a new link, before the chats and the lists ask for theirs: it is small, and someone looks at it.
    const stopLinks = client.onNewLink(ask);
    ask();
    const timer = setInterval(() => {
      setNow(new Date());
      if (!behind()) ask();
    }, CLOCK_EVERY_MS);
    return () => {
      alive = false;
      stop();
      stopLinks();
      clearInterval(timer);
    };
  }, [client, show]);
  useWaitProbe(client, `${screen}: your accounts`, result === null && problem === null, screen);
  return { result, problem, now };
}
