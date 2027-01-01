import type { WorkThreadQuestionClock } from "@omp-app/contracts";
import { Clock } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useThreadsNamed } from "../../vendor/collab-web/components/transcript/threadNames";
import { clockWords } from "./questionClocks";
import { useMinute } from "./threads";

/** Under a question that goes ahead by itself: when and with what, how that is taken back, and the way to keep it. */
export function GoesAhead({
  clock,
  onWait,
}: {
  readonly clock: WorkThreadQuestionClock;
  readonly onWait: () => void;
}): ReactNode {
  const now = useMinute();
  const named = useThreadsNamed();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-t2">
      <span className="flex min-w-0 flex-1 basis-56 gap-1.5">
        <Clock aria-hidden="true" className="mt-px size-3.5 shrink-0 text-t3" />
        <span className="min-w-0 break-words">
          {named(clockWords(clock, now))}{" "}
          <span className="text-t3">To take it back: {named(clock.undo)}</span>
        </span>
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="shrink-0 max-sm:h-11"
        onClick={onWait}
      >
        Wait for me
      </Button>
    </div>
  );
}
