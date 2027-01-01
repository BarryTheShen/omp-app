import { type AppClient, LinkLost } from "@omp-app/client";
import { TODO_DEFAULT_LIST, type TodoItem, TodosPort } from "@omp-app/contracts";
import { useCallback, useRef, useState } from "react";
import { problemWords } from "./problems";
import { TODOS_LATER } from "./todos";

/** How far a phone's clock may be off the server's. */
const CLOCKS_APART_MS = 60_000;

/**
 * Adds a to-do once. The call carries no id, so when the link takes its answer away the list is looked through: it said
 * that it could not add one it had, and the second press left two.
 */
export async function addTodo(client: AppClient, title: string, list: string): Promise<TodoItem> {
  const todos = client.port(TodosPort);
  const since = Date.now() - CLOCKS_APART_MS;
  for (;;) {
    try {
      return await todos.add({ title, list });
    } catch (failure) {
      if (!(failure instanceof LinkLost)) throw failure;
      const added = (await todos.list({})).items.find(
        (item) =>
          item.createdAt >= since &&
          item.createdBy.kind === "person" &&
          item.title === title &&
          item.list === list,
      );
      if (added !== undefined) return added;
    }
  }
}

/** A to-do on its way to the list, or why it did not get there. */
export interface AddingTodo {
  readonly key: number;
  readonly title: string;
  readonly list: string;
  readonly problem: string | null;
}

/**
 * The to-dos on their way: each shows from the press on, with the field free for the next. One that did not get there
 * stays, to be added again or let go; its words stood in the field before, and an answer wiped what was typed there since.
 */
export function useAddTodo(client: AppClient): {
  readonly adding: readonly AddingTodo[];
  readonly add: (title: string, list: string) => void;
  readonly again: (todo: AddingTodo) => void;
  readonly drop: (todo: AddingTodo) => void;
} {
  const [adding, setAdding] = useState<readonly AddingTodo[]>([]);
  const made = useRef(0);
  const send = useCallback(
    (todo: AddingTodo) => {
      const say = (problem: string | null) =>
        setAdding((now) =>
          now.map((each) => (each.key === todo.key ? { ...each, problem } : each)),
        );
      say(null);
      addTodo(client, todo.title, todo.list).then(
        () => setAdding((now) => now.filter(({ key }) => key !== todo.key)),
        (failure: unknown) => say(problemWords(failure, TODOS_LATER, "add the item")),
      );
    },
    [client],
  );
  const add = useCallback(
    (title: string, list: string) => {
      const todo: AddingTodo = {
        key: ++made.current,
        title: title.trim(),
        list: list.trim() === "" ? TODO_DEFAULT_LIST : list.trim(),
        problem: null,
      };
      if (todo.title === "") return;
      setAdding((now) => [...now, todo]);
      send(todo);
    },
    [send],
  );
  const drop = useCallback(
    (todo: AddingTodo) => setAdding((now) => now.filter(({ key }) => key !== todo.key)),
    [],
  );
  return { adding, add, again: send, drop };
}
