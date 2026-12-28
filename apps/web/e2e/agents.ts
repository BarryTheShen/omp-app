import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RealApp } from "./real-omp";

/**
 * Puts an agent that works job by job, each job in a chat of its own, on the run's server: one that is there from before,
 * as the app makes a chat a persistent agent now and none of these.
 */
export async function withAgent(realApp: RealApp, name: string, brief: string): Promise<void> {
  const id = name.toLowerCase().replaceAll(" ", "-");
  const folder = join(realApp.appDataDir, "agents", id);
  const now = Date.now();
  mkdirSync(join(folder, "home"), { recursive: true });
  writeFileSync(
    join(folder, "agent.json"),
    JSON.stringify({
      revision: 1,
      agent: {
        id,
        name,
        about: "",
        brief,
        model: null,
        on: true,
        wakes: [],
        can: {
          tools: ["read", "grep", "glob", "edit", "write", "bash", "wait"],
          reads: [],
          writes: [],
          hosts: [],
        },
        jobsADay: 8,
        dollarsAWeek: 200,
        createdAt: now,
        updatedAt: now,
      },
    }),
  );
  await realApp.restartServer();
}
