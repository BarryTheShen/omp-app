import { cn } from "cn";
import type { ReactNode } from "react";
import { keepUndo, pressUndo, useUndoLine } from "./undoOffer";

/**
 * Draws the undo line (`undoOffer.ts`) at the foot of the window, over what is there, so nothing moves when it comes or
 * goes. Its frame always stands: a screen reader reads out what appears in it.
 */
export function UndoLine({ className }: { readonly className?: string }): ReactNode {
  const offer = useUndoLine();
  return (
    <div
      role="status"
      data-tour="undo-line"
      className={cn(
        "pointer-events-none fixed inset-x-0 bottom-[calc(var(--safe-bottom)+5rem)] z-60 flex justify-center px-4",
        className,
      )}
    >
      {offer !== null && (
        // biome-ignore lint/a11y/noStaticElementInteractions: only keeps the line while the pointer or the focus is on it
        <div
          className="pointer-events-auto flex min-h-11 w-full max-w-[26rem] items-center gap-3 rounded-[12px] bg-t1 pr-1 pl-4 text-sm text-page shadow-lg animate-in fade-in-0 duration-150"
          onPointerEnter={() => keepUndo(true)}
          onPointerLeave={() => keepUndo(false)}
          onFocus={() => keepUndo(true)}
          onBlur={() => keepUndo(false)}
        >
          <span className="line-clamp-2 min-w-0 flex-1 py-2 break-words">{offer.text}</span>
          {offer.undo !== null && (
            <button
              type="button"
              className="h-11 shrink-0 cursor-pointer rounded-[10px] px-3 font-semibold text-[color-mix(in_oklch,var(--accent-ink)_55%,var(--page))] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[color:var(--accent-ink)]"
              onClick={pressUndo}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
