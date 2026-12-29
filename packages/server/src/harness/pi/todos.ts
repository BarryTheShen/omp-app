/** A pi chat's own to-do list (the plugin `@juicesharp/rpiv-todo`) as the app shows one: in one group, as it has none. */
import type { TodoPhase } from "@omp-app/contracts/chat";
import type { ChatFile } from "../../chat-program/chat-file";

/** The plugin keeps its list in entries of this kind, and goes on with the last. */
const KEPT = "rpiv-todo-state";

interface Task {
  readonly id: number;
  readonly subject: string;
  readonly description?: string;
  readonly status: "pending" | "in_progress" | "completed" | "deleted";
}

export function phasesOf(tasks: readonly Task[] = []): TodoPhase[] {
  const listed = tasks.flatMap(({ subject, description, status }) =>
    status === "deleted"
      ? []
      : [
          {
            content: subject,
            status,
            ...(description === undefined ? {} : { details: description }),
          },
        ],
  );
  return listed.length === 0 ? [] : [{ name: "Tasks", tasks: listed }];
}

function tasksOf({ entries }: ChatFile): readonly Task[] {
  const last = entries.findLast((entry) => entry.type === "custom" && entry.customType === KEPT);
  return last?.type === "custom" ? (last.data as { readonly tasks: readonly Task[] }).tasks : [];
}

/** The list of the chat with this file. */
export const todosOf = (file: ChatFile): TodoPhase[] => phasesOf(tasksOf(file));

/** A task by its number. */
export const taskOf = (file: ChatFile, id: number): string | undefined =>
  tasksOf(file).find((task) => task.id === id)?.subject;
