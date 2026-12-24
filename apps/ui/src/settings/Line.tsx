import type { ReactNode } from "react";

/**
 * One of the app's own settings: its name, what it does, and its control beside them. In a narrow page (a phone, a side
 * panel) the words run under the name and the control, over the whole width, as in omp's rows: beside the control they
 * stood in a column of two or three words a line.
 */
export function Line({
  title,
  words,
  tour,
  ruled = false,
  children,
}: {
  readonly title: string;
  readonly words: ReactNode;
  readonly tour?: string;
  /** With a line under it, the last of its section. */
  readonly ruled?: boolean;
  /** The control. */
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div
      data-tour={tour}
      className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-3 ${ruled ? "border-b border-l1" : ""}`}
    >
      <p className="text-sm text-t1 @lg:self-end">{title}</p>
      <div className="col-start-2 row-start-1 flex items-center gap-2 @lg:row-span-2">
        {children}
      </div>
      <div className="col-span-2 mt-0.5 text-xs text-pretty text-t3 @lg:col-span-1 @lg:self-start">
        {words}
      </div>
    </div>
  );
}
