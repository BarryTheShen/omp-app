import { Agent } from "@omp-app/contracts";
import { TOOL_GROUPS } from "./words";

/** An agent for the tests: it reads, writes and runs commands in its own folder. */
export const scout: Agent = Agent.parse({
  id: "scout",
  name: "Scout",
  about: "",
  brief: "Look around",
  model: null,
  on: true,
  wakes: [],
  can: {
    tools: TOOL_GROUPS.slice(0, 3).flatMap(({ tools }) => tools),
    reads: [],
    writes: [],
    hosts: [],
  },
  jobsADay: 8,
  dollarsAWeek: 200,
  createdAt: 0,
  updatedAt: 0,
});
