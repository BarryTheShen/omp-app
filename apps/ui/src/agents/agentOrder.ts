import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import type { KnownAgent } from "./endedAgent";

export const agentRuns = ({ status }: Pick<SubagentSnapshot, "status">): boolean =>
  status === "running" || status === "pending";

/** When it started: as its transcript says, else as near as omp's last report on it does. */
const startOf = (agent: KnownAgent): number =>
  agent.startedAt ?? agent.lastUpdate - (agent.progress?.durationMs ?? 0);

/** Agents just read, in the order they started: omp's roster gives them by name. */
export const byStart = (agents: readonly KnownAgent[]): KnownAgent[] =>
  [...agents].sort((a, b) => startOf(a) - startOf(b));

/**
 * A chat's agents as its lists show them: those that run on top, the ended ones under them, in both the latest first.
 * `known` holds them in the order they started: an agent that runs is reported on all the time, and by its last report
 * the list would never stand still.
 */
export function agentsInOrder(known: readonly KnownAgent[]): KnownAgent[] {
  const latest = [...known].reverse();
  const ended = latest.filter((agent) => !agentRuns(agent));
  return [...latest.filter(agentRuns), ...ended.sort((a, b) => b.lastUpdate - a.lastUpdate)];
}
