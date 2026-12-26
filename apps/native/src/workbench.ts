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
  type WorkThreadEntry,
  type WorkThreadQuotes,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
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
import { Held } from "./held";
import { SightContext, usePart } from "./inView";
import { WhenLooked } from "./whenLooked";

/** What a thread's page shows of it. */
interface Shown {
  readonly summary: WorkThreadSummary | null;
  readonly entries: readonly WorkThreadEntry[];
  /** The person's words that stand under its entries, by the entries' ids. */
  readonly quotes: WorkThreadQuotes | undefined;
  /** Why the thread could not be read, until a read works. */
  readonly problem: string | null;
  /** It is as the server has it: read since it was opened here, or kept current before that. */
  readonly current: boolean;
}
const NONE: readonly WorkThreadEntry[] = [];
const whole = (shown: Shown): Shown => shown;
const shownOf = (kept: ReturnType<typeof keptThreadRead>): Shown => ({
  summary: kept?.summary ?? null,
  entries: kept?.entries ?? NONE,
  quotes: kept?.quotes,
  problem: null,
  current: false,
});

export function useThread(
  client: AppClient,
  opened: WorkThreadSummary["id"],
): Shown & { readonly reread: () => Promise<void> } {
  // Opened while on its way to the server, it goes on under the id it got there.
  const id = useRealThreadId(client, opened);
  const [held] = useState(() => new Held<Shown>(shownOf(keptThreadRead(client, id))));
  // Under another screen it goes on hearing of its thread, and is drawn as it comes back.
  const { summary, entries, quotes, problem, current } = usePart(held, whole);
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
  // One covered by another stays and goes on following its thread.
  const sight = useContext(SightContext);
  useEffect(() => {
    const look = (): void => seen.looks(sight.now() && AppState.currentState !== "background");
    look();
    const watch = AppState.addEventListener("change", look);
    const stopSight = sight.subscribe(look);
    return () => {
      watch.remove();
      stopSight();
    };
  }, [seen, sight]);
  const reread = useCallback(async () => {
    // On its way itself: the server knows nothing of it yet.
    if (isStandIn(id)) return;
    const read = await readThread(client, id).catch((error: unknown) => {
      held.change({ problem: error instanceof Error ? error.message : String(error) });
      throw error;
    });
    keepThreadRead(client, id, read);
    const { summary, entries, quotes } = read;
    held.change({ problem: null, summary, entries, quotes, current: true });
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
  }, [client, id, seen, held]);
  useEffect(() => {
    const kept = keptThreadRead(client, id);
    held.change({
      summary: kept?.summary ?? null,
      entries: kept?.entries ?? NONE,
      quotes: kept?.quotes,
    });
    let shown = kept;
    keepOpenedThread(client, id);
    // Read ahead with its chat and kept current since (`preloadOpenThreads`): it shows as it is, with no read.
    if (kept !== null && freshThreadRead(client, id)) {
      timing.current = null;
      held.change({ current: true });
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
          held.change({ summary: change.summary });
          void reread().catch(() => undefined);
          return;
        }
        shown = next;
        keepThreadRead(client, id, next);
        keepOpenedThread(client, id);
        held.change({ summary: next.summary, entries: next.entries, quotes: next.quotes });
        if (next.entries.length > (kept?.entries.length ?? 0)) seen.note();
      }),
    ];
    return () => {
      timing.current = null;
      for (const stop of stops) stop();
    };
  }, [client, id, reread, seen, held]);
  const read = useMemo(
    () => (summary?.id === id ? { summary, entries } : keptThreadRead(client, id)),
    [client, id, summary, entries],
  );
  const shown = useWithOnTheWay(client, id, read);
  return {
    summary: shown?.summary ?? null,
    entries: shown?.entries ?? entries,
    // What is on its way to the server names no place of theirs: the thread's own.
    quotes,
    reread,
    problem,
    current,
  };
}
