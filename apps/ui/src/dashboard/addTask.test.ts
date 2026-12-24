import { type AppClient, LinkLost } from "@omp-app/client";
import type { AddTaskArgs, ThreadId } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { addTask } from "./addTask";

const task: AddTaskArgs = {
  text: "go on",
  target: { kind: "chat", threadId: "chat-1" as ThreadId },
  when: { kind: "free" },
};

/** A server that queues, or never hears of it, before the line takes the answer of the first `lost` calls away. */
function serverThat(heard: boolean, lost: number, queue: object[] = []) {
  let calls = 0;
  const port = {
    add: async (args: AddTaskArgs) => {
      calls += 1;
      const id = `t${queue.length}`;
      if (heard || calls > lost) queue.push({ ...args, id, createdAt: Date.now() });
      if (calls <= lost) throw new LinkLost("closed");
      return { id };
    },
    list: async () => ({ tasks: queue }),
  };
  return { queue, client: { port: () => port } as unknown as AppClient };
}

test("a task whose answer the line lost is queued once, whether the server had heard of it or not", async () => {
  for (const heard of [true, false]) {
    const { queue, client } = serverThat(heard, 1);
    expect(await addTask(client, task)).toEqual({ id: "t0" });
    expect(queue).toHaveLength(1);
  }
});

test("the same words queued an hour ago are another task", async () => {
  const before = { ...task, id: "old", createdAt: Date.now() - 3_600_000 };
  const { queue, client } = serverThat(false, 1, [before]);
  await addTask(client, task);
  expect(queue).toHaveLength(2);
});
