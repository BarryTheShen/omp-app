import { ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

/**
 * A part of a page behind its title, closed until it is opened: what is seldom needed, out of the way of the rest.
 * `aside` is what it holds in a word or two (the theme in use, how many settings), beside the title.
 */
export function Fold({
  title,
  words,
  aside,
  tour,
  className = "",
  children,
}: {
  readonly title: string;
  readonly words?: string;
  readonly aside: string;
  readonly tour?: string;
  readonly className?: string;
  readonly children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const about = useId();
  return (
    <div data-tour={tour} className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={title}
        aria-describedby={about}
        className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-2 text-left outline-none hover:bg-l1 focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen(!open)}
      >
        <ChevronRight
          aria-hidden="true"
          className={`size-4 shrink-0 text-t3 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-t1">{title}</span>
          {words !== undefined && (
            <span className="mt-0.5 block text-xs text-pretty text-t3">{words}</span>
          )}
        </span>
        <span id={about} className="shrink-0 text-xs text-t2 tabular-nums">
          {aside}
        </span>
      </button>
      {open && children}
    </div>
  );
}
