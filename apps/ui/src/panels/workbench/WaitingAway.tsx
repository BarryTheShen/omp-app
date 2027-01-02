import type { WorkThreadEntry } from "@omp-app/contracts";
import { ArrowDown, ArrowUp } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import { readFromHere } from "../../stillText";
import { questionsWait } from "./words";

type EntryId = WorkThreadEntry["id"];

/** Scrolls a thread's `timeline` to one of its entries, whose top then stands `under` the view's. */
export function showEntry(timeline: HTMLElement, entry: EntryId, under = 12): void {
  const top = timeline.querySelector(`[data-entry="${entry}"]`)?.getBoundingClientRect().top;
  if (top === undefined) return;
  timeline.scrollTop += top - timeline.getBoundingClientRect().top - under;
  readFromHere(timeline);
}

/** The nearest of `asks` (in reading order) and its side, while none of them is in the timeline's view. */
function useNearestAway(
  timeline: RefObject<HTMLElement | null>,
  asks: readonly EntryId[],
): { readonly entry: EntryId; readonly above: boolean } | null {
  const [away, setAway] = useState<{ entry: EntryId; above: boolean } | null>(null);
  const key = asks.join(" ");
  useEffect(() => {
    const root = timeline.current;
    const watched = key === "" ? [] : key.split(" ");
    if (root === null || watched.length === 0) return;
    const places = new Map<string, "above" | "in view" | "below">();
    const watch = new IntersectionObserver(
      (changes) => {
        for (const { target, isIntersecting, boundingClientRect, rootBounds } of changes)
          places.set(
            (target as HTMLElement).dataset.entry ?? "",
            isIntersecting
              ? "in view"
              : boundingClientRect.top < (rootBounds?.top ?? 0)
                ? "above"
                : "below",
          );
        const above = watched.findLast((id) => places.get(id) === "above");
        const nearest = above ?? watched.find((id) => places.get(id) === "below");
        const seen = [...places.values()].includes("in view");
        setAway(
          seen || nearest === undefined
            ? null
            : { entry: nearest as EntryId, above: above !== undefined },
        );
      },
      // A question with only its edge in view is not there to be read.
      { root, rootMargin: "-40px 0px" },
    );
    for (const id of watched) {
      const entry = root.querySelector(`[data-entry="${id}"]`);
      if (entry !== null) watch.observe(entry);
    }
    return () => {
      watch.disconnect();
      setAway(null);
    };
  }, [timeline, key]);
  return away;
}

/** Over a thread's reply box while what it asks is out of view: how many questions wait, and the way to the nearest. */
export function WaitingAway({
  timeline,
  asks,
  questions,
}: {
  readonly timeline: RefObject<HTMLElement | null>;
  readonly asks: readonly EntryId[];
  readonly questions: number;
}): ReactNode {
  const away = useNearestAway(timeline, asks);
  if (away === null) return null;
  const Arrow = away.above ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      className="flex items-center gap-1.5 self-center rounded-full border border-warn/40 bg-warn/10 px-3 py-1 text-xs font-medium text-warn-ink hover:bg-warn/15 max-sm:min-h-9"
      onClick={() => {
        if (timeline.current !== null) showEntry(timeline.current, away.entry);
      }}
    >
      <Arrow aria-hidden className="size-3.5" />
      {questionsWait(questions)}
    </button>
  );
}
