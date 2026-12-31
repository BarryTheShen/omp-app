/**
 * The to-do list's words and its reading (D7), for the dashboard on the web and in the iPhone app: no DOM, React's
 * hooks only.
 */
import type { AppClient } from "@omp-app/client";
import {
  type TodoAuthor,
  TodoBoard,
  type TodoChange,
  type TodoItem,
  type TodoMirror,
  type TodoState,
  TodosPort,
  type UpdateTodoArgs,
} from "@omp-app/contracts";
import { useEffect, useMemo, useState } from "react";
import { follow } from "../follow";
import { lastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { type ItemEdit, type Press, pressedItems } from "../pressed";
import { useStatusSection } from "../status/useStatus";
import { usePresses } from "../useAtPress";
import { problemWords } from "./problems";

export const TODOS_LATER = "The to-do list comes with the next server update.";

/** The list as this device saw it last: shown at once, after a reload too, while it is read again. */
const kept = lastSeen<TodoBoard>("todos", (stored) => {
  const parsed = TodoBoard.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
});

type TodoFieldsSet = Omit<UpdateTodoArgs, "id">;
type TodoEdit = ItemEdit<TodoFieldsSet>;

/** The list as it is with the edits on their way to the server, made as the server makes them. */
export const withTodoEdits = (
  items: readonly TodoItem[],
  edits: readonly Press<string, TodoEdit>[],
): readonly TodoItem[] =>
  pressedItems(items, edits, (item, fields) => {
    const { state } = fields;
    // The day it was done counts from the press, as the server counts it from its answer.
    const doneAt = state === undefined ? item.doneAt : state === "done" ? Date.now() : null;
    return { ...item, ...fields, doneAt };
  });

/** The person's changes to the list, each shown at the press; they reject as the server does. */
export interface TodoEdits {
  readonly update: (id: string, fields: TodoFieldsSet) => Promise<unknown>;
  readonly move: (id: string, before: string | null) => Promise<unknown>;
  readonly remove: (id: string) => Promise<unknown>;
}

/**
 * The list and its newest changes: the list from the status hub's `todos` section when the server has one (its changes
 * as it sends them), else read again each time the server says the list changed; the changes read with each. `edit`
 * changes it, with what was pressed in `board` at once. `undo` takes a change back; `undoing` from its press until the
 * changes are read again: the newest one is then what was undone, and a second press would do it over.
 */
export function useTodos(client: AppClient): {
  readonly board: TodoBoard | null;
  readonly changes: readonly TodoChange[];
  readonly problem: string | null;
  readonly edit: TodoEdits;
  readonly undo: (change: TodoChange["id"]) => Promise<unknown>;
  readonly undoing: boolean;
} {
  const [board, setBoard] = useState<TodoBoard | null>(() => kept.get() ?? null);
  const [changes, setChanges] = useState<readonly TodoChange[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const hub = useStatusSection<unknown>(client, "app", "todos");
  useEffect(() => {
    if (!hub.hub || hub.value === undefined) return;
    const parsed = TodoBoard.safeParse(hub.value);
    if (!parsed.success) return;
    kept.set(parsed.data);
    setBoard(parsed.data);
    setProblem(null);
    let active = true;
    client
      .port(TodosPort)
      .history({})
      .then(
        (history) => active && setChanges(history.changes),
        () => undefined,
      );
    return () => {
      active = false;
    };
  }, [client, hub.hub, hub.value]);
  useEffect(() => {
    if (hub.hub) return;
    let active = true;
    const todos = client.port(TodosPort);
    const read = (): void => {
      todos.list({}).then(
        (listed) => {
          if (!active) return;
          kept.set(listed);
          setBoard(listed);
          setProblem(null);
        },
        (failure: unknown) =>
          active && setProblem(problemWords(failure, TODOS_LATER, "read the list")),
      );
      todos.history({}).then(
        (history) => active && setChanges(history.changes),
        () => undefined,
      );
    };
    read();
    const stop = follow(client.subscribe(TodosPort, "changed"), read);
    return () => {
      active = false;
      stop();
    };
  }, [client, hub.hub]);
  useWaitProbe(client, "dashboard: to-dos", board === null && problem === null, "dashboard");
  // One after another: a place is named by an item that may have moved just before.
  const [pressed, edits] = usePresses<string, TodoEdit>({ oneLane: true });
  const shown = useMemo(
    () =>
      board === null || edits.length === 0
        ? board
        : { ...board, items: [...withTodoEdits(board.items, edits)] },
    [board, edits],
  );
  const edit = useMemo((): TodoEdits => {
    const todos = client.port(TodosPort);
    return {
      update: (id, fields) => pressed.press(id, { fields }, () => todos.update({ id, ...fields })),
      move: (id, before) => pressed.press(id, { before }, () => todos.move({ id, before })),
      remove: (id) => pressed.press(id, { gone: true }, () => todos.remove({ id })),
    };
  }, [client, pressed]);
  const [undoing, setUndoing] = useState(false);
  const undo = (change: TodoChange["id"]): Promise<unknown> => {
    const todos = client.port(TodosPort);
    setUndoing(true);
    return todos
      .undo({ change })
      .then(() =>
        todos.history({}).then(
          (history) => setChanges(history.changes),
          () => undefined,
        ),
      )
      .finally(() => setUndoing(false));
  };
  return { board: shown, changes, problem, edit, undo, undoing };
}

export type Show = "open" | "done" | "all";

export const SHOWS: readonly { readonly id: Show; readonly label: string }[] = [
  { id: "open", label: "To do" },
  { id: "done", label: "Done" },
  { id: "all", label: "All" },
];

export const shows = (show: Show, state: TodoState): boolean =>
  show === "all"
    ? true
    : show === "done"
      ? state === "done"
      : state === "open" || state === "doing";

/** A day as words: "today", "tomorrow", "yesterday", else "Mon 17 Nov". */
export function dayWords(day: string, today: Date = new Date()): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const at = new Date(year, month - 1, date);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((at.getTime() - start.getTime()) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return at.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/** Whether a day is before today. */
export function overdue(day: string, today: Date = new Date()): boolean {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return (
    new Date(year, month - 1, date) <
    new Date(today.getFullYear(), today.getMonth(), today.getDate())
  );
}

/** Who made a change, in words. */
export function authorWords(author: TodoAuthor): string {
  if (author.kind === "person") return "You";
  if (author.kind === "siyuan") return "A tick in SiYuan";
  return author.title ?? "A chat";
}

/** What a change did, in words: "marked done", "added", "moved to School". */
export function changeWords(change: TodoChange): string {
  const { before, after } = change;
  switch (change.action) {
    case "add":
      return "added";
    case "remove":
      return "removed";
    case "undo":
      return "took back a change to";
    case "move":
      return `moved to ${after?.list ?? "another list"}`;
    case "update":
      if (before !== null && after !== null && before.state !== after.state) {
        return after.state === "done"
          ? "marked done"
          : after.state === "doing"
            ? "started"
            : after.state === "dropped"
              ? "dropped"
              : "opened again";
      }
      if (before !== null && after !== null && before.title !== after.title) return "renamed";
      return "changed";
  }
}

export const todoTime = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

/** The items as shown, as Markdown to paste elsewhere: each list a heading, each item a task with what stands by it. */
export function listMarkdown(items: readonly TodoItem[], lists: readonly string[]): string {
  const blocks: string[] = [];
  for (const list of listsOf(lists, items)) {
    const inList = items.filter((item) => item.list === list);
    if (inList.length === 0) continue;
    const lines = inList.map((item) => {
      const notes: string[] = [];
      if (item.state === "doing") notes.push("doing");
      if (item.state === "dropped") notes.push("dropped");
      if (item.due !== null && item.state !== "done") notes.push(`due ${item.due}`);
      const mark = item.state === "done" ? "x" : " ";
      return `- [${mark}] ${item.title}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
    });
    blocks.push(`## ${list}\n\n${lines.join("\n")}`);
  }
  return `${blocks.join("\n\n")}\n`;
}

/** Where the SiYuan copy is written, said shortly. */
export function copyWords(mirror: TodoMirror): string {
  if (mirror.target === null) return "Off.";
  const last = mirror.lastWrite;
  if (last === null) return "Set; it is written after the next change.";
  return last.ok
    ? `Written at ${todoTime.format(last.at)}.`
    : `The last write failed at ${todoTime.format(last.at)}: ${last.problem ?? "no reason given"}.`;
}

/** What an item's editor holds. */
export type TodoFields = Pick<TodoItem, "title" | "notes" | "list" | "due" | "state">;

/**
 * What was changed in an item's editor, against the item it opened with: all its fields were sent, and put back what a
 * chat had changed meanwhile (an item ticked off was open again).
 */
export const changedFields = (opened: TodoFields, typed: TodoFields): Partial<TodoFields> =>
  Object.fromEntries(
    (["title", "notes", "list", "due", "state"] as const)
      .filter((field) => typed[field] !== opened[field])
      .map((field) => [field, typed[field]]),
  );

/**
 * The items with the one being edited always among them, in the list it was opened in: one that a chat moved or removed
 * meanwhile took its editor along, and what was typed.
 */
export function withEdited(
  items: readonly TodoItem[],
  opened: TodoItem | null,
): readonly TodoItem[] {
  if (opened === null) return items;
  const { id, list } = opened;
  return items.some((item) => item.id === id)
    ? items.map((item) => (item.id === id ? { ...item, list } : item))
    : [...items, opened];
}

/**
 * The lists to show `items` under: the server's, and one it does not name (yet) that an item is in: a new list an item was
 * just put into, or one that was emptied while its last item is being edited.
 */
export const listsOf = (
  lists: readonly string[],
  items: readonly TodoItem[],
): readonly string[] => [...new Set([...lists, ...items.map((item) => item.list)])];
