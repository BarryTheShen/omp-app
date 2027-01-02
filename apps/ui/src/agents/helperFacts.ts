/**
 * What a view of one helper (omp's subagent) says beside its log, for the web and the iPhone app, no DOM: its brief, its
 * numbers and the name of its model.
 */

import type { AppClient } from "@omp-app/client";
import { asSentence } from "@omp-app/contracts";
import { type SessionEntry, THINKING_LEVELS } from "@omp-app/contracts/chat";
import { useEffect, useMemo, useState } from "react";
import type { ChatModel } from "../chat/store";
import { userText } from "../chat/userText";
import { shortLength } from "../lengths";
import { fmtCost, fmtTokens } from "../vendor/collab-web/lib/format";
import { readBrief } from "./agentLog";
import { agentRuns } from "./agentOrder";
import type { KnownAgent } from "./endedAgent";
import { workedFor } from "./helpers";
import { markRunTime, type RunTimeMark, runTimeAt } from "./runTime";

export interface HelperBrief {
  readonly open: boolean;
  readonly toggle: () => void;
  /** Its first line shows while it is shut, the whole of it once opened: read then, unless its log has it. */
  readonly words: string;
}

/** What a helper was told. For one file: another's starts anew (`key`). */
export function useBrief(
  client: AppClient,
  file: string,
  /** Its log from its beginning, where that much of it is read; null else. */
  start: readonly SessionEntry[] | null,
  /** What omp's report has of it: a part. */
  line: string | undefined,
): HelperBrief {
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const inLog = useMemo(() => (start === null ? null : briefIn(start)), [start]);
  const whole = inLog ?? read;
  useEffect(() => {
    if (!open || whole !== null) return;
    let active = true;
    setProblem(null);
    readBrief(client, file).then(
      (entries) => {
        if (active) setRead(briefIn(entries) ?? "No instructions found.");
      },
      (failure: unknown) => {
        const why = failure instanceof Error ? failure.message : String(failure);
        if (active) setProblem(`Could not load the instructions. ${asSentence(why)}`);
      },
    );
    return () => {
      active = false;
    };
  }, [open, whole, client, file]);
  const shown = (whole ?? line ?? "").trim();
  const words = !open ? shown : (problem ?? (whole === null && shown === "" ? "Loading…" : shown));
  return { open, toggle: () => setOpen(!open), words };
}

/** The first message of a log: what the helper was told. */
const briefEntry = (entries: readonly SessionEntry[]): SessionEntry | undefined =>
  entries.find((entry) => (userText(entry) ?? "") !== "");

function briefIn(entries: readonly SessionEntry[]): string | null {
  const entry = briefEntry(entries);
  return entry === undefined ? null : userText(entry);
}

/**
 * A log read from its beginning without what the helper was told, which stands over it (`useBrief`), in reach at any
 * place of a long log. A message with more than words (a picture) stays.
 */
export function withoutBrief(entries: readonly SessionEntry[]): readonly SessionEntry[] {
  const brief = briefEntry(entries);
  if (brief?.type !== "message") return entries;
  const { content } = brief.message as { readonly content?: unknown };
  if (Array.isArray(content) && content.some(({ type }) => type !== "text")) return entries;
  return entries.filter((entry) => entry !== brief);
}

/** How long it has worked, or did, and what omp counted of it, in words: "12 min", "31 tools", "48k tokens", "$0.21". */
export function useHelperNumbers(agent: KnownAgent | undefined): readonly string[] {
  const running = agent !== undefined && agentRuns(agent);
  const p = agent?.progress;
  const counted = useRunTime(p?.durationMs, running);
  const ran = counted ?? (agent === undefined ? null : workedFor(agent, Date.now()));
  return [
    ...(ran === null ? [] : [shortLength(ran)]),
    ...(p === undefined
      ? []
      : [
          `${p.toolCount} ${p.toolCount === 1 ? "tool" : "tools"}`,
          `${fmtTokens(p.tokens)} tokens`,
          fmtCost(p.cost),
        ]),
  ];
}

/**
 * The run time to show: omp's last reported figure, counted on each second while the agent runs (`runTime.ts`). A
 * report that arrives is taken in as the component draws (React's way to adjust state when a prop changes).
 */
function useRunTime(reported: number | undefined, running: boolean): number | undefined {
  const [mark, setMark] = useState<RunTimeMark | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (reported === undefined) return undefined;
  if (mark === null || mark.reported !== reported) {
    const arrived = Date.now();
    const next = markRunTime(mark, reported, arrived, running);
    setMark(next);
    return runTimeAt(next, arrived, running);
  }
  return runTimeAt(mark, now, running);
}

/**
 * The model it runs (`provider/id:level`): omp's word, or once omp no longer has its numbers, the last its log names. Its
 * replies come without theirs (`lightEntry`), and null where the part that says it is not read.
 */
export function modelOf(
  agent: KnownAgent | undefined,
  entries: readonly SessionEntry[],
): string | null {
  const resolved = agent?.progress?.resolvedModel;
  if (resolved !== undefined) return resolved;
  const last = entries.findLast((entry) => entry.type === "model_change");
  if (last?.type !== "model_change") return null;
  // A pi chat's log has the level in an entry of its own.
  const level = entries.findLast((entry) => entry.type === "thinking_level_change");
  if (level?.type !== "thinking_level_change" || THINKING_SUFFIX.test(last.model))
    return last.model;
  const { thinkingLevel } = level;
  return thinkingLevel == null || thinkingLevel === "off"
    ? last.model
    : `${last.model}:${thinkingLevel}`;
}

/** The thinking level at the end of a subagent's `provider/id:level`. */
const THINKING_SUFFIX = new RegExp(`:(${THINKING_LEVELS.join("|")})$`);

/**
 * The model a subagent runs, by its readable name and thinking level ("GPT-6 Luna · high"). omp's `provider/id:level` cut
 * short could be misread ("gpt-6-l…" for "gpt-6.1").
 */
export function useModelName(
  /** Its chat, which knows omp's models. */
  chat: { models(): Promise<readonly ChatModel[]> },
  resolved: string,
): string {
  const level = THINKING_SUFFIX.exec(resolved)?.[1] ?? null;
  const path = level === null ? resolved : resolved.slice(0, -(level.length + 1));
  const slash = path.indexOf("/");
  const provider = slash > 0 ? path.slice(0, slash) : null;
  const id = slash > 0 ? path.slice(slash + 1) : path;
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    chat
      .models()
      .then((models) => {
        const found = models.find(
          (model) => model.id === id && (provider === null || model.provider === provider),
        );
        if (alive) setName(found?.name ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [chat, id, provider]);
  return `${name ?? id}${level === null ? "" : `\u00a0· ${level}`}`;
}
