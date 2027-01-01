import type { ThreadNames, WorkThreadList } from "@omp-app/contracts";
import { useRef } from "react";
import { keepSameMap } from "../../same";

const NONE: ThreadNames = new Map();

/** Every thread the list names, by id, with its name: one closed long ago is there by its id alone on an older server. */
export const threadNamesOf = (list: WorkThreadList | null): ThreadNames =>
  list === null
    ? NONE
    : new Map<string, string | null>([
        ...(list.left ?? []).flatMap(({ ids }) =>
          ids.map((id) => [id, list.names?.[id] ?? null] as const),
        ),
        ...list.threads.map(({ id, title }) => [id, title] as const),
      ]);

/**
 * Those names, the same map for as long as they are the same: every text on the page looks for the ids, so a new map has
 * all of them made again, and the list is new with each thing an agent writes.
 */
export function useThreadNames(list: WorkThreadList | null): ThreadNames {
  const read = useRef(list);
  const known = useRef<ThreadNames | null>(null);
  if (known.current === null) known.current = threadNamesOf(list);
  else if (read.current !== list) known.current = keepSameMap(known.current, threadNamesOf(list));
  read.current = list;
  return known.current;
}
