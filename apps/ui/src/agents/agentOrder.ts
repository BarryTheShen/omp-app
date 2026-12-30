import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import type { KnownAgent } from "./endedAgent";

export const agentRuns = ({ status }: Pick<SubagentSnapshot, "status">): boolean =>
  status === "running" || status === "pending";

/** When it started: as its transcript says, else as near as omp's last report on it does. */
export const startOf = (agent: KnownAgent): number =>
  agent.startedAt ?? agent.lastUpdate - (agent.progress?.durationMs ?? 0);

/** Starts no further apart than this are one moment: made out from omp's last report, each is up to a few hundred ms off. */
const TOGETHER_MS = 1_000;

/**
 * Agents just read, in the order they started. Those that started together stand as their call lists them, or by name:
 * by their starts alone they would stand differently each time they are read.
 */
export function byStart(agents: readonly KnownAgent[]): KnownAgent[] {
  const started = [...agents].sort((a, b) => startOf(a) - startOf(b));
  const moments: KnownAgent[][] = [];
  for (const agent of started) {
    const moment = moments.at(-1);
    const last = moment?.at(-1);
    if (moment !== undefined && last !== undefined && startOf(agent) - startOf(last) <= TOGETHER_MS)
      moment.push(agent);
    else moments.push([agent]);
  }
  return moments.flatMap((moment) =>
    moment.sort(
      (a, b) => a.index - b.index || a.id.localeCompare(b.id, undefined, { numeric: true }),
    ),
  );
}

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
