import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { expect, test } from "vitest";
import { agentsInOrder, byStart } from "./agentOrder";

const agent = (
  id: string,
  status: SubagentSnapshot["status"],
  lastUpdate: number,
  durationMs?: number,
) =>
  ({
    id,
    index: 0,
    agent: "task",
    agentSource: "bundled",
    status,
    lastUpdate,
    ...(durationMs === undefined ? {} : { progress: { durationMs } }),
  }) as SubagentSnapshot;
const ids = (agents: readonly SubagentSnapshot[]) => agents.map(({ id }) => id).join(" ");

test("the agents that run stand on top, the ended ones under them, in both the latest first", () => {
  const known = [
    agent("Old", "completed", 100),
    agent("LongRunning", "running", 9_000),
    agent("Failed", "failed", 5_000),
    agent("Stopped", "aborted", 700),
    agent("JustAsked", "pending", 8_000),
  ];
  expect(ids(agentsInOrder(known))).toBe("JustAsked LongRunning Failed Stopped Old");
  // A report on one that runs moves nothing.
  known[4] = agent("JustAsked", "running", 9_500);
  known[1] = agent("LongRunning", "running", 9_900);
  expect(ids(agentsInOrder(known))).toBe("JustAsked LongRunning Failed Stopped Old");
});

test("agents just read stand in the order they started, not in omp's order by name", () => {
  const roster = [
    agent("Audit", "running", 10_000, 1_000),
    agent("Build", "running", 10_100, 8_000),
    agent("Check", "completed", 4_000, 500),
  ];
  expect(ids(byStart(roster))).toBe("Build Check Audit");
  expect(ids(agentsInOrder(byStart(roster)))).toBe("Audit Build Check");
});
