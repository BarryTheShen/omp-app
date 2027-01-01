import { type ThreadNames, withThreadNames } from "@omp-app/contracts";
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

/** The list as the person reads it: a thread that a task or a group names by its id is named by its name. */
export const namedTodos = (phases: TodoPhases, threads: ThreadNames | null): TodoPhases =>
  phases.map((phase) => ({
    ...phase,
    name: withThreadNames(phase.name, threads),
    tasks: phase.tasks.map((task) => ({
      ...task,
      content: withThreadNames(task.content, threads),
    })),
  }));
