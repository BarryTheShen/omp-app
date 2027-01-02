/**
 * The tasks' words and their list (#14), for the dashboard on the web and in the iPhone app: no DOM, React's hooks
 * only.
 */
import type { AppClient } from "@omp-app/client";
import {
  chatMention,
  chatsNamedIn,
  expandMentions,
  type QueuedTask,
  type RunningChat,
  splitAppNotice,
  TaskListResult,
  TasksPort,
  type TaskTarget,
  withAppNotice,
  withNamesAlone,
} from "@omp-app/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { naming } from "../chat/harness";
import { atMoment, begun } from "../clock";
import { keepReading } from "../follow";
import { lastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { type ItemEdit, type Press, pressedItems } from "../pressed";
import { inOrder } from "../sidebar/inOrder";
import { offerUndo } from "../undoOffer";
import { usePresses } from "../useAtPress";
import { describeNotice } from "../vendor/collab-web/lib/notices";
import { problemWords } from "./problems";

export const TASKS_LATER = "This server does not support tasks yet. Update the server.";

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
  if (notice === null) return { heading: null, text: withNamesAlone(text), source: null };
  const heading = describeNotice("app-notice", { source: notice.source }, notice.text).heading;
  return { heading: heading ?? null, text: notice.text, source: notice.source };
}

/**
 * What a form saves for the message `typed` in it. Of a task edited (`before`: its message, shown as `taskWords`), a
 * notice is one again, so that it still reaches the chat as a notice, and the chats named in it are links again: the
 * agent would not be told which chats are meant.
 */
export function savedText(typed: string, before?: string): string {
  const text = typed.trim();
  if (before === undefined) return text;
  const words = taskWords(before);
  if (words.source !== null) return withAppNotice(words.source, text);
  const links = chatsNamedIn(before).map(
    ({ chat, name }) => [`@${name}`, chatMention(chat, name)] as const,
  );
  // Left as they were, they are saved as they were: two chats may have one name.
  return text === words.text.trim() ? before.trim() : expandMentions(text, new Map(links));
}

/** The list as this device saw it last: shown at once, after a reload too, while it is read again. */
const kept = lastSeen<TaskListResult>("tasks", (stored) => {
  const parsed = TaskListResult.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
});

type TaskEdit = ItemEdit<Pick<QueuedTask, "when" | "after">>;

/** The queue as it is with the edits on their way to the server, made as the server makes them. */
export const withTaskEdits = (
  tasks: readonly QueuedTask[],
  edits: readonly Press<string, TaskEdit>[],
): readonly QueuedTask[] => pressedItems(tasks, edits, (task, fields) => ({ ...task, ...fields }));

/** The person's changes to the queue, each shown at the press; they reject as the server does. */
export interface TaskEdits {
  readonly move: (id: string, before: string | null) => Promise<unknown>;
  readonly sendNow: (id: string) => Promise<unknown>;
  readonly remove: (id: string) => Promise<unknown>;
}

/**
 * The queue, read again each time the server says it changed and after an outage. `edit` changes it, with what was
 * pressed in `tasks` at once.
 */
export function useTasks(client: AppClient): {
  readonly tasks: readonly QueuedTask[] | null;
  readonly problem: string | null;
  readonly edit: TaskEdits;
} {
  const [tasks, setTasks] = useState<readonly QueuedTask[] | null>(() => kept.get()?.tasks ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The newest reading, under way or done. */
  const reading = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    const begins = inOrder();
    const read = (): void => {
      const isNewest = begins();
      reading.current = client
        .port(TasksPort)
        .list(naming(client))
        .then(
          (listed) => {
            if (!active || !isNewest()) return;
            kept.set(listed);
            setTasks(listed.tasks);
            setProblem(null);
          },
          (failure: unknown) => {
            if (active) setProblem(problemWords(failure, TASKS_LATER, "load the tasks"));
          },
        );
    };
    const stop = keepReading(client, TasksPort, read);
    return () => {
      active = false;
      stop();
    };
  }, [client]);
  useWaitProbe(client, "dashboard: tasks", tasks === null && problem === null, "dashboard");
  // One after another: a place is named by a task that may have moved just before.
  const [pressed, edits] = usePresses<string, TaskEdit>({ oneLane: true });
  const shown = useMemo(() => tasks && withTaskEdits(tasks, edits), [tasks, edits]);
  const edit = useMemo((): TaskEdits => {
    const port = client.port(TasksPort);
    // The server says the queue changed before it answers, and that reads it again: let go with the answer, the task
    // was back where it had been until the reading came.
    const press = (id: string, as: TaskEdit, send: () => Promise<unknown>) =>
      pressed.press(id, as, async () => {
        await send();
        await reading.current;
      });
    return {
      move: (id, before) => press(id, { before }, () => port.move({ id, before })),
      sendNow: (id) =>
        press(id, { fields: { when: { kind: "free" }, after: null } }, () => port.sendNow({ id })),
      // The task below moves up at the press, under the pointer.
      remove: async (id) => {
        if (pressed.double()) return;
        await press(id, { gone: true }, () => port.remove({ id }));
        offerUndo("Task removed", () => port.putBack({ id }));
      },
    };
  }, [client, pressed]);
  return { tasks: shown, problem, edit };
}

const folderName = (folder: string): string =>
  folder
    .split("/")
    .filter((part) => part !== "")
    .at(-1) ?? folder;

/** Why a task whose form is open waits no more; `done`: the sent and failed ones. */
export function leftWords(id: string, done: readonly QueuedTask[]): string {
  switch (done.find((task) => task.id === id)?.state) {
    case undefined:
      return "This task was already removed.";
    case "failed":
      return "Could not send this task.";
    default:
      return "This task was already sent without your changes.";
  }
}

/** When a waiting task goes, in words: "As soon as its chat is free", "After its window resets, at Wed 14:05". */
export function whenWords(task: Pick<QueuedTask, "when" | "after" | "problem">): string {
  // It waits for what this server cannot give: a newer version of the app.
  if (task.problem !== null) return task.problem;
  switch (task.when.kind) {
    case "free":
      return "As soon as the chat is idle";
    case "reset":
      return task.after === null
        ? "After the usage window resets"
        : `After the usage window resets, ${atMoment(task.after)}`;
    case "at":
      return begun(atMoment(task.when.at));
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
