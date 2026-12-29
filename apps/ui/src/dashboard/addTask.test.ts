import { type AppClient, LinkLost } from "@omp-app/client";
import type { AddTaskArgs, FolderPath, ThreadId } from "@omp-app/contracts";
import { expect, test, vi } from "vitest";
import { addTask } from "./addTask";

const theirs = vi.hoisted(() => ({ runs: "echo" as string | undefined }));
vi.mock("../chat/newChatsOn", () => ({ newChatsOn: () => ({ runs: () => theirs.runs }) }));

const task: AddTaskArgs = {
  text: "go on",
  target: { kind: "chat", threadId: "chat-1" as ThreadId },
  when: { kind: "free" },
};

/** A server that queues, or never hears of it, before the line takes the answer of the first `lost` calls away. */
function serverThat(
  heard: boolean,
  lost: number,
  queue: (AddTaskArgs & { id?: string; createdAt?: number })[] = [],
) {
  let calls = 0;
  const port = {
    add: async (args: AddTaskArgs) => {
      calls += 1;
      const id = `t${queue.length}`;
      if (heard || calls > lost) queue.push({ ...args, id, createdAt: Date.now() });
      if (calls <= lost) throw new LinkLost("closed");
      return { id };
    },
    list: async ({ harnesses }: { harnesses?: true }) => ({
      tasks: queue.map((each) => {
        if (each.target.kind === "chat" || harnesses === true) return each;
        const { harness: _, ...target } = each.target;
        return { ...each, target };
      }),
    }),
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

test("so is one for a new chat on another program, which the queue names only when asked", async () => {
  const { queue, client } = serverThat(true, 1);
  const target = { kind: "new", folder: "/garden" as FolderPath } as const;
  expect(await addTask(client, { ...task, target })).toEqual({ id: "t0" });
  expect(queue).toHaveLength(1);
});

test("the same words queued an hour ago are another task", async () => {
  const before = { ...task, id: "old", createdAt: Date.now() - 3_600_000 };
  const { queue, client } = serverThat(false, 1, [before]);
  await addTask(client, task);
  expect(queue).toHaveLength(2);
});

test("a task for a new chat has it run on what the person's new chats do", async () => {
  const target = { kind: "new", folder: "/garden" as FolderPath } as const;
  const { queue, client } = serverThat(true, 0);
  await addTask(client, { ...task, target });
  theirs.runs = undefined;
  await addTask(client, { ...task, target });
  expect(queue).toMatchObject([{ target: { ...target, harness: "echo" } }, { target }]);
  expect(queue[1]).not.toHaveProperty("target.harness");
});
