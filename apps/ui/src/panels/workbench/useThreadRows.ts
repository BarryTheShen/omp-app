import type { WorkThreadEntry, WorkThreadId, WorkThreadQuote } from "@omp-app/contracts";
import { useCallback, useMemo, useState } from "react";
import {
  ALL_FOLDED,
  foldOf,
  quotesByRow,
  referencesOf,
  rowWith,
  type Timeline,
  threadRows,
} from "./rows";

/** A thread as somebody reads it, as it was read (null: not yet). */
export interface ReadThread {
  readonly summary: { readonly id: WorkThreadId; readonly seenAt?: number | undefined };
  readonly entries: readonly WorkThreadEntry[];
  readonly quotes?: Readonly<Record<string, readonly WorkThreadQuote[]>> | undefined;
}

export interface ThreadRows {
  readonly timeline: Timeline;
  /** The references under each row. */
  readonly references: ReadonlyMap<string, readonly WorkThreadQuote[]>;
  /** Unfolds the line of earlier updates a row is in; false: it stands by itself already. */
  readonly unfold: (row: string) => boolean;
  /** Folds or unfolds a line of earlier updates. */
  readonly onFold: (line: string) => void;
  /** Folds it as if it was opened now. */
  readonly leave: () => void;
}

/**
 * The rows of the thread somebody has open, in the web and the iPhone app: what newer updates replaced of what was read as
 * it was opened is folded, and nothing folds while they look. Opened for an entry (`asked`), that one is in view.
 *
 * They are the same from the first drawing on: where the thread opens and what of it is drawn first is taken from that one.
 */
export function useThreadRows(read: ReadThread | null, asked: string | undefined): ThreadRows {
  const [opened, setOpened] = useState<number | null>(null);
  const readTo = opened ?? read?.summary.seenAt ?? 0;
  if (opened === null && read !== null) setOpened(readTo);
  const [unfolded, setUnfolded] = useState(ALL_FOLDED);
  const [shows, setShows] = useState<string | undefined>(undefined);
  const wanted = shows === asked ? undefined : asked;
  const entries = read?.entries;
  const quotes = read?.quotes;
  const thread = read?.summary.id;
  const rows = useMemo(() => {
    const timeline = threadRows(entries ?? [], readTo, unfolded, wanted);
    const rowOf = (entry: string): string => rowWith(timeline, entries ?? [], entry);
    const under = quotesByRow(entries ?? [], quotes, rowOf);
    const references = new Map(
      timeline.rows.map((row, at) => [
        row.id,
        referencesOf(under.get(row.id), thread, timeline.rows, at, rowOf),
      ]),
    );
    return { timeline, references };
  }, [entries, quotes, thread, readTo, unfolded, wanted]);
  const unfold = (row: string): boolean => {
    const line = foldOf(rows.timeline.rows, row);
    if (line === undefined) return false;
    setUnfolded((now) => new Set([...now, line]));
    return true;
  };
  if (read !== null && shows !== asked) {
    setShows(asked);
    if (asked !== undefined) unfold(rowWith(rows.timeline, read.entries, asked));
  }
  const onFold = useCallback((line: string) => {
    setUnfolded((now) => {
      const next = new Set(now);
      if (!next.delete(line)) next.add(line);
      return next;
    });
  }, []);
  const leave = useCallback(() => {
    setOpened(null);
    setUnfolded(ALL_FOLDED);
    setShows(undefined);
  }, []);
  return { ...rows, unfold, onFold, leave };
}
