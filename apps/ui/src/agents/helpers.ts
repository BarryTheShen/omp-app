/**
 * A chat's helpers (omp's subagents) as rows under it in the chat list, and as a view of one names them: words and order,
 * for the web and the iPhone app, no DOM.
 */
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { agentRuns, byStart } from "./agentOrder";
import type { KnownAgent } from "./endedAgent";

/** "1 subagent running". The button above the message box says how many the chat has had (`agentsSaid`). */
export const helpersSaid = (working: number): string =>
  `${working === 0 ? "No" : working} ${working < 2 ? "subagent" : "subagents"} running`;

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
 * The rows under a chat in the chat list: those that work and no other, the one started last at the end. One that is
 * among the rows shown until now (`before`) keeps its place.
 */
export function helperRows(
  live: readonly KnownAgent[],
  before: readonly KnownAgent[],
): readonly KnownAgent[] {
  const runs = new Map(live.filter(agentRuns).map((agent) => [agent.id, agent]));
  const kept = before.flatMap(({ id }) => runs.get(id) ?? []);
  const there = new Set(kept.map(({ id }) => id));
  return [...kept, ...byStart([...runs.values()].filter(({ id }) => !there.has(id)))];
}

/** What a row in the chat list says of one: what it does, or that it has ended, for as long as the list holds still. */
export const doingInRow = (agent: SubagentSnapshot): string =>
  agentRuns(agent) ? (doingNow(agent) ?? STATE_WORDS.running) : "Ended";

/** The rows as they stand while the list holds still (`ListHold`): none comes, goes or moves; each says what is so now. */
export function inPlace(
  shown: readonly KnownAgent[],
  live: readonly KnownAgent[],
): readonly KnownAgent[] {
  const now = new Map(live.map((agent) => [agent.id, agent]));
  // Only those that work are told of: what one that is no longer named came to is not known here.
  return shown.map((agent) => now.get(agent.id) ?? { ...agent, status: "completed" });
}
