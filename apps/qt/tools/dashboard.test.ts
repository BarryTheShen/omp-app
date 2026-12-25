import { expect, test } from "bun:test";
import * as todos from "../../ui/src/dashboard/todos";
import {
  asNotice,
  axisDollars,
  changedFields,
  changedTodo,
  chartSpan,
  chartWindows,
  chatName,
  dashboardLabel,
  dollars,
  dueIn,
  dueOk,
  durationWords,
  fromLocalInput,
  HELD_LATER,
  heldNow,
  isClock,
  listMarkdown,
  localInput,
  openQuestionsIn,
  partWords,
  percent,
  percentOf,
  pickerDate,
  pickerDay,
  pickerSet,
  problemWords,
  quickTimes,
  reorderBefore,
  requestWords,
  runningSummary,
  STATE_WORDS,
  showsTodo,
  spendWords,
  targetWords,
  taskChoices,
  taskStatusWords,
  taskWords,
  timeWords,
  todoBefore,
  todoChangeLine,
  todoParts,
  todosByList,
  usageActivityWords,
  usageCacheWords,
  usageConditionWords,
  usageHoldWords,
  usagePaceWords,
  usageReasonWords,
  usageScopeWords,
  usageWhenWords,
  usedAt,
  whenWords,
  withEdited,
} from "../qml/dashboard.mjs";
import { pressedItems } from "../qml/pressed.mjs";

test("task choices match the web: running chats followed by unique new-chat folders", () => {
  expect(
    taskChoices([
      { threadId: "one", title: "First", folder: "/work/project" },
      { threadId: "two", title: null, folder: "/work/project" },
      { threadId: "three", title: "Third", folder: "/school" },
    ]),
  ).toEqual([
    { value: "chat:one", label: "First", target: { kind: "chat", threadId: "one" }, name: "First" },
    {
      value: "chat:two",
      label: "New chat",
      target: { kind: "chat", threadId: "two" },
      name: "New chat",
    },
    {
      value: "chat:three",
      label: "Third",
      target: { kind: "chat", threadId: "three" },
      name: "Third",
    },
    {
      value: "new:/work/project",
      label: "A new chat in project",
      target: { kind: "new", folder: "/work/project" },
      name: "project",
    },
    {
      value: "new:/school",
      label: "A new chat in school",
      target: { kind: "new", folder: "/school" },
      name: "school",
    },
  ]);
});

test("todo filters and reorder preserve the visible server ordering", () => {
  expect(showsTodo("open", "doing")).toBe(true);
  expect(showsTodo("open", "done")).toBe(false);
  expect(showsTodo("done", "done")).toBe(true);
  expect(showsTodo("all", "dropped")).toBe(true);
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  expect(reorderBefore(items, "c", "a").map((item) => item.id)).toEqual(["c", "a", "b"]);
  expect(reorderBefore(items, "a", null).map((item) => item.id)).toEqual(["b", "c", "a"]);
  expect(reorderBefore(items, "missing", "a")).toEqual(items);
});

test("a to-do change reads as the web's list says it: who, what it did, the item", () => {
  const item = (state: string, title = "Milk") => ({ state, title, list: "To do" });
  const change = (
    action: string,
    before: unknown,
    after: unknown,
    author: unknown = { kind: "person" },
  ) => ({
    action,
    before,
    after,
    author,
    title: "Milk",
  });
  expect(todoChangeLine(change("remove", item("open"), null))).toBe("You removed “Milk”");
  expect(
    todoChangeLine(
      change("update", item("open"), item("done"), { kind: "chat", title: "Fix the build" }),
    ),
  ).toBe("Fix the build marked done “Milk”");
  expect(todoChangeLine(change("update", item("done"), item("open"), { kind: "siyuan" }))).toBe(
    "A tick in SiYuan opened again “Milk”",
  );
  expect(
    todoChangeLine(change("update", item("open"), item("open", "Oat milk"), { kind: "chat" })),
  ).toBe("A chat renamed “Milk”");
  expect(todoChangeLine(change("move", item("open"), { ...item("open"), list: "School" }))).toBe(
    "You moved to School “Milk”",
  );
});

test("usage helper words keep the web's rule and pace semantics", () => {
  expect(percentOf("85")).toBe(85);
  expect(percentOf("0")).toBeNull();
  expect(percentOf("101")).toBeNull();
  expect(percentOf("8.5")).toBeNull();
  expect(
    usageConditionWords({
      fiveHourAt: 85,
      weeklyAt: null,
      paceAt: 95,
      hours: { from: "08:00", to: "23:00" },
    }),
  ).toBe("5-hour window at 85% · pace past 95% at the reset · 08:00 to 23:00");
  expect(usageScopeWords({ chats: ["a", "b"] }, { everyChat: false, provider: null })).toBe(
    "2 chats",
  );
  expect(usageScopeWords({ chats: [] }, { everyChat: true, provider: "anthropic" })).toBe(
    "Every chat on anthropic",
  );
  expect(usageActivityWords({ action: "continued_now" })).toBe("Continued now, by you");
  expect(usageActivityWords({ action: "continued" })).toBe("Continued");
  expect(problemWords("Unknown method A0.chatSession.usageQueue", HELD_LATER, "read it")).toBe(
    "The held chats come with the next server update.",
  );
  expect(problemWords("The connection broke.", HELD_LATER, "change that")).toBe(
    "Could not change that: The connection broke.",
  );
  expect(usagePaceWords({ perHour: 4.26, fullAt: null, atReset: null })).toBe("4.3% an hour");
  expect(usagePaceWords({ perHour: null, fullAt: null, atReset: null })).toBe(
    "not enough readings in the last hour for a pace yet",
  );
  const now = new Date(2026, 11, 5, 9, 0).getTime();
  expect(usageWhenWords(now, now)).toBe("09:00 AM");
  expect(usageCacheWords(now, now)).toBe("Paused just now: its prompt cache is likely still warm.");
  expect(
    usageHoldWords({ reason: "weekly", rule: "r", until: null }, [{ id: "r", name: "Night" }], now),
  ).toBe("Night: the weekly window is at its limit");
  expect(usageReasonWords("hours")).toBe("inside its hours");
  expect(durationWords(null)).toBe("none");
  expect(durationWords(850)).toBe("850 ms");
  expect(durationWords(1450)).toBe("1.4 s");
});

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
  // The chart's axis: four ticks of "under $0.01" said nothing (round 12); the web's axis writes plain dollars.
  expect([0, 0.0123, 1.5, 1234].map((cost) => axisDollars(cost, 1234))).toEqual([
    "$0",
    "$0.01",
    "$1.50",
    "$1,234.00",
  ]);
  // Tiny bars: the ticks differ instead of all reading "$0" (the web's axisCost).
  expect([0, 0.0001, 0.0002, 0.0004].map((cost) => axisDollars(cost, 0.00041))).toEqual([
    "$0",
    "$0.0001",
    "$0.0002",
    "$0.0004",
  ]);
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

test("dashboard task titles and task targets preserve their source words", () => {
  const plain = { heading: null, text: "Send the update", source: null };
  expect(taskWords({ text: "Send the update" })).toEqual(plain);
  const text = asNotice("wake", "If a < b & c > d, go on\nand say so");
  expect(taskWords({ text })).toEqual({
    heading: "Scheduled wake-up",
    text: "If a < b & c > d, go on\nand say so",
    source: "wake",
  });
  // The words of a person that only name the tag are theirs.
  expect(taskWords({ text: `See ${text}` }).source).toBe(null);
});

test("a to-do's small words follow the web's row, an overdue day in the bad ink", () => {
  const today = new Date(2026, 11, 11);
  const item = (more) => ({
    state: "open",
    due: null,
    notes: "",
    createdBy: { kind: "person" },
    ...more,
  });
  const words = (more) =>
    todoParts(item(more), today).map(
      (part) => part.words + (part.ink === "" ? "" : ` (${part.ink})`),
    );
  expect(words({})).toEqual([]);
  expect(words({ state: "doing", due: "2026-12-11", notes: "n" })).toEqual([
    "Doing (accent)",
    "Due today",
    "Notes",
  ]);
  expect(words({ due: "2026-12-12" })).toEqual(["Due tomorrow"]);
  expect(words({ due: "2026-12-10" })).toEqual(["Due yesterday (bad)"]);
  expect(words({ state: "done", due: "2026-12-01" })).toEqual(["Due Tue, Dec 1"]);
  expect(words({ state: "dropped", due: "2026-12-19" })).toEqual(["Dropped", "Due Sat, Dec 19"]);
  expect(words({ createdBy: { kind: "chat", title: "Lab report" } })).toEqual([
    "Added by Lab report",
  ]);
  expect(words({ createdBy: { kind: "chat", title: null } })).toEqual(["Added by a chat"]);
});

test("an item's editor sends what was changed in it alone, and stays while its item goes", () => {
  const opened = { title: "Buy", notes: "", list: "To do", due: null, state: "open" };
  for (const typed of [
    opened,
    { ...opened, title: "Buy two" },
    { ...opened, due: "2026-12-24", state: "done" },
  ])
    expect(changedFields(opened, typed)).toEqual(
      todos.changedFields(opened as never, typed as never),
    );
  const items = [
    { id: "a", list: "To do", state: "done" },
    { id: "b", list: "School", state: "open" },
  ];
  for (const edited of [null, { id: "a", list: "Old" }, { id: "gone", list: "Its own" }])
    expect(withEdited(items, edited)).toEqual(todos.withEdited(items as never, edited as never));
  // The list it was opened in still shows, also when the board has it no more.
  expect(todosByList(withEdited(items, { id: "gone", list: "Its own" }), ["To do"])).toHaveLength(
    3,
  );
});

test("what was pressed on a to-do shows in the list, as the server makes it", () => {
  const item = (id, more = {}) => ({ id, title: id, state: "open", doneAt: null, ...more });
  const items = [item("a"), item("b"), item("c")];
  const ids = (edits) => pressedItems(items, edits, changedTodo).map(({ id }) => id);
  expect(pressedItems(items, [], changedTodo)).toBe(items);
  expect(ids([{ on: "c", makes: { before: "a" } }])).toEqual(["c", "a", "b"]);
  expect(ids([{ on: "a", makes: { before: null } }])).toEqual(["b", "c", "a"]);
  expect(ids([{ on: "a", makes: { before: "gone meanwhile" } }])).toEqual(["b", "c", "a"]);
  // Two quick presses, the second on what the first made; one on an item that is gone.
  expect(
    ids([
      { on: "c", makes: { before: "b" } },
      { on: "c", makes: { before: "a" } },
      { on: "b", makes: { gone: true } },
      { on: "b", makes: { fields: { state: "done" } } },
    ]),
  ).toEqual(["c", "a"]);
  const [done] = pressedItems(
    items,
    [{ on: "a", makes: { fields: { state: "done" } } }],
    changedTodo,
  );
  expect(done.state).toBe("done");
  expect(Date.now() - done.doneAt).toBeLessThan(1_000);
  const over = [item("a", { state: "done", doneAt: 5 })];
  expect(
    pressedItems(over, [{ on: "a", makes: { fields: { title: "A" } } }], changedTodo)[0].doneAt,
  ).toBe(5);
  expect(
    pressedItems(over, [{ on: "a", makes: { fields: { state: "open" } } }], changedTodo)[0].doneAt,
  ).toBe(null);
});

test("a chat paused or continued says so before the server does", () => {
  const chats = [
    { threadId: "a", state: "working" },
    { threadId: "b", state: "paused" },
  ];
  const says = (presses) => heldNow(chats, presses).map(({ state, words }) => [state, words]);
  expect(says([])).toEqual([
    ["working", "Working"],
    ["paused", "Paused"],
  ]);
  const [pause, go] = ["paused", "working"].map((state) => (on) => ({ on, makes: { state } }));
  expect(says([pause("a"), go("b")])).toEqual([
    ["paused", "Paused"],
    ["working", "Continuing\u2026"],
  ]);
  // The last press counts; what a chat that runs already does is the server's to say.
  expect(says([pause("a"), go("a"), go("b"), pause("b")])).toEqual([
    ["working", "Working"],
    ["paused", "Paused"],
  ]);
});

test("to-dos stand list by list, and move among the ones their list shows", () => {
  const item = (id, list) => ({ id, list });
  const items = [item("a", "To do"), item("s", "School"), item("b", "To do"), item("c", "To do")];
  const lists = todosByList(items, ["School", "To do", "Empty"]);
  expect(lists.map((list) => `${list.name}: ${list.items.map((one) => one.id).join(" ")}`)).toEqual(
    ["School: s", "To do: a b c"],
  );
  const [, todo] = lists;
  expect(todoBefore(todo.items, items[0], -1)).toBeUndefined();
  expect(todoBefore(todo.items, items[0], 1)).toBe("c");
  expect(todoBefore(todo.items, items[2], -1)).toBe("a");
  expect(todoBefore(todo.items, items[2], 1)).toBeNull();
  expect(todoBefore(todo.items, items[3], 1)).toBeUndefined();
  expect(["", "2026-12-24", " 2026-12-24 ", "tomorrow", "24.12."].map(dueOk)).toEqual([
    true,
    true,
    true,
    false,
    false,
  ]);
});

test("a rule's clock times and chat names follow the web's editor", () => {
  expect(["08:00", "23:59", "00:00"].every(isClock)).toBe(true);
  expect(["8:00", "24:00", "12:60", "", "12:00 PM"].some(isClock)).toBe(false);
  const running = [
    { threadId: "chat-one-id", title: "Plan" },
    { threadId: "chat-two-id", title: null },
  ];
  expect(chatName("chat-one-id", running)).toBe("Plan");
  expect(chatName("chat-two-id", running)).toBe("New chat");
  expect(chatName("gone1234-5678", running)).toBe("A chat not running (gone1234)");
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

test("the task time picker keeps local times as the web's picker, and its quick times are the web's", () => {
  const now = new Date(2026, 11, 12, 2, 23).getTime();
  expect(localInput(now)).toBe("2026-12-12T02:23");
  expect(fromLocalInput("2026-12-12T02:23")).toBe(now);
  expect(fromLocalInput("2026-02-30T09:00")).toBeNull();
  expect(fromLocalInput("tomorrow")).toBeNull();
  expect(quickTimes(now).map((quick) => [quick.label, localInput(quick.at)])).toEqual([
    ["In an hour", "2026-12-12T03:30"],
    ["Tonight, 11 p.m.", "2026-12-12T23:00"],
    ["Tomorrow, 9 a.m.", "2026-12-13T09:00"],
  ]);
  const late = new Date(2026, 11, 12, 23, 30).getTime();
  expect(quickTimes(late)[1].label).toBe("Tomorrow night, 11 p.m.");
  expect(timeWords(new Date(2026, 11, 12, 15, 5).getTime())).toBe("Sat, Dec 12, 3:05 PM");
  // The day moves across a month's end; the hour and minute are set alone.
  expect(pickerSet("2026-12-31T09:30", { days: 1 }, now)).toBe("2027-01-01T09:30");
  expect(pickerSet("2026-12-12T09:30", { hour: 0, minute: 45 }, now)).toBe("2026-12-12T00:45");
  expect(pickerDay("2026-12-12T09:30", now)).toEqual({
    date: "2026-12-12",
    today: true,
    hour: 9,
    minute: 30,
  });
  expect(pickerDay("2026-12-13T09:30", now).today).toBe(false);
  expect(pickerDate("2026-12-12T09:30", "2026-12-24", now)).toBe("2026-12-24T09:30");
  expect(pickerDate("2026-12-12T09:30", "2026-12-2", now)).toBeNull();
  expect(pickerDate("2026-12-12T09:30", "2026-02-31", now)).toBeNull();
  // A waiting task's time reads as the web's in an en-US browser.
  expect(
    whenWords({ when: { kind: "at", at: new Date(2026, 11, 12, 3, 24).getTime() }, after: null }),
  ).toBe("At Sat 03:24 AM");
});

test("the usage chart: the windows it can draw, its span, and what each stood at under the pointer", () => {
  const history = {
    windows: [
      {
        providerId: "one",
        label: "5-hour window",
        readings: [
          [100, 10],
          [200, 20],
          [300, 4],
        ],
      },
      {
        providerId: "one",
        label: "Week",
        readings: [
          [150, 50],
          [400, 55.25],
        ],
      },
      { providerId: "two", label: "Day", readings: [[90, 1]] },
    ],
  };
  const windows = chartWindows(history);
  expect(windows.map((window) => window.label)).toEqual(["5-hour window", "Week"]);
  expect(chartSpan(windows)).toEqual([100, 400]);
  expect(chartSpan([])).toEqual([0, 0]);
  expect(chartWindows(null)).toEqual([]);
  // The nearest reading, and nothing where a window was not read yet or no more.
  expect([90, 100, 160, 299, 301].map((at) => usedAt(windows[0], at))).toEqual([
    null,
    10,
    20,
    4,
    null,
  ]);
  expect(usedAt(windows[1], 120)).toBeNull();
  expect(usedAt(windows[1], 390)).toBe(55.25);
});
