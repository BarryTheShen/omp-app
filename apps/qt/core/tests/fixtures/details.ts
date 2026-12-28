/**
 * Writes `details.json`: what the side panels show of a chat (omp's todo list, the goal, the subagents) at marks
 * through a chat's reads and events, made by the web app's own `ChatStore` (`apps/ui/src/chat/store.ts`).
 * `tests/details.rs` holds the desktop app's `Details` to them.
 *
 *   bun apps/qt/core/tests/fixtures/details.ts
 */
import { ChatStore } from "../../../../ui/src/chat/store";

const NOW = 1_795_000_000_000;
Date.now = () => NOW;

const event = (value: Record<string, unknown>) => ({ kind: "event", event: value });
const phases = (now: string) => [
  {
    name: "Read",
    tasks: [
      { content: "Read the tests", status: "completed" },
      { content: "Find the cause", status: now === "cause" ? "in_progress" : "completed" },
    ],
  },
  {
    name: "Fix",
    tasks: [
      { content: "Change progress", status: now === "fix" ? "in_progress" : "pending" },
      { content: "Run the tests", status: "pending" },
      { content: "Try SQLite", status: "abandoned" },
    ],
  },
];
const goal = (status: string) => ({
  objective: "Make the shelf tests pass",
  status,
  tokensUsed: 12_345,
  tokenBudget: 200_000,
  timeUsedSeconds: 303,
});
const todoEnd = (list: unknown, isError = false) =>
  event({
    type: "tool_execution_end",
    toolCallId: `todo-${String(isError)}`,
    toolName: "todo",
    result: { content: [{ type: "text", text: "ok" }], details: { phases: list } },
    isError,
  });

/** One that runs since `started`, by a report of ten seconds later. */
const works = (id: string, index: number, started: number) => ({
  id,
  index,
  agent: "task",
  agentSource: "bundled",
  status: "running",
  lastUpdate: started + 10_000,
  progress: { id, durationMs: 10_000 },
});

type Step =
  | { readonly payload: Record<string, unknown> }
  | { readonly state: unknown }
  | { readonly goal: unknown }
  | { readonly agents: unknown[]; readonly unread?: number }
  | { readonly snap: string };

const scenarios: { name: string; steps: Step[] }[] = [
  {
    name: "the todo list from the state read and the todo tool",
    steps: [
      { snap: "none yet" },
      { state: phases("cause") },
      { snap: "read with the state" },
      { payload: todoEnd(phases("fix")) },
      { snap: "the tool changed it" },
      { payload: todoEnd([{ name: "Wrong", tasks: [] }], true) },
      { snap: "a failed call changes nothing" },
      { payload: event({ type: "tool_execution_end", toolCallId: "r1", toolName: "read", result: { details: { phases: [] } }, isError: false }) },
      { snap: "another tool changes nothing" },
    ],
  },
  {
    name: "the goal read, then updated, then dropped",
    steps: [
      { goal: null },
      { snap: "no goal" },
      { goal: goal("active") },
      { snap: "read" },
      { payload: event({ type: "goal_updated", goal: goal("paused") }) },
      { snap: "paused" },
      { payload: event({ type: "goal_updated", goal: null }) },
      { snap: "gone" },
    ],
  },
  {
    name: "subagents: the roster, lifecycle and progress",
    steps: [
      {
        agents: [
          { id: "old", index: 0, agent: "task", agentSource: "bundled", status: "completed", sessionFile: "/s/old.jsonl", lastUpdate: 1_700 },
          { id: "b", index: 2, agent: "scout", agentSource: "bundled", description: "Look around", status: "running", lastUpdate: 1_800 },
          { id: "a", index: 1, agent: "task", agentSource: "bundled", description: "Fix the parser", status: "pending", lastUpdate: 1_801 },
        ],
      },
      { snap: "the roster, by index" },
      {
        payload: event({
          type: "subagent_lifecycle",
          payload: { id: "c", index: 3, agent: "reviewer", agentSource: "user", description: "Review", status: "started" },
        }),
      },
      { snap: "one started" },
      {
        payload: event({
          type: "subagent_progress",
          payload: {
            index: 1,
            agent: "task",
            agentSource: "bundled",
            task: "Fix the parser in src/parse.ts",
            assignment: "parser",
            progress: { id: "a", status: "running", currentToolIntent: "Reading the parser", lastIntent: "Planning", toolCount: 2 },
          },
        }),
      },
      { snap: "one reports progress" },
      {
        payload: event({
          type: "subagent_lifecycle",
          payload: { id: "a", index: 1, agent: "task", agentSource: "bundled", status: "completed", sessionFile: "/s/a.jsonl" },
        }),
      },
      { snap: "it completed, keeping what it reported" },
      {
        payload: event({
          type: "subagent_lifecycle",
          payload: { id: "b", index: 2, agent: "scout", agentSource: "bundled", status: "aborted", parentToolCallId: "t9" },
        }),
      },
      { snap: "one aborted" },
    ],
  },
  {
    name: "subagents: those that started together, and more that were not read",
    steps: [
      {
        agents: [
          works("Zoo", 0, 100_140),
          works("Ant", 1, 99_980),
          works("Bee", 2, 100_060),
          works("Reader10", 0, 150_000),
          works("reader2", 0, 150_300),
          works("Reader2.Scan", 0, 150_200),
          works("Reader", 0, 150_100),
          { ...works("Late", 0, 90_000), startedAt: 200_000 },
          { ...works("Ended", 0, 180_000), status: "completed", startedAt: 5_000 },
        ],
        unread: 340,
      },
      { snap: "by their call, then by name" },
    ],
  },
];

// The store publishes some events at the next frame (a 16 ms timer outside a browser): each mark waits past it.
const frame = () => new Promise((resolve) => setTimeout(resolve, 20));
const detailsOf = (store: ChatStore) => {
  const snapshot = store.getSnapshot();
  return { todos: snapshot.todos, goal: snapshot.goal, agents: snapshot.agents, agentsUnread: snapshot.agentsUnread };
};
const out: unknown[] = [];
let marks = 0;
for (const { name, steps } of scenarios) {
  const store = new ChatStore();
  const snaps: { name: string; details: unknown }[] = [];
  for (const step of steps) {
    if ("snap" in step) {
      await frame();
      snaps.push({ name: step.snap, details: detailsOf(store) });
    } else if ("state" in step) {
      store.setState({ thinkingLevel: undefined, queuedMessages: { steering: [], followUp: [], liveSteered: 0 }, todoPhases: step.state } as never, store.activityMark);
    } else if ("goal" in step) store.setGoal(step.goal as never);
    else if ("agents" in step) store.setAgents(step.agents as never, step.unread);
    else store.apply(step.payload as never);
  }
  marks += snaps.length;
  out.push({ name, steps, snaps, now: NOW });
}
await Bun.write(new URL("./details.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(`details.json: ${out.length} chats, ${marks} marks, from the web app's own store.`);
