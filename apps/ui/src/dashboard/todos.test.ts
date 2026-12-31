import type { TodoItem } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { changedFields, listMarkdown, listsOf, withEdited, withTodoEdits } from "./todos";

const item = (id: string, over: Partial<TodoItem> = {}): TodoItem =>
  ({ id, title: "Call", notes: "", list: "Home", due: null, state: "open", ...over }) as TodoItem;

test("saving an item sends what was changed in it alone, not where it stood as the editor opened", () => {
  const opened = item("a");
  expect(changedFields(opened, { ...opened, notes: "At noon" })).toEqual({ notes: "At noon" });
  expect(changedFields(opened, { ...opened, due: "2026-12-24", state: "done" })).toEqual({
    due: "2026-12-24",
    state: "done",
  });
  expect(changedFields(opened, opened)).toEqual({});
});

test("an item being edited stays where its editor opened when it is moved to another list or removed", () => {
  const opened = item("a");
  const other = item("b");
  const moved = item("a", { list: "Work", state: "done" });
  expect(withEdited([moved, other], opened)).toEqual([{ ...moved, list: "Home" }, other]);
  expect(withEdited([other], opened)).toEqual([other, opened]);
  expect(withEdited([other], null)).toEqual([other]);
});

test("an item is shown, and copied, also in a list the server does not name", () => {
  const items = [item("a"), item("b", { list: "Work" })];
  expect(listsOf(["To do", "Home"], items)).toEqual(["To do", "Home", "Work"]);
  expect(listMarkdown(items, ["To do", "Home"])).toContain("## Work");
});

test("what was pressed on the list shows as the server will make it: a tick, a place, gone, each on what the one before left", () => {
  const items = [item("a"), item("b"), item("c")];
  const ids = (edits: Parameters<typeof withTodoEdits>[1]) =>
    withTodoEdits(items, edits).map(({ id }) => id);
  expect(withTodoEdits(items, [])).toBe(items);
  const [ticked] = withTodoEdits(items, [{ on: "a", as: { fields: { state: "done" } } }]);
  expect(ticked).toMatchObject({ id: "a", state: "done", doneAt: expect.any(Number) });
  const [opened] = withTodoEdits(
    [ticked as TodoItem],
    [{ on: "a", as: { fields: { state: "open" } } }],
  );
  expect(opened).toMatchObject({ state: "open", doneAt: null });
  expect(ids([{ on: "c", as: { before: "a" } }])).toEqual(["c", "a", "b"]);
  expect(ids([{ on: "a", as: { before: null } }])).toEqual(["b", "c", "a"]);
  // Removed meanwhile, here or on another device: nothing to move, and nothing to go before but the end.
  expect(
    ids([
      { on: "b", as: { gone: true } },
      { on: "b", as: { before: "a" } },
    ]),
  ).toEqual(["a", "c"]);
  expect(
    ids([
      { on: "b", as: { gone: true } },
      { on: "a", as: { before: "b" } },
    ]),
  ).toEqual(["c", "a"]);
});
