import type { WorkThreadList } from "@omp-app/contracts";
import { useRef } from "react";
import { keepSameSet } from "../../same";

const NONE: ReadonlySet<string> = new Set();

/** The id of every thread the list names: a thread closed long ago is named by its id alone in a page's start list. */
export const threadIdsOf = (list: WorkThreadList | null): ReadonlySet<string> =>
  list === null
    ? NONE
    : new Set<string>([
        ...list.threads.map((one) => one.id),
        ...(list.left ?? []).flatMap((group) => group.ids),
      ]);

/**
 * Those ids, the same set for as long as they are the same: every text on the page looks for them, so a new set has all
 * of them made again, and the list is new with each thing an agent writes.
 */
export function useKnownThreads(list: WorkThreadList | null): ReadonlySet<string> {
  const read = useRef(list);
  const known = useRef<ReadonlySet<string> | null>(null);
  if (known.current === null) known.current = threadIdsOf(list);
  else if (read.current !== list) known.current = keepSameSet(known.current, threadIdsOf(list));
  read.current = list;
  return known.current;
}
