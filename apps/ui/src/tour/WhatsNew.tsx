import { type ReactNode, type RefObject, useState } from "react";
import { Button } from "@/components/ui/button";
import { usePhone } from "../phone";
import { setSetupOpen } from "../setup/open";
import type { WorkspaceHandle } from "../workspace/Workspace";
import { useTours } from "./data";
import { startTours } from "./runner";
import { markOffered, offeredBefore, unoffered } from "./seen";
import type { Tour, Update } from "./tours";

/** How many new tours the card names before "and n more". */
const NAMED = 3;

/**
 * A card at the foot of the chat list for what came since the reader last looked: on a first visit the guided tours,
 * after an update the tours it brought, by name. "Take the tour" (or "tours") shows them one after another; "Later"
 * leaves them in the What's new list; either way the card does not come back for them. "All updates" opens the list.
 */
export function WhatsNew(props: {
  readonly workspace: RefObject<WorkspaceHandle | null>;
  /** Opens the What's new list. */
  readonly onAllUpdates: () => void;
}): ReactNode {
  // The card waits for the tours' own script, which loads after the page starts.
  const tours = useTours();
  if (tours === undefined) return null;
  return <WhatsNewCard {...props} tours={tours.TOURS} updates={tours.UPDATES} />;
}

function WhatsNewCard({
  workspace,
  onAllUpdates,
  tours,
  updates: allUpdates,
}: {
  readonly workspace: RefObject<WorkspaceHandle | null>;
  readonly onAllUpdates: () => void;
  readonly tours: readonly Tour[];
  readonly updates: readonly Update[];
}): ReactNode {
  const phone = usePhone();
  const [pending, setPending] = useState<readonly Tour[]>(() => unoffered(tours));
  const [firstVisit] = useState(() => !offeredBefore());
  if (pending.length === 0) return null;
  const updates = allUpdates.filter((update) =>
    update.tours.some((tour) => pending.includes(tour)),
  );
  // A first visit takes the basics, the first tour; the list keeps the rest.
  const shown = firstVisit ? pending.slice(0, 1) : pending;
  const heading = firstVisit
    ? "New: guided tours"
    : updates.length > 1
      ? `New in ${updates.length} updates`
      : "New in this update";
  const take = shown.length > 1 ? "Take the tours" : "Take the tour";

  const dismiss = (): void => {
    markOffered(pending.map((tour) => tour.id));
    setPending([]);
  };
  const start = (): void => {
    dismiss();
    if (workspace.current !== null) startTours(shown, workspace.current);
  };

  if (phone) {
    // On a phone one line under the list, its buttons full-size (#2770); the updates are in Settings → App → What's new.
    return (
      <section
        aria-label="What's new"
        className="mx-2 mb-2 flex items-center gap-1 rounded-xl border border-l2 bg-panel py-1 pr-1 pl-3"
      >
        <h2 className="min-w-0 flex-1 truncate font-medium text-t1">{heading}</h2>
        <Button variant="ghost" className="h-11" onClick={dismiss}>
          Later
        </Button>
        <Button className="h-11" onClick={start}>
          {take}
        </Button>
      </section>
    );
  }

  // On a short screen (a phone on its side) only the heading and the tour's buttons: the list keeps room for chats, every
  // update stays a tap away under What's new at the foot, and the setup in Settings.
  return (
    <section
      aria-label="What's new"
      className="mx-2 mb-2 rounded-xl border border-l2 bg-panel p-3 short:p-2"
    >
      <h2 className="font-medium text-t1">{heading}</h2>
      {firstVisit ? (
        <p className="mt-1 text-xs text-t2 short:hidden">
          Learn what's here by doing it, a step at a time, or set the app up for how you work first.
        </p>
      ) : (
        <ul className="mt-1 flex flex-col gap-0.5 text-xs text-t2 short:hidden">
          {pending.slice(0, NAMED).map((tour) => (
            <li key={tour.id} className="truncate">
              {tour.title}
            </li>
          ))}
          {pending.length > NAMED && <li className="text-t3">and {pending.length - NAMED} more</li>}
        </ul>
      )}
      <Button
        variant="link"
        size="sm"
        className="mt-1 h-auto px-0 text-xs text-t3 tablet:h-11 short:hidden"
        onClick={onAllUpdates}
      >
        All updates
      </Button>
      {firstVisit && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-2 w-full tablet:h-11 short:hidden"
          onClick={() => {
            dismiss();
            setSetupOpen(true);
          }}
        >
          Set up omp-app
        </Button>
      )}
      <div className="mt-2 flex items-center justify-end gap-2 short:mt-1">
        <Button variant="ghost" size="sm" className="tablet:h-11" onClick={dismiss}>
          Later
        </Button>
        <Button size="sm" className="tablet:h-11" onClick={start}>
          {take}
        </Button>
      </div>
    </section>
  );
}
