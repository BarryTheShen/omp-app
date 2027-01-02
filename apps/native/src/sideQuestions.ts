/** Which of a chat's side questions the Side questions tab shows in full, and when it counts as showing them. */
import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { BtwStore } from "../../ui/src/btw/btw";

export function useOpenQuestion(btw: BtwStore, inSight: boolean) {
  const snapshot = useSyncExternalStore(btw.subscribe, btw.getSnapshot);
  const { wanted, selected } = snapshot;
  const [open, setOpen] = useState<string | null>(wanted ? selected : null);
  // An answer that ends while the tab is out of sight is said in the chat instead (omp's words). The tab stays drawn
  // under the panel's other ones, and beside the chat on an iPad.
  useLayoutEffect(() => {
    if (!inSight) return;
    btw.setShown(true);
    return () => btw.setShown(false);
  }, [btw, inSight]);
  // A question just asked opens, also in a tab that stands open already.
  useLayoutEffect(() => {
    if (!inSight || !wanted) return;
    if (selected !== null) setOpen(selected);
    btw.revealed();
  }, [btw, inSight, wanted, selected]);
  return { records: snapshot.records, open, setOpen };
}
