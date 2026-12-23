/**
 * One Workbench thread's timeline (`A0.threads`), kept current: read again when its entries grew. The list is the web
 * app's shared one (`useWorkThreadList`), and so are the reads kept per connection (`keptThreadRead`): a thread opened
 * again shows at once, then is read afresh. Before, every opening waited on the server's read with an empty screen
 * (2026-12-09: "Loading threads still waits too long on phone"). Each opening's first read is timed into the server's
 * log (`workbench-thread`, `native`: `read_ms` until the server answered, `total_ms` until drawn, `cached` when it
 * showed at once), as the web app's are; its own figures are browser-only.
 */
import type { AppClient } from "@omp-app/client";
import { type WorkThreadEntry, type WorkThreadSummary, WorkThreadsPort } from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { follow } from "../../ui/src/follow";
import { isStandIn } from "../../ui/src/panels/workbench/outbox";
import {
  afterChange,
  freshThreadRead,
  keepOpenedThread,
  keepThreadRead,
  keptThreadRead,
  readThread,
  useRealThreadId,
  useWithOnTheWay,
} from "../../ui/src/panels/workbench/threads";
import { WhenLooked } from "./whenLooked";

export function useThread(
  client: AppClient,
  opened: WorkThreadSummary["id"],
  /** Its screen is the one on top: one covered by another stays and goes on following its thread. */
  onTop: boolean,
): {
  readonly summary: WorkThreadSummary | null;
  readonly entries: readonly WorkThreadEntry[];
  readonly reread: () => Promise<void>;
  /** Why the thread could not be read, until a read works. */
  readonly problem: string | null;
  /** It is as the server has it: read since it was opened here, or kept current before that. */
  readonly current: boolean;
} {
  // Opened while on its way to the server, it goes on under the id it got there.
  const id = useRealThreadId(client, opened);
  const [summary, setSummary] = useState<WorkThreadSummary | null>(
    () => keptThreadRead(client, id)?.summary ?? null,
  );
  const [entries, setEntries] = useState<readonly WorkThreadEntry[]>(
    () => keptThreadRead(client, id)?.entries ?? [],
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [current, setCurrent] = useState(false);
  /** The opening's first read, until it is timed: when it started, and whether the thread showed at once. */
  const timing = useRef<{ readonly started: number; readonly cached: number } | null>(null);
  /**
   * Says the thread was read up to its newest entry, so it is no longer new to its person on any device: with its screen
   * on top and the app in front, else once they are (the app goes on behind others a while).
   */
  const seen = useMemo(
    () =>
      new WhenLooked(() => {
        const newest = keptThreadRead(client, id)?.entries.at(-1);
        if (newest !== undefined)
          void client
            .port(WorkThreadsPort)
            .seen({ id, at: newest.at })
            .catch(() => undefined);
      }),
    [client, id],
  );
  useEffect(() => {
    const look = (state = AppState.currentState): void =>
      seen.looks(onTop && state !== "background");
    look();
    const watch = AppState.addEventListener("change", look);
    return () => watch.remove();
  }, [seen, onTop]);
  const reread = useCallback(async () => {
    // On its way itself: the server knows nothing of it yet.
    if (isStandIn(id)) return;
    const read = await readThread(client, id).catch((error: unknown) => {
      setProblem(error instanceof Error ? error.message : String(error));
      throw error;
    });
    keepThreadRead(client, id, read);
    setProblem(null);
    setSummary(read.summary);
    setEntries(read.entries);
    setCurrent(true);
    const timed = timing.current;
    if (timed !== null) {
      timing.current = null;
      const readMs = Math.round(performance.now() - timed.started);
      requestAnimationFrame(() =>
        client.noteTrace({
          marks: {
            read_ms: readMs,
            total_ms: Math.round(performance.now() - timed.started),
            cached: timed.cached,
            entries: read.entries.length,
          },
          gaps: [],
          supported: ["workbench-thread", "native"],
        }),
      );
    }
    seen.note();
  }, [client, id, seen]);
  useEffect(() => {
    const kept = keptThreadRead(client, id);
    setSummary(kept?.summary ?? null);
    setEntries(kept?.entries ?? []);
    let shown = kept;
    keepOpenedThread(client, id);
    // Read ahead with its chat and kept current since (`preloadOpenThreads`): it shows as it is, with no read.
    if (kept !== null && freshThreadRead(client, id)) {
      timing.current = null;
      setCurrent(true);
      seen.note();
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
        const ahead = keptThreadRead(client, id);
        const next =
          ahead !== null && ahead !== shown && freshThreadRead(client, id)
            ? ahead
            : afterChange(shown, change);
        if (next === null) {
          setSummary(change.summary);
          void reread().catch(() => undefined);
          return;
        }
        shown = next;
        keepThreadRead(client, id, next);
        keepOpenedThread(client, id);
        setSummary(next.summary);
        setEntries(next.entries);
        if (next.entries.length > (kept?.entries.length ?? 0)) seen.note();
      }),
    ];
    return () => {
      timing.current = null;
      for (const stop of stops) stop();
    };
  }, [client, id, reread, seen]);
  const read = useMemo(
    () => (summary?.id === id ? { summary, entries } : keptThreadRead(client, id)),
    [client, id, summary, entries],
  );
  const shown = useWithOnTheWay(client, id, read);
  return {
    summary: shown?.summary ?? null,
    entries: shown?.entries ?? entries,
    reread,
    problem,
    current,
  };
}
