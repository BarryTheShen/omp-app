import type { AppClient } from "@omp-app/client";
import type { ReactNode } from "react";
import { useStats } from "./stats";
import { compact, costWords, countedOnly, percent, requestWords, whole } from "./words";

type Tone = "accent" | "warn" | "bad" | "plain";
const TONE_TEXT: Record<Tone, string> = {
  accent: "text-accent-ink",
  warn: "text-warn-ink",
  bad: "text-bad-ink",
  plain: "text-t1",
};

/** One figure of the overview: its name, its value in its colour, and a line under it. */
function Tile({
  name,
  value,
  note,
  tone = "plain",
}: {
  readonly name: string;
  readonly value: string;
  readonly note?: ReactNode;
  readonly tone?: Tone;
}): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-l2 bg-panel px-3 py-2.5">
      <span className="text-xs text-t3">{name}</span>
      <span className={`truncate text-xl font-medium tabular-nums ${TONE_TEXT[tone]}`}>
        {value}
      </span>
      {note !== undefined && <span className="truncate text-xs text-t3">{note}</span>}
    </div>
  );
}

/** What was spent and used in the last 24 hours and 7 days, and the requests that failed (#15). */
export function Spending({ client }: { readonly client: AppClient }): ReactNode {
  const today = useStats(client, "24h").summary;
  const week = useStats(client, "7d").summary;
  const failed = today?.totals.errorRate ?? 0;
  const only = countedOnly(client.harnesses);

  return (
    <div className="grid grid-cols-2 gap-3">
      {only !== null && <p className="order-last col-span-2 text-xs text-t3">{only}</p>}
      <Tile
        name="Spent in 24 hours"
        value={today === null ? "…" : costWords(today.totals.cost)}
        note={today === null ? "Loading the statistics" : requestWords(today.totals.requests)}
        tone="accent"
      />
      <Tile
        name="Spent in 7 days"
        value={week === null ? "…" : costWords(week.totals.cost)}
        note={week === null ? "" : requestWords(week.totals.requests)}
      />
      <Tile
        name="Tokens in 24 hours"
        value={
          today === null
            ? "…"
            : compact.format(
                today.totals.inputTokens + today.totals.cacheReadTokens + today.totals.outputTokens,
              )
        }
        note={today === null ? "" : `${percent.format(today.totals.cacheRate)} from the cache`}
      />
      <Tile
        name="Failed in 24 hours"
        value={today === null ? "…" : percent.format(failed)}
        note={
          today === null
            ? ""
            : `${whole.format(today.totals.failed)} of ${requestWords(today.totals.requests)}`
        }
        tone={failed >= 0.05 ? "bad" : failed > 0 ? "warn" : "plain"}
      />
    </div>
  );
}
