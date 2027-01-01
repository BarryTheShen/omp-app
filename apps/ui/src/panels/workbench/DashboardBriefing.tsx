import type { AppClient } from "@omp-app/client";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { atMoment } from "../../clock";
import { Markdown } from "../../vendor/collab-web/components/transcript/Markdown";
import { useBriefingFold } from "./briefingFold";
import { useWorkThreadList } from "./threads";

/**
 * The day's briefing on the dashboard, over every chat's threads (the server writes it each morning at 09:00): what
 * moved since the day before, what waits on you, what is in progress, each thread with its chat's name. One line once it
 * was read; nothing before the first one.
 */
export function DashboardBriefing({ client }: { readonly client: AppClient }): ReactNode {
  const briefing = useWorkThreadList(client).list?.briefing ?? null;
  const [open, press] = useBriefingFold(briefing?.at ?? null);
  if (briefing === null) return null;
  return (
    <section
      aria-label="Briefing"
      data-tour="dashboard-briefing"
      className="flex min-w-0 flex-col border-b border-l2"
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-11 items-center gap-2 px-4 text-left hover:bg-l1"
        onClick={press}
      >
        <h3 className="text-sm font-medium text-t1">Briefing</h3>
        <span className="min-w-0 flex-1 truncate text-xs text-t3">
          Written {atMoment(briefing.at)}
        </span>
        <ChevronRight
          aria-hidden
          className={`size-4 shrink-0 text-t3 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
        />
      </button>
      {open && (
        <div className="px-4 pb-4 text-sm">
          <Markdown text={briefing.text} />
        </div>
      )}
    </section>
  );
}
