/**
 * Workbench (`A0.threads`), kept current: the threads (updated in place from each `changed` event's summary) and one
 * thread's timeline (read again when its entries grew).
 */
import type { AppClient } from "@omp-app/client";
import { type WorkThreadEntry, type WorkThreadSummary, WorkThreadsPort } from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { follow } from "../../ui/src/follow";

export function useThreadList(client: AppClient): {
  readonly threads: readonly WorkThreadSummary[];
  readonly loaded: boolean;
  /** Why the list could not be read, until a read works; `retry` reads it again. */
  readonly problem: string | null;
  readonly retry: () => void;
} {
  const [threads, setThreads] = useState<readonly WorkThreadSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  useEffect(() => {
    void attempt;
    let active = true;
    const read = () =>
      client
        .port(WorkThreadsPort)
        .list({})
        .then((list) => {
          if (!active) return;
          setThreads(list.threads);
          setLoaded(true);
          setProblem(null);
        })
        .catch((error: unknown) => {
          if (active) setProblem(error instanceof Error ? error.message : String(error));
        });
    void read();
    const stops = [
      client.onOutage(() => void read()),
      follow(client.subscribe(WorkThreadsPort, "changed"), (change) => {
        const summary = change.summary;
        if (summary === undefined) {
          void read();
          return;
        }
        setThreads((current) => {
          const others = current.filter((thread) => thread.id !== summary.id);
          return [summary, ...others].sort((a, b) => b.updatedAt - a.updatedAt);
        });
      }),
    ];
    return () => {
      active = false;
      for (const stop of stops) stop();
    };
  }, [client, attempt]);
  return { threads, loaded, problem, retry };
}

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
