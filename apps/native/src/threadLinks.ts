import type { AppClient } from "@omp-app/client";
import { WorkThreadId, type WorkThreadSummary } from "@omp-app/contracts";
import { useCallback, useState } from "react";
import { sharedListOf } from "../../ui/src/panels/workbench/threads";
import { useThreads } from "./inView";
import { useLatest } from "./latest";
import type { Sight } from "./sight";
import { knownIds } from "./threadIds";

/** A thread to open: its page reads the rest, its title too when it is not known here. */
export type ThreadToOpen = Pick<WorkThreadSummary, "id" | "title"> & {
  /** The entry its page opens at (a quote's place), by its id; without one as `opensAt` says. */
  readonly at?: string | undefined;
};

/**
 * Thread ids in a reply or a thread's entries: the ids the list knows (`known`), those of threads closed long ago too,
 * which the app's start list names by id alone; `open` opens the page of any of them at once. One named by id alone
 * waited for every thread to be read first, seconds on a thin link with nothing to see. The list is new with each thing
 * an agent writes: who draws the ids is drawn again only for a new one.
 */
export function useThreadLinks(
  client: AppClient,
  onOpenThread: (thread: ThreadToOpen) => void,
  sight?: Sight,
): { readonly known: ReadonlySet<string>; readonly open: (id: string, at?: string) => void } {
  const [idsOf] = useState(knownIds);
  const known = useThreads(client, ({ list }) => idsOf(list), sight);
  const openThread = useLatest(onOpenThread);
  const open = useCallback(
    (written: string, at?: string) => {
      const id = WorkThreadId.safeParse(written).data;
      if (id === undefined) return;
      const threads = sharedListOf(client).getSnapshot().list?.threads;
      openThread({ id, title: threads?.find((one) => one.id === id)?.title ?? "", at });
    },
    [client, openThread],
  );
  return { known, open };
}
