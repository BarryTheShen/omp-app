/**
 * One Workbench thread's timeline (`A0.threads`), kept current: read again when its entries grew. The list is the web
 * app's shared one (`useWorkThreadList`), and so are the reads kept per connection (`keptThreadRead`): a thread opened
 * again shows at once, then is read afresh. Before, every opening waited on the server's read with an empty screen
 * (2026-12-09: "Loading threads still waits too long on phone"). Each opening's first read is timed into the server's
 * log (`workbench-thread`, `native`: `read_ms` until the server answered, `total_ms` until drawn, `cached` when it
 * showed at once), as the web app's are; its own figures are browser-only.
 */
import type { AppClient } from "@omp-app/client";
import {
  AppPort,
  type WorkThreadEntry,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { follow } from "../../ui/src/follow";
import {
  afterChange,
  freshThreadRead,
  keepThreadRead,
  keptThreadRead,
} from "../../ui/src/panels/workbench/threads";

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
  const [summary, setSummary] = useState<WorkThreadSummary | null>(
    () => keptThreadRead(client, id)?.summary ?? null,
  );
  const [entries, setEntries] = useState<readonly WorkThreadEntry[]>(
    () => keptThreadRead(client, id)?.entries ?? [],
  );
  const [problem, setProblem] = useState<string | null>(null);
  /** The opening's first read, until it is timed: when it started, and whether the thread showed at once. */
  const timing = useRef<{ readonly started: number; readonly cached: number } | null>(null);
  const reread = useCallback(async () => {
    const read = await client
      .port(WorkThreadsPort)
      .read({ id })
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : String(error));
        throw error;
      });
    keepThreadRead(client, id, read);
    setProblem(null);
    setSummary(read.summary);
    setEntries(read.entries);
    const timed = timing.current;
    if (timed !== null) {
      timing.current = null;
      const readMs = Math.round(performance.now() - timed.started);
      requestAnimationFrame(() =>
        client
          .port(AppPort)
          .reportClientTrace({
            marks: {
              read_ms: readMs,
              total_ms: Math.round(performance.now() - timed.started),
              cached: timed.cached,
              entries: read.entries.length,
            },
            gaps: [],
            supported: ["workbench-thread", "native"],
          })
          .catch(() => undefined),
      );
    }
    const newest = read.entries[read.entries.length - 1];
    // Read up to its newest entry: no longer new to the person, on any device.
    if (newest !== undefined)
      void client
        .port(WorkThreadsPort)
        .seen({ id, at: newest.at })
        .catch(() => undefined);
  }, [client, id]);
  useEffect(() => {
    const kept = keptThreadRead(client, id);
    setSummary(kept?.summary ?? null);
    setEntries(kept?.entries ?? []);
    let shown = kept;
    const markSeen = (read: { readonly entries: readonly WorkThreadEntry[] }): void => {
      const newest = read.entries[read.entries.length - 1];
      if (newest !== undefined)
        void client
          .port(WorkThreadsPort)
          .seen({ id, at: newest.at })
          .catch(() => undefined);
    };
    // Read ahead with its chat and kept current since (`preloadOpenThreads`): it shows as it is, with no read.
    if (kept !== null && freshThreadRead(client, id)) {
      timing.current = null;
      markSeen(kept);
    } else {
      timing.current = { started: performance.now(), cached: kept === null ? 0 : 1 };
      void reread().catch(() => undefined);
    }
    const stops = [
      client.onOutage(() => void reread().catch(() => undefined)),
      follow(client.subscribe(WorkThreadsPort, "changed"), (change) => {
        if (change.id !== id || change.summary === undefined) {
          if (change.id === id) void reread().catch(() => undefined);
          return;
        }
        // The preload's follower may have applied it already; else the change's own entry is appended.
        const current = keptThreadRead(client, id);
        const next =
          current !== null && current !== shown && freshThreadRead(client, id)
            ? current
            : afterChange(shown, change);
        if (next === null) {
          setSummary(change.summary);
          void reread().catch(() => undefined);
          return;
        }
        shown = next;
        keepThreadRead(client, id, next);
        setSummary(next.summary);
        setEntries(next.entries);
        if (next.entries.length > (kept?.entries.length ?? 0)) markSeen(next);
      }),
    ];
    return () => {
      timing.current = null;
      for (const stop of stops) stop();
    };
  }, [client, id, reread]);
  return { summary, entries, reread, problem };
}
