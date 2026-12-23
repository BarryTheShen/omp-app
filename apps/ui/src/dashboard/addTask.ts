import { type AppClient, LinkLost } from "@omp-app/client";
import { type AddTaskArgs, type TaskRef, TasksPort } from "@omp-app/contracts";

/** How far a phone's clock may be off the server's. */
const CLOCKS_APART_MS = 60_000;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Queues a task once. The call carries no id, so when the link takes its answer away the queue is looked through: "Not
 * queued" of a task that was, and the second tap, left two, and the message went to the chat twice.
 */
export async function addTask(client: AppClient, task: AddTaskArgs): Promise<TaskRef> {
  const tasks = client.port(TasksPort);
  const since = Date.now() - CLOCKS_APART_MS;
  for (;;) {
    try {
      return await tasks.add(task);
    } catch (failure) {
      if (!(failure instanceof LinkLost)) throw failure;
      const queued = (await tasks.list({})).tasks.find(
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
