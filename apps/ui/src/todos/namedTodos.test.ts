import type { ThreadNames } from "@omp-app/contracts";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { ThreadNamesContext } from "../vendor/collab-web/components/transcript/threadNames";
import { todoRenderer } from "../vendor/collab-web/tool-render/tools/todo";
import type { TodoPhases } from "./progress";
import { TodoList } from "./TodoList";
import { TodoPill } from "./TodoPill";
import { useNamedTodos } from "./useNamedTodos";

// (A page's window tells which layout it has.)
vi.mock("../phone", () => ({ usePhone: () => false }));

const DISK = "my481k0111rsyn";
const names: ThreadNames = new Map([[DISK, "The disk is almost full"]]);
const phases: TodoPhases = [
  {
    name: "Now",
    tasks: [
      { content: `Free the disk (${DISK}), then look again`, status: "in_progress" },
      { content: "Read the log", status: "pending" },
    ],
  },
] as never;

const words = (markup: string): string =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const drawn = (known: ThreadNames | null, what: ReactNode): string =>
  renderToStaticMarkup(createElement(ThreadNamesContext, { value: known }, what));

test("a task that names a thread by its id says the thread's name over the message box", () => {
  const pill = drawn(names, createElement(TodoPill, { phases }));
  expect(words(pill)).toBe("0/2 Free the disk (The disk is almost full), then look again");
  expect(pill).toContain(
    'aria-label="Todos: 0 of 2 done, now: Free the disk (The disk is almost full), then look again"',
  );
  // (Until the threads are known it is as it was written.)
  expect(words(drawn(null, createElement(TodoPill, { phases })))).toContain(DISK);
});

test("so does the whole list", () => {
  const List = () => createElement(TodoList, { phases: useNamedTodos(phases) });
  const list = words(drawn(names, createElement(List)));
  expect(list).toContain("Free the disk (The disk is almost full), then look again");
  expect(list).not.toContain(DISK);
});

test("so does the to-do card in the chat: its line, the change and the list after it", () => {
  const props = {
    name: "todo",
    args: { op: "start", task: `Free the disk (${DISK}), then look again` },
    result: { content: [], details: { phases } },
  } as never;
  const { Summary, Body } = todoRenderer;
  const card = drawn(
    names,
    createElement("div", null, createElement(Summary, props), createElement(Body ?? "div", props)),
  );
  expect(card).not.toContain(DISK);
  expect(words(card).split("The disk is almost full").length - 1).toBe(3);
});

test("a group that names a thread by its id says its name too, in the list and on the card", () => {
  const grouped = [{ ...phases[0], name: `For ${DISK}` }] as TodoPhases;
  const List = () => createElement(TodoList, { phases: useNamedTodos(grouped) });
  const props = {
    name: "todo",
    args: {},
    result: { content: [], details: { phases: grouped } },
  } as never;
  const list = words(drawn(names, createElement(List)));
  const card = words(drawn(names, createElement(todoRenderer.Body ?? "div", props)));
  for (const shown of [list, card]) {
    expect(shown).toContain("For The disk is almost full");
    expect(shown).not.toContain(DISK);
  }
});
