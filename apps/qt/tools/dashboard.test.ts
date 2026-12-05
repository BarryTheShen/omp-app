import { expect, test } from "bun:test";
import {
  dashboardLabel,
  dollars,
  dueIn,
  listMarkdown,
  openQuestionsIn,
  partWords,
  percent,
  requestWords,
  runningSummary,
  STATE_WORDS,
  spendWords,
  targetWords,
  taskStatusWords,
  taskWords,
  todoWords,
  whenWords,
} from "../qml/dashboard.mjs";

test("dashboard waiting counts only due open items and OMP questions, across every chat", () => {
  const questions = {
    chats: [
      { requests: [{ method: "ui.confirm" }, { method: "ui.select" }, { method: "ui.approve" }] },
      { requests: [{ method: "ui.ask" }, { method: "ui.form" }, { method: "ui.input" }] },
    ],
  };
  expect(openQuestionsIn(questions)).toBe(4);
  expect(
    dueIn(
      {
        items: [
          { state: "open", due: "2026-12-04" },
          { state: "doing", due: "2026-12-05" },
          { state: "open", due: "2026-12-06" },
          { state: "done", due: "2026-12-01" },
          { state: "dropped", due: "2026-12-01" },
          { state: "open", due: null },
        ],
      },
      "2026-12-05",
    ),
  ).toBe(2);
  expect(dashboardLabel(3)).toBe("Dashboard, 3 waiting for you");
  expect(dashboardLabel(0)).toBe("Dashboard");
});

test("dashboard number and chat-state words match the web", () => {
  expect(requestWords(1)).toBe("1 request");
  expect(requestWords(1234)).toBe("1,234 requests");
  expect(dollars(0.004)).toBe("under $0.01");
  expect(percent(0.125)).toBe("12.5%");
  expect(STATE_WORDS).toEqual({
    working: "Working",
    waiting: "Waits for you",
    paused: "Paused",
    idle: "Idle",
  });
});

test("the to-do list renders as Markdown with a heading and state details per list", () => {
  const items = [
    { title: "Write the plan", state: "doing", list: "omp-app", due: "2026-12-12" },
    { title: "Old", state: "done", list: "omp-app", due: "2026-12-01" },
    { title: "Read chapter 4", state: "open", list: "School", due: null },
  ];
  expect(listMarkdown(items, ["To do", "omp-app", "School"])).toBe(
    "## omp-app\n\n- [ ] Write the plan (doing, due 2026-12-12)\n- [x] Old\n\n## School\n\n- [ ] Read chapter 4\n",
  );
});

test("dashboard task and to-do titles and task targets preserve their source words", () => {
  expect(taskWords({ text: "Send the update" })).toBe("Send the update");
  expect(todoWords({ title: "Read the notes" })).toBe("Read the notes");
});

test("task timing and completion states use the web's words", () => {
  const task = { when: { kind: "free" }, after: null };
  expect(whenWords(task)).toBe("As soon as its chat is free");
  expect(
    targetWords({ target: { kind: "chat", threadId: "thread-12345678" }, label: "Plan" }, []),
  ).toBe("Plan");
  expect(targetWords({ target: { kind: "new", folder: "/work/project" } }, [])).toBe(
    "A new chat in project",
  );
  expect(taskStatusWords({ state: "failed", problem: null }, [])).toBe(
    "Not sent: the chat could not take it",
  );
  expect(runningSummary([])).toBe("0 working · 0 wait for you · 0 paused · 0 idle");
  expect(partWords(0.05)).toBe("under 0.1%");
  expect(partWords(1.04)).toBe("1%");
  expect(spendWords(0)).toBe("$0.00");
  expect(spendWords(1.2)).toBe("$1.20");
});
