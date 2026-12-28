import type { AppClient } from "@omp-app/client";
import type { AgentId } from "@omp-app/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import { keepDraftsIn } from "../chat/drafts";
import { type GivenJob, giveJob, giveLeftJobs } from "./jobsGoing";

const device = new Map<string, string>();
beforeEach(() => {
  device.clear();
  keepDraftsIn({
    get: async (key) => device.get(key),
    set: async (key, text) => void device.set(key, text),
    del: async (key) => void device.delete(key),
  });
});

const job: GivenJob = {
  agent: "keeper" as AgentId,
  call: "call-1",
  text: "look at the new issues",
  images: [],
};
/** A connection whose server answers a job with `answer`. */
const connection = (answer: () => Promise<unknown>) => {
  const give = vi.fn(answer);
  const draft = { get: async () => ({ draft: null }), set: async () => ({ revision: 1 }) };
  const client = {
    port: ({ name }: { name: string }) => (name === "A0.agents" ? { give } : draft),
    hasCapability: () => true,
  } as unknown as AppClient;
  return { client, give };
};

test("a job on its way is kept until the server has it", async () => {
  let arrived = (_: unknown): void => undefined;
  const { client, give } = connection(() => new Promise((done) => (arrived = done)));
  const given = giveJob(client, job);
  await vi.waitFor(() => expect(JSON.parse(device.get("agent-jobs") ?? "[]")).toEqual([job]));
  // It is this run's: not given a second time.
  await giveLeftJobs(client);
  expect(give).toHaveBeenCalledTimes(1);
  arrived({ id: "job-1" });
  await given;
  await vi.waitFor(() => expect(device.size).toBe(0));
});

test("one left by an ended app is given again at the next start, once, under the same call", async () => {
  device.set("agent-jobs", JSON.stringify([{ ...job, call: "call-2" }]));
  const { client, give } = connection(async () => ({ id: "job-1" }));
  await giveLeftJobs(client);
  await giveLeftJobs(client);
  expect(give.mock.calls).toEqual([
    [{ id: "keeper", text: "look at the new issues", call: "call-2" }],
  ]);
  await vi.waitFor(() => expect(device.size).toBe(0));
});

test("one refused then stands in its agent's box again", async () => {
  device.set("agent-jobs", JSON.stringify([{ ...job, call: "call-3" }]));
  await giveLeftJobs(connection(() => Promise.reject(new Error("no such agent"))).client);
  await vi.waitFor(() =>
    expect([...device].map(([key, text]) => [key, text.includes(job.text)])).toEqual([
      ["work:new:agent:keeper", true],
    ]),
  );
});
