/**
 * omp's statistics in brief (`/stats`) for the dashboards, the web's and the iPhone app's: no DOM, React's hooks only.
 */
import type { AppClient } from "@omp-app/client";
import { StatsPort, type StatsRange, StatsSummary } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { checkedBy, lastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { problemWords } from "./problems";

const STATS_LATER = "omp's statistics in brief come with the next server update.";

/** A range's numbers as this device saw them last: shown at once, after a launch too, while omp counts again. */
const kept = (range: StatsRange) =>
  lastSeen<StatsSummary>(`stats:${range}`, checkedBy(StatsSummary));

/**
 * omp's statistics for `range`, read while `shown` (omp's first read can take a minute). Another range keeps the last
 * numbers on screen, as `reading`, until its own are there: emptied meanwhile, the page grew shorter under the reader and
 * jumped (owner's phone, 2026-12-04). `of` is the range the numbers shown are for.
 */
export function useStats(
  client: AppClient,
  range: StatsRange,
  shown = true,
): {
  readonly summary: StatsSummary | null;
  readonly of: StatsRange | null;
  readonly reading: boolean;
  readonly problem: string | null;
} {
  const [read, setRead] = useState<{ summary: StatsSummary; of: StatsRange } | null>(() => {
    const last = kept(range).get();
    return last === undefined ? null : { summary: last, of: range };
  });
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!shown) return;
    let active = true;
    setProblem(null);
    const last = kept(range).get();
    if (last !== undefined) setRead({ summary: last, of: range });
    client
      .port(StatsPort)
      .summary({ range })
      .then(
        (summary) => {
          kept(range).set(summary);
          if (active) setRead({ summary, of: range });
        },
        (failure: unknown) =>
          active && setProblem(problemWords(failure, STATS_LATER, "read omp's statistics")),
      );
    return () => {
      active = false;
    };
  }, [client, range, shown]);
  const reading = shown && problem === null && read?.of !== range;
  useWaitProbe(client, "dashboard: statistics", reading, "dashboard");
  return { summary: read?.summary ?? null, of: read?.of ?? null, reading, problem };
}
