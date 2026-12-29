import { type AppClient, LinkLost } from "@omp-app/client";
import { type AddTaskArgs, type TaskRef, TasksPort } from "@omp-app/contracts";
import { newChatsOn } from "../chat/newChatsOn";

/** How far a phone's clock may be off the server's. */
const CLOCKS_APART_MS = 60_000;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A new chat runs on what the person's new chats do. */
function onTheirs(client: AppClient, task: AddTaskArgs): AddTaskArgs {
  if (task.target.kind !== "new") return task;
  const { folder, harness: chosen } = task.target;
  const harness = newChatsOn(client).runs(chosen);
  return {
    ...task,
    target: { kind: "new", folder, ...(harness === undefined ? {} : { harness }) },
  };
}

/**
 * Queues a task once. The call carries no id, so when the link takes its answer away the queue is looked through: "Not
 * queued" of a task that was, and the second tap, left two, and the message went to the chat twice.
 */
export async function addTask(client: AppClient, given: AddTaskArgs): Promise<TaskRef> {
  const task = onTheirs(client, given);
  const tasks = client.port(TasksPort);
  const since = Date.now() - CLOCKS_APART_MS;
  for (;;) {
    try {
      return await tasks.add(task);
    } catch (failure) {
      if (!(failure instanceof LinkLost)) throw failure;
      // (A new chat's program is named to those alone who ask.)
      const named = task.target.kind === "new" && task.target.harness !== undefined;
      const listed = await tasks.list(named ? { harnesses: true } : {});
      const queued = listed.tasks.find(
        (each) =>
          each.createdAt >= since &&
          each.text === task.text.trim() &&
          same(each.target, task.target) &&
          same(each.when, task.when),
      );
      if (queued !== undefined) return { id: queued.id };
    }
  }
}
