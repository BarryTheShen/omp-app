import type { ChatHostState } from "@omp-app/contracts/chat-host";

export type TodoPhases = ChatHostState["todoPhases"];
export type TodoTask = TodoPhases[number]["tasks"][number];

export const finished = (task: TodoTask): boolean =>
  task.status === "completed" || task.status === "abandoned";

/** The task omp works on: the first in progress, else the first not finished; null once every task is. */
export function currentTask(phases: TodoPhases): TodoTask | null {
  const tasks = phases.flatMap((phase) => phase.tasks);
  return (
    tasks.find((task) => task.status === "in_progress") ??
    tasks.find((task) => !finished(task)) ??
    null
  );
}
