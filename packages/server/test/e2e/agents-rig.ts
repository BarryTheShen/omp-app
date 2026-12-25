/** What the agents' tests do with one running server (`whole-server.ts`). */
import { join } from "node:path";
import {
  type Agent,
  type AgentJob,
  AgentsPort,
  type WorkThreadId,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { type RunningServer, until } from "./whole-server";

/** How long real omp behind its wall may take for one step, on a busy computer too. */
const STEP_MS = 60_000;

export const scout: Agent = {
  id: "scout",
  name: "Scout",
  about: "Looks at the boards.",
  brief: "Say what you find, never more than a line.",
  model: null,
  on: true,
  wakes: [
    { id: "w1", kind: "program", on: true, text: "", name: "watcher" },
    { id: "w2", kind: "chat", on: true, text: "" },
  ],
  can: { tools: [], reads: [], writes: [], hosts: [] },
  jobsADay: 20,
  dollarsAWeek: null,
  createdAt: 0,
  updatedAt: 0,
};

/** Words that make the fake model call a tool. */
export const tool = (name: string, args: unknown): string =>
  `call_tool ${name} ${JSON.stringify(args)}`;

/** A job that has begun. */
export type BegunJob = AgentJob & { readonly thread: WorkThreadId; readonly chat: string };

export function on({ client }: RunningServer) {
  const agents = client.port(AgentsPort);
  const threads = client.port(WorkThreadsPort);
  const jobs = async () => (await agents.read({ id: "scout" })).jobs;
  /** The job of this title, once `ready` holds of it. */
  const job = async (title: string, ready: (job: AgentJob) => boolean): Promise<BegunJob> => {
    let found: AgentJob | undefined;
    await until(async () => {
      found = (await jobs()).find((each) => each.title === title);
      return found !== undefined && ready(found);
    }, STEP_MS);
    return found as BegunJob;
  };
  const entries = async (id: WorkThreadId) => (await threads.read({ id })).entries;
  /** What was posted in a job's thread, once it holds `words`. */
  const posted = async (id: WorkThreadId, words: string) => {
    const find = async () =>
      (await entries(id)).find((entry) => entry.type === "update" && entry.text.includes(words));
    await until(async () => (await find()) !== undefined, STEP_MS);
    return find();
  };
  const say = (id: WorkThreadId, text: string) =>
    threads.message({ id, text, sendId: crypto.randomUUID() });
  return { agents, threads, jobs, job, entries, posted, say };
}

interface Line {
  readonly message?: {
    readonly role: string;
    readonly content: readonly { readonly type: string; readonly text?: string }[];
  };
}

/** What each tool call of a chat gave back so far, as the chat's file keeps it. */
export async function results(agentDir: string, chat: string): Promise<string[]> {
  const files = new Bun.Glob(`*/*_${chat}.jsonl`).scan({ cwd: join(agentDir, "sessions") });
  const found: string[] = [];
  for await (const file of files)
    for (const line of (await Bun.file(join(agentDir, "sessions", file)).text()).split("\n")) {
      const { message } = (line === "" ? {} : JSON.parse(line)) as Line;
      if (message?.role === "toolResult")
        found.push(message.content.map(({ text }) => text ?? "").join("\n"));
    }
  return found;
}
