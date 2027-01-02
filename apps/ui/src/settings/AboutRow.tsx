import { Check, ChevronDown, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import type { AboutState } from "./about";

/** One program of About and updates: its name, its version under it, and at the end whether it is the newest or Update. */
export function AboutRow({
  name,
  version,
  state,
  action,
  fold,
}: {
  readonly name: string;
  readonly version: string;
  readonly state: AboutState;
  /** Update, where there is something to install. */
  readonly action?: ReactNode;
  /** The row opens what can be set for it. */
  readonly fold?:
    | { readonly open: boolean; readonly inside: string; readonly onToggle: () => void }
    | undefined;
}): ReactNode {
  const words = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-t1">{name}</span>
        {/* Its line is kept while it is not known yet: what stands below stays where it is. */}
        <span className="block text-xs text-t3">{version === "" ? "\u00a0" : version}</span>
      </span>
      {state.text !== "" && (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-t2">
          {state.text}
          {state.newest && <Check aria-hidden="true" className="size-3.5 text-ok-ink" />}
        </span>
      )}
    </>
  );
  const shape = "flex min-h-12 w-full items-center gap-3 border-b border-l1 py-2 text-left";
  if (fold === undefined)
    return (
      <div className={shape}>
        {words}
        {action}
      </div>
    );
  const Chevron = fold.open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      aria-expanded={fold.open}
      aria-controls={fold.open ? fold.inside : undefined}
      className={`${shape} outline-none hover:bg-l1/50 focus-visible:ring-2 focus-visible:ring-ring`}
      onClick={fold.onToggle}
    >
      {words}
      <Chevron aria-hidden="true" className="size-4 shrink-0 text-t3" />
    </button>
  );
}
