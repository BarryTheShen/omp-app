import type { AppClient } from "@omp-app/client";
import type { WorkThreadSummary } from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { sharedListOf } from "../../ui/src/panels/workbench/threads";
import { useThreads } from "./inView";
import type { Sight } from "./sight";
import { knownIds } from "./threadIds";

/**
 * Thread ids in a reply or a thread's entries: the ids the list knows (`known`), those of threads closed long ago too,
 * which the app's start list names by id alone; `open` opens one from its summary, and for one named by id alone reads
 * every thread first, then opens it. The list is new with each thing an agent writes: who draws the ids is drawn again
 * only for a new one.
 */
export function useThreadLinks(
  client: AppClient,
  onOpenThread: (thread: WorkThreadSummary) => void,
  sight?: Sight,
): { readonly known: ReadonlySet<string>; readonly open: (id: string) => void } {
  const [idsOf] = useState(knownIds);
  const known = useThreads(client, ({ list }) => idsOf(list), sight);
  // A thread named by id alone, opened once every thread has been read.
  const [waiting, setWaiting] = useState<string | null>(null);
  const coming = useThreads(
    client,
    ({ list }) => (waiting === null ? undefined : list?.threads.find((one) => one.id === waiting)),
    sight,
  );
  useEffect(() => {
    if (coming === undefined) return;
    setWaiting(null);
    onOpenThread(coming);
  }, [coming, onOpenThread]);
  const open = useCallback(
    (id: string) => {
      const { list } = sharedListOf(client).getSnapshot();
      const thread = list?.threads.find((one) => one.id === id);
      if (thread !== undefined) {
        onOpenThread(thread);
        return;
      }
      if (!(list?.left ?? []).some((group) => group.ids.some((one) => one === id))) return;
      setWaiting(id);
      sharedListOf(client).needAll();
    },
    [client, onOpenThread],
  );
  return { known, open };
}
