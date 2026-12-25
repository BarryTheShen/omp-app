import type { ReactNode } from "react";

/** A part of a page's card, under its name; `hint` says what it is for, `action` stands at the name's end. */
export function Section({
  title,
  hint,
  action,
  children,
}: {
  readonly title: string;
  readonly hint?: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3 border-b border-l2 px-4 py-4 last:border-b-0"
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="text-sm font-medium text-t1">{title}</h3>
          {hint !== undefined && <p className="text-xs text-t3">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
