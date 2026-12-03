/**
 * One Workbench thread's timeline (`A0.threads`), kept current: read again when its entries grew. The list is the web
 * app's shared one (`useWorkThreadList`); the web app's thread hook times its reads with browser-only figures.
 */
import type { AppClient } from "@omp-app/client";
import { type WorkThreadEntry, type WorkThreadSummary, WorkThreadsPort } from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { follow } from "../../ui/src/follow";

export function useThread(
  client: AppClient,
  id: WorkThreadSummary["id"],
): {
  readonly summary: WorkThreadSummary | null;
  readonly entries: readonly WorkThreadEntry[];
  readonly reread: () => Promise<void>;
  /** Why the thread could not be read, until a read works. */
  readonly problem: string | null;
} {
  const [summary, setSummary] = useState<WorkThreadSummary | null>(null);
  const [entries, setEntries] = useState<readonly WorkThreadEntry[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const reread = useCallback(async () => {
    const read = await client
      .port(WorkThreadsPort)
      .read({ id })
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : String(error));
        throw error;
      });
    setProblem(null);
    setSummary(read.summary);
    setEntries(read.entries);
    const newest = read.entries[read.entries.length - 1];
    // Read up to its newest entry: no longer new to the person, on any device.
    if (newest !== undefined)
      void client
        .port(WorkThreadsPort)
        .seen({ id, at: newest.at })
        .catch(() => undefined);
  }, [client, id]);
  useEffect(() => {
    let count = 0;
    void reread().catch(() => undefined);
    const stops = [
      client.onOutage(() => void reread().catch(() => undefined)),
      follow(client.subscribe(WorkThreadsPort, "changed"), (change) => {
        if (change.id !== id) return;
        if (change.summary !== undefined) {
          setSummary(change.summary);
          // Only a change that added entries needs the timeline read again (a `seen` adds none).
          if (change.summary.entries === count) return;
          count = change.summary.entries;
        }
        void reread().catch(() => undefined);
      }),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [client, id, reread]);
  return { summary, entries, reread, problem };
}
