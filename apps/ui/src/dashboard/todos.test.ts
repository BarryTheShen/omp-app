import type { TodoItem } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { changedFields, withEdited } from "./todos";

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
