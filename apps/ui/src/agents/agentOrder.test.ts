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

test("agents that started together stand as their call lists them, whichever report came last", () => {
  const listed = (id: string, index: number, lastUpdate: number, durationMs: number) => ({
    ...agent(id, "running", lastUpdate, durationMs),
    index,
  });
  // One call's three, started at 10,000: the reports make 10,140, 9,980 and 10,060 of it.
  const one = [
    listed("Zoo", 0, 20_140, 10_000),
    listed("Ant", 1, 19_980, 10_000),
    listed("Bee", 2, 20_060, 10_000),
  ];
  expect(ids(byStart([one[2], one[0], one[1]] as SubagentSnapshot[]))).toBe("Zoo Ant Bee");
  // Calls side by side have one agent each, all of them their first: by name.
  const calls = [
    agent("Probe10", "running", 19_900, 10_000),
    agent("Probe2", "running", 20_200, 10_000),
  ];
  expect(ids(byStart(calls))).toBe("Probe2 Probe10");
  // One that started later stands after them, whatever its place in its own call.
  expect(ids(byStart([listed("Late", 0, 20_000, 6_000), ...one]))).toBe("Zoo Ant Bee Late");
});
