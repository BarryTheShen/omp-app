import { WORK_THREAD_TITLE_MAX } from "@omp-app/contracts";
import { cn } from "cn";
import { useRef, useState } from "react";
import { isImeEnter } from "../../keys/ime";

/**
 * A thread's title that renames it: a click turns it into a field holding the name; Enter or leaving the field keeps
 * the new name (`onRename`, unless it is empty or unchanged), Escape the old one, without leaving the thread.
 */
export function ThreadTitle({
  title,
  disabled,
  className,
  onRename,
}: {
  title: string;
  disabled: boolean;
  /** The title's own look (its clamp on a phone). */
  className?: string;
  onRename: (title: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // Escape blurs the field too: the blur then keeps the old name.
  const dropped = useRef(false);
  if (draft === null)
    return (
      <button
        type="button"
        disabled={disabled}
        title="Rename"
        aria-label={`${title}. Rename`}
        onClick={() => {
          dropped.current = false;
          setDraft(title);
        }}
        className={cn(
          "w-full cursor-text rounded-sm text-left hover:bg-l2/60 disabled:cursor-default disabled:hover:bg-transparent",
          className,
        )}
      >
        {title}
      </button>
    );
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: the field appears because its title was clicked to rename it
      autoFocus
      aria-label="Thread name"
      value={draft}
      maxLength={WORK_THREAD_TITLE_MAX}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.target.select()}
      onKeyDown={(event) => {
        if (isImeEnter(event)) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          // Kept from the thread's own Escape (back to the list).
          event.preventDefault();
          event.stopPropagation();
          dropped.current = true;
          event.currentTarget.blur();
        }
      }}
      onBlur={() => {
        const next = draft.trim();
        setDraft(null);
        if (!dropped.current && next !== "" && next !== title) onRename(next);
      }}
      className="w-full min-w-0 rounded-sm border border-l3 bg-l1 px-1 text-t1 outline-none focus:border-accent"
    />
  );
}
