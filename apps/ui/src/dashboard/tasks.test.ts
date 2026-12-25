import type { QueuedTask } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { withTaskEdits } from "./tasks";

const task = (id: string): QueuedTask =>
  ({ id, text: id, when: { kind: "at", at: 1 }, after: null, state: "waiting" }) as QueuedTask;

test("a task sent now, moved or removed shows so before the server has answered", () => {
  const tasks = [task("a"), task("b"), task("c")];
  expect(withTaskEdits(tasks, [])).toBe(tasks);
  const shown = withTaskEdits(tasks, [
    { on: "c", as: { before: "a" } },
    { on: "b", as: { gone: true } },
    { on: "a", as: { fields: { when: { kind: "free" }, after: null } } },
  ]);
  expect(shown.map(({ id, when }) => [id, when.kind])).toEqual([
    ["c", "at"],
    ["a", "free"],
  ]);
});
