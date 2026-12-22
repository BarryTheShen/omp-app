/**
 * The tasks' words and their list (#14), for the dashboard on the web and in the iPhone app: no DOM, React's hooks
 * only.
 */
import type { AppClient } from "@omp-app/client";
import {
  type QueuedTask,
  type RunningChat,
  splitAppNotice,
  TaskListResult,
  TasksPort,
  type TaskTarget,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { follow } from "../follow";
import { lastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { describeNotice } from "../vendor/collab-web/lib/notices";
import { problemWords } from "./problems";

export const TASKS_LATER = "Tasks come with the next server update.";

/**
 * What a task's message reads as: a notice (`splitAppNotice`: a wake-up, a watcher, a script put it there) shows its
 * source's heading, as the chat does, and its text without the tag; the person's own message shows as written.
 */
export function taskWords(text: string): {
  readonly heading: string | null;
  readonly text: string;
  readonly source: string | null;
} {
  const notice = splitAppNotice(text);
  if (notice === null) return { heading: null, text, source: null };
  const heading = describeNotice("app-notice", { source: notice.source }, notice.text).heading;
  return { heading: heading ?? null, text: notice.text, source: notice.source };
}

/** The list as this device saw it last: shown at once, after a reload too, while it is read again. */
const kept = lastSeen<TaskListResult>("tasks", (stored) => {
  const parsed = TaskListResult.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
});

/** The queue, read again each time the server says it changed. */
export function useTasks(client: AppClient): {
  readonly tasks: readonly QueuedTask[] | null;
  readonly problem: string | null;
} {
  const [tasks, setTasks] = useState<readonly QueuedTask[] | null>(() => kept.get()?.tasks ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const read = (): void => {
      client
        .port(TasksPort)
        .list({})
        .then(
          (listed) => {
            if (!active) return;
            kept.set(listed);
            setTasks(listed.tasks);
            setProblem(null);
          },
          (failure: unknown) =>
            active && setProblem(problemWords(failure, TASKS_LATER, "read the tasks")),
        );
    };
    read();
    const stop = follow(client.subscribe(TasksPort, "changed"), read);
    return () => {
      active = false;
      stop();
    };
  }, [client]);
  useWaitProbe(client, "dashboard: tasks", tasks === null && problem === null, "dashboard");
  return { tasks, problem };
}

export const taskClock = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const folderName = (folder: string): string =>
  folder
    .split("/")
    .filter((part) => part !== "")
    .at(-1) ?? folder;

/** When a waiting task goes, in words: "As soon as its chat is free", "After its window resets, at Wed 14:05". */
export function whenWords(task: Pick<QueuedTask, "when" | "after">): string {
  switch (task.when.kind) {
    case "free":
      return "As soon as its chat is free";
    case "reset":
      return task.after === null
        ? "After its window resets"
        : `After its window resets, at ${taskClock.format(task.after)}`;
    case "at":
      return `At ${taskClock.format(task.when.at)}`;
  }
}

/** A task's chat in words: its name when queued, else as the running chats list has it, or a new chat's folder. */
export function targetWords(task: QueuedTask, running: readonly RunningChat[]): string {
  if (task.target.kind === "new") return `A new chat in ${folderName(task.target.folder)}`;
  const { threadId } = task.target;
  return (
    task.label ??
    running.find((chat) => chat.threadId === threadId)?.title ??
    `A chat (${threadId.slice(0, 8)})`
  );
}

export interface TargetChoice {
  readonly value: string;
  readonly label: string;
  readonly target: TaskTarget;
  /** The name the task keeps for its chat. */
  readonly name: string;
}

/** The chats a task can go to: each running chat, then a new chat in each of their folders. */
export function targetChoices(running: readonly RunningChat[]): readonly TargetChoice[] {
  const chats = running.map((chat) => ({
    value: `chat:${chat.threadId}`,
    label: chat.title ?? "New chat",
    target: { kind: "chat", threadId: chat.threadId } as const,
    name: chat.title ?? "New chat",
  }));
  const folders = [...new Set(running.map((chat) => chat.folder))].map((folder) => ({
    value: `new:${folder}`,
    label: `A new chat in ${folderName(folder)}`,
    target: { kind: "new", folder } as const,
    name: folderName(folder),
  }));
  return [...chats, ...folders];
}
