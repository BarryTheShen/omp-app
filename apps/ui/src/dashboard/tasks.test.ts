import { type QueuedTask, withAppNotice } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { leftWords, savedText, taskWords, withTaskEdits } from "./tasks";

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

test("a form whose task waits no more says what became of it, not that a failed one was sent", () => {
  const done: QueuedTask[] = [
    { ...task("sent"), state: "sent" },
    { ...task("failed"), state: "failed" },
  ];
  expect(["sent", "failed", "gone"].map((id) => leftWords(id, done))).toEqual([
    "This task was sent meanwhile, as it was before.",
    "This task could not be sent.",
    "This task was removed meanwhile.",
  ]);
});

test("a waiting message whose words are edited still says which chats it names, and a notice stays one", () => {
  const before = "Ask @[Home servers](omp-chat:c-2) and @[Home](omp-chat:c-3) for the numbers";
  const { text } = taskWords(before);
  expect(text).toBe("Ask @Home servers and @Home for the numbers");
  expect(savedText(` ${text} today `, before)).toBe(`${before} today`);
  expect(savedText("Ask @Home servers", before)).toBe("Ask @[Home servers](omp-chat:c-2)");
  expect(savedText("Ask @Home servers", undefined)).toBe("Ask @Home servers");

  const twins = "@[Notes](omp-chat:c-4) or @[Notes](omp-chat:c-5)?";
  expect(savedText(taskWords(twins).text, twins)).toBe(twins);

  const notice = withAppNotice("tests", "All green");
  expect(savedText("All red", notice)).toBe(withAppNotice("tests", "All red"));
});
