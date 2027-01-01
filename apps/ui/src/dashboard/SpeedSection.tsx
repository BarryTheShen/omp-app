import type { AppClient } from "@omp-app/client";
import type { MomentBlame, MomentsSummary, MomentTold } from "@omp-app/contracts";
import { ChevronRight } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { begun, moment } from "../clock";
import { seriesColor } from "./palette";
import {
  amountWords,
  BLAMES,
  deviceWords,
  kindWords,
  labelEvery,
  labelledBars,
  type SpeedBar,
  speedBars,
  speedHeadline,
  stepTime,
  stepWords,
  useRecentMoments,
  useSpeed,
  whyWords,
} from "./speed";
import { useSeen } from "./useSeen";

/** A choice of a few, side by side. */
function Choice<T extends string>({
  label,
  value,
  options,
  onPick,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly id: T; readonly label: string }[];
  readonly onPick: (value: T) => void;
}): ReactNode {
  return (
    <ToggleGroup
      aria-label={label}
      size="sm"
      spacing={0.5}
      className="self-start rounded-lg border border-l2 p-0.5"
      value={[value]}
      onValueChange={(next: string[]) => {
        if (next[0] !== undefined) onPick(next[0] as T);
      }}
    >
      {options.map((each) => (
        <ToggleGroupItem
          key={each.id}
          value={each.id}
          className="h-6 px-2 text-xs text-t3 aria-pressed:bg-l2 aria-pressed:text-t1 max-sm:h-11 tablet:h-11"
        >
          {each.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** Whose a slow moment was, as a colour: one not known is no one's, so it is grey. */
const blameColor = (id: MomentBlame, index: number): string =>
  id === "unexplained" ? "var(--t4)" : seriesColor(index);

/** One in how many bars says its day (`labelEvery`) as wide as the graph is now; null before it is measured. */
function useLabelEvery(bars: number): [RefObject<HTMLDivElement | null>, number | null] {
  const graph = useRef<HTMLDivElement>(null);
  const [every, setEvery] = useState<number | null>(null);
  useEffect(() => {
    const element = graph.current;
    if (element === null) return;
    const watch = new ResizeObserver((entries) => {
      const width = entries.at(-1)?.contentRect.width ?? 0;
      // The days are written in rem, which the text size of the app's Look changes.
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      if (width > 0) setEvery(labelEvery((width * 16) / rem, bars));
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [bars]);
  return [graph, every];
}

/** The graph: a bar a day or a version, as high as its slow moments in a minute of use, coloured by whose they were. */
function Bars({
  bars,
  chosen,
  onChoose,
}: {
  readonly bars: readonly SpeedBar[];
  readonly chosen: string | null;
  readonly onChoose: (key: string) => void;
}): ReactNode {
  const highest = Math.max(...bars.map((bar) => bar.rate ?? 0), 0.1);
  const [graph, every] = useLabelEvery(bars.length);
  const labelled = labelledBars(bars, chosen, every);
  return (
    <div ref={graph} className="flex h-36 items-end gap-1">
      {bars.map((bar) => (
        <button
          key={bar.key}
          type="button"
          aria-label={bar.words}
          aria-pressed={bar.key === chosen}
          title={bar.words}
          onClick={() => onChoose(bar.key)}
          className="group flex h-full min-w-0 flex-1 flex-col justify-end gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span
            aria-hidden
            className={`text-center text-[0.625rem] tabular-nums ${bar.against === "worse" ? "font-medium text-bad-ink" : "text-t3"}`}
          >
            {bar.rateWords}
          </span>
          <span
            aria-hidden
            className={`mx-auto flex w-full max-w-9 flex-col-reverse overflow-hidden rounded-t-sm ${bar.key === chosen ? "" : "opacity-75 group-hover:opacity-100"}`}
            style={{ height: `${((bar.rate ?? 0) / highest) * 70}%`, minHeight: bar.used ? 2 : 0 }}
          >
            {BLAMES.map(({ id }, index) => (
              <span
                key={id}
                style={{ flexGrow: bar.blames[id], background: blameColor(id, index) }}
                className="basis-0"
              />
            ))}
          </span>
          <span
            aria-hidden
            className={`flex h-4 justify-center border-t border-l2 pt-0.5 text-[0.625rem] whitespace-nowrap tabular-nums ${bar.key === chosen ? "text-t1" : "text-t3"}`}
          >
            {labelled.has(bar.key) ? bar.label : null}
          </span>
        </button>
      ))}
    </div>
  );
}

/** One slow moment: when, how long and why; opened, what the app did around it. */
function Told({ told }: { readonly told: MomentTold }): ReactNode {
  return (
    <details className="group/told">
      <summary className="flex cursor-pointer list-none items-start gap-1.5 py-1 text-xs [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="mt-0.5 size-3 shrink-0 text-t3 group-open/told:rotate-90"
        />
        <span className="w-28 shrink-0 text-t3 tabular-nums">{begun(moment(told.at))}</span>
        <span className="w-12 shrink-0 text-t1 tabular-nums">
          {amountWords(told.amount, told.unit)}
        </span>
        <span className="min-w-0 flex-1 text-t2">{whyWords(told.why)}</span>
      </summary>
      <ol aria-label="What happened" className="flex flex-col gap-0.5 pb-2 pl-4.5 text-xs">
        {told.steps.map((step, index) => (
          // A recording's steps have no name of their own, and never change.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          <li key={index} className="flex gap-2">
            <span className="w-14 shrink-0 text-right text-t3 tabular-nums">
              {stepTime(step.at)}
            </span>
            <span className="min-w-0 text-t2">{stepWords(step)}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function Recent({
  client,
  device,
  name,
}: {
  readonly client: AppClient;
  readonly device: string;
  readonly name: string;
}): ReactNode {
  const { moments, problem } = useRecentMoments(client, device, name);
  if (moments === null) return <p className="py-1 text-xs text-t3">{problem ?? "Reading…"}</p>;
  return moments.map((told, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: two moments may begin in the same instant
    <Told key={`${told.at}-${index}`} told={told} />
  ));
}

/** What the slow moments were, the most frequent first; one opens to its newest, with what happened around each. */
function Kinds({
  client,
  summary,
  device,
}: {
  readonly client: AppClient;
  readonly summary: MomentsSummary;
  readonly device: string;
}): ReactNode {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul aria-label="What it was" className="flex flex-col">
      {summary.kinds.map((kind) => (
        <li key={kind.name} className="border-t border-l2">
          <button
            type="button"
            aria-expanded={open === kind.name}
            onClick={() => setOpen((was) => (was === kind.name ? null : kind.name))}
            className="flex w-full items-center gap-2 py-1.5 text-left text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11"
          >
            <ChevronRight
              aria-hidden
              className={`size-3.5 shrink-0 text-t3 ${open === kind.name ? "rotate-90" : ""}`}
            />
            <span className="min-w-0 flex-1 truncate text-t1">{kindWords(kind.name)}</span>
            <span className="shrink-0 text-t3 tabular-nums">
              {kind.count}×{kind.worst > 0 && `, worst ${amountWords(kind.worst, kind.unit)}`}
            </span>
            <span aria-hidden className="flex h-1.5 w-12 shrink-0 overflow-hidden rounded-full">
              {BLAMES.map(({ id }, index) => (
                <span
                  key={id}
                  className="basis-0"
                  style={{ flexGrow: kind.blames[id], background: blameColor(id, index) }}
                />
              ))}
            </span>
          </button>
          {open === kind.name && (
            <div className="pb-1 pl-5.5">
              <Recent client={client} device={device} name={kind.name} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Speed (`A0.moments`): how many slow moments the person could notice in a minute of use, by day or by version, whose
 * they were, and what they were, down to what the app did around one.
 */
export function SpeedSection({ client }: { readonly client: AppClient }): ReactNode {
  const [device, setDevice] = useState<string | undefined>(undefined);
  const [by, setBy] = useState<"day" | "version">("day");
  const [picked, setPicked] = useState<string | null>(null);
  const [place, seen] = useSeen<HTMLDivElement>();
  const { summary, problem } = useSpeed(client, device, seen);
  const shown = summary?.device ?? null;
  const bars = summary === null ? [] : speedBars(summary, by, Date.now());
  const chosen =
    bars.find((bar) => bar.key === picked && bar.used) ?? bars.findLast((bar) => bar.used);
  const headline = summary === null ? null : speedHeadline(summary, Date.now());
  return (
    <div ref={place} className="flex flex-col gap-3">
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      {summary === null && problem === null && <p className="text-sm text-t3">Reading…</p>}
      {summary !== null && shown === null && (
        <p className="text-sm text-t3">Nothing yet: your apps count from their next use.</p>
      )}
      {summary !== null && shown !== null && headline !== null && (
        <>
          <div className="flex flex-wrap gap-2">
            {summary.devices.length > 1 && (
              <Choice
                label="Which app"
                value={shown}
                options={summary.devices.map((each) => ({
                  id: each.device,
                  label: deviceWords(each.device),
                }))}
                onPick={(next) => {
                  setDevice(next);
                  setPicked(null);
                }}
              />
            )}
            <Choice
              label="A bar for each"
              value={by}
              options={[
                { id: "day", label: "By day" },
                { id: "version", label: "By version" },
              ]}
              onPick={(next) => {
                setBy(next);
                setPicked(null);
              }}
            />
          </div>
          <p className="text-[0.8125rem] text-t2">
            <span className="text-xl font-medium text-t1 tabular-nums">{headline.rate}</span>{" "}
            {headline.words}
          </p>
          <Bars bars={bars} chosen={chosen?.key ?? null} onChoose={setPicked} />
          {chosen !== undefined && (
            <p className="text-xs text-t2" aria-live="polite">
              {chosen.words}
            </p>
          )}
          <ul
            aria-label="Whose they were"
            className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-t3"
          >
            {BLAMES.map((blame, index) => (
              <li key={blame.id} title={blame.words} className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-2 rounded-sm"
                  style={{ background: blameColor(blame.id, index) }}
                />
                {blame.label}
              </li>
            ))}
          </ul>
          <Kinds key={shown} client={client} summary={summary} device={shown} />
        </>
      )}
    </div>
  );
}
