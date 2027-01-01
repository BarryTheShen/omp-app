import type { AppClient } from "@omp-app/client";
import { type ThreadNames, WorkThreadId, type WorkThreadSummary } from "@omp-app/contracts";
import { useCallback, useState } from "react";
import { threadNamesOf } from "../../ui/src/panels/workbench/threadNames";
import { sharedListOf } from "../../ui/src/panels/workbench/threads";
import { useThreads } from "./inView";
import { useLatest } from "./latest";
import type { Sight } from "./sight";
import { threadNames } from "./threadIds";

/** A thread to open: its page reads the rest, its title too when it is not known here. */
export type ThreadToOpen = Pick<WorkThreadSummary, "id" | "title"> & {
  /** The entry its page opens at (a quote's place), by its id; without one as `opensAt` says. */
  readonly at?: string | undefined;
};

/**
 * Threads named by their ids in a reply or a thread's entries: each one the list knows with its name (`names`), those
 * closed long ago too, which the app's start list has by id; `open` opens the page of any of them at once. One known by
 * id alone waited for every thread to be read first, seconds on a thin link with nothing to see. The list is new with
 * each thing an agent writes: who draws the names is drawn again only for a new one.
 */
export function useThreadLinks(
  client: AppClient,
  onOpenThread: (thread: ThreadToOpen) => void,
  sight?: Sight,
): { readonly names: ThreadNames; readonly open: (id: string, at?: string) => void } {
  const [namesOf] = useState(threadNames);
  const names = useThreads(client, ({ list }) => namesOf(list), sight);
  const openThread = useLatest(onOpenThread);
  const open = useCallback(
    (written: string, at?: string) => {
      const id = WorkThreadId.safeParse(written).data;
      if (id === undefined) return;
      const { list } = sharedListOf(client).getSnapshot();
      openThread({ id, title: threadNamesOf(list).get(id) ?? "", at });
    },
    [client, openThread],
  );
  return { names, open };
}
