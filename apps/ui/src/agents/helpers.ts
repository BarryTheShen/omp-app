/**
 * A chat's helpers (omp's subagents) as rows under it in the chat list, and as a view of one names them: words and order,
 * for the web and the iPhone app, no DOM.
 */
import { HELPERS_RECENT_MS } from "@omp-app/contracts";
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { agentRuns, byStart } from "./agentOrder";
import type { KnownAgent } from "./endedAgent";

/** The rows an unfolded chat shows at most; the rest are in its Subagents panel. */
export const HELPER_ROWS = 8;

/** "3 subagents, 2 working". */
export const helpersSaid = (working: number, recent: number): string =>
  `${recent} ${recent === 1 ? "subagent" : "subagents"}${working === 0 ? "" : `, ${working} working`}`;

/** What a helper came to, or that it works. */
export const STATE_WORDS = {
  pending: "Working",
  running: "Working",
  completed: "Finished",
  failed: "Failed",
  aborted: "Stopped",
} as const satisfies Record<SubagentSnapshot["status"], string>;

/** In the message box of one that has ended: a finished one is not called the same as one that failed or was stopped. */
export const wakeWords = (status: SubagentSnapshot["status"]): string =>
  `It has ${status === "failed" || status === "aborted" ? "ended" : "finished"}. A message wakes it up.`;

/** What it does now, in omp's words for its step. */
export const doingNow = ({ progress }: SubagentSnapshot): string | undefined =>
  progress?.currentToolIntent ?? progress?.lastIntent ?? progress?.currentTool;

/**
 * Its name: what its chat said it is for, else its id. A helper's own helper has the names before it: its id is its
 * helper's and its own, with a dot between.
 */
export function helperName(
  id: string,
  known: readonly Pick<SubagentSnapshot, "id" | "description">[],
): string {
  const parts = id.split(".");
  return parts
    .map((part, index) => {
      const whole = parts.slice(0, index + 1).join(".");
      return known.find((agent) => agent.id === whole)?.description ?? part;
    })
    .join(" › ");
}

/** How long: "<1 min", "12 min", "1 h 5 min". */
export function howLong(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest === 0 ? "" : ` ${rest} min`}`;
}

/** How long it has worked, or did; null when nothing says when it started. */
export function workedFor(agent: KnownAgent, now: number): number | null {
  const reported = agent.progress?.durationMs;
  if (agentRuns(agent))
    return reported === undefined ? null : reported + Math.max(0, now - agent.lastUpdate);
  if (reported !== undefined) return reported;
  return agent.startedAt === undefined ? null : Math.max(0, agent.lastUpdate - agent.startedAt);
}

/**
 * The rows under a chat: those that work, the one started last at the end, then those that ended in the last day, the
 * latest first. `before` are the rows shown until now: one that works keeps its place among them, and one that is in
 * neither list for a moment (it has just ended, and its transcript is not read yet) stays, unless none works any more.
 */
export function helperRows(
  live: readonly KnownAgent[],
  ended: readonly KnownAgent[],
  before: readonly KnownAgent[],
  { working, now }: { readonly working: number; readonly now: number },
): KnownAgent[] {
  const runs = new Map(live.filter(agentRuns).map((agent) => [agent.id, agent]));
  const over = ended.filter(
    ({ id, lastUpdate }) => !runs.has(id) && lastUpdate > now - HELPERS_RECENT_MS,
  );
  const known = new Set(over.map(({ id }) => id));
  const kept = before
    .filter((agent) => agentRuns(agent) && !known.has(agent.id))
    .flatMap((agent) => runs.get(agent.id) ?? (working === 0 ? [] : agent));
  const there = new Set(kept.map(({ id }) => id));
  const begun = byStart([...runs.values()].filter(({ id }) => !there.has(id)));
  return [...kept, ...begun, ...over.sort((a, b) => b.lastUpdate - a.lastUpdate)].slice(
    0,
    HELPER_ROWS,
  );
}

/** The rows as they stand while the list holds still (`ListHold`): none comes, goes or moves; each says what is so now. */
export function inPlace(
  shown: readonly KnownAgent[],
  next: readonly KnownAgent[],
): readonly KnownAgent[] {
  const now = new Map(next.map((agent) => [agent.id, agent]));
  return shown.map((agent) => now.get(agent.id) ?? agent);
}
