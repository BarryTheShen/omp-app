/**
 * Writes `events.json`: chats opened on a window of their file and then followed by the server's events (a turn with
 * thinking, tool calls and their results, a replay of what the window holds already, the chat's omp exiting mid-turn,
 * `!` runs, notices, a background job's reports, a retried tool batch), and the rows the web app shows at each mark,
 * made by its own `ChatStore` (`apps/ui/src/chat/store.ts`) and rows code. `tests/chat.rs` holds the desktop app's
 * `ChatState` to them.
 *
 *   bun apps/qt/core/tests/fixtures/events.ts
 */
import type { SessionEntry } from "@oh-my-pi/pi-wire";
import { buildRows, groupToolRuns, type TranscriptRow, workingInGroup } from "../../../../ui/src/chat/rows";
import { ChatStore } from "../../../../ui/src/chat/store";
import { shapeRow } from "./shape";

const NOW = 1_795_000_000_000;
Date.now = () => NOW;

const T = 1_790_000_000_000;
const entry = (id: string, message: Record<string, unknown>): SessionEntry =>
  ({ type: "message", id, parentId: null, timestamp: new Date(T).toISOString(), message }) as unknown as SessionEntry;
const user = (text: string, timestamp: number) => ({ role: "user", content: [{ type: "text", text }], timestamp });
const reply = (content: unknown[], timestamp: number, extra: Record<string, unknown> = {}) => ({
  role: "assistant",
  content,
  stopReason: "stop",
  timestamp,
  ...extra,
});
const call = (id: string) => ({ type: "toolCall", id, name: "read", arguments: { path: `${id}.ts` } });
const result = (callId: string, timestamp: number) => ({
  role: "toolResult",
  toolCallId: callId,
  toolName: "read",
  content: [{ type: "text", text: "ok" }],
  isError: false,
  timestamp,
});
const event = (value: Record<string, unknown>) => ({ kind: "event", event: value });
/** A `message_update` in the delta form: the increment alone, as the server sends it to a viewer that asked for deltas. */
const delta = (messageId: string, assistantMessageEvent: Record<string, unknown>) => ({
  type: "message_update",
  messageId,
  message: { role: "assistant" },
  assistantMessageEvent,
});

type Step = { readonly payload: Record<string, unknown> } | { readonly snap: string };

const scenarios: { name: string; window: SessionEntry[]; hasOlder: boolean; steps: Step[] }[] = [
  {
    name: "a turn with thinking, two calls and an answer",
    window: [entry("u1", user("Hi", T + 1)), entry("a1", reply([{ type: "text", text: "Hello." }], T + 2))],
    hasOlder: false,
    steps: [
      { payload: event({ type: "agent_start" }) },
      { payload: event({ type: "message_start", message: user("Look", T + 10) }) },
      { payload: event({ type: "message_end", message: user("Look", T + 10), messageId: "m1" }) },
      { snap: "sent, working" },
      { payload: event({ type: "message_start", message: reply([], T + 11) }) },
      {
        payload: event({
          type: "message_update",
          message: reply([{ type: "thinking", thinking: "First" }], T + 11),
        }),
      },
      { snap: "thinking" },
      {
        payload: event({
          type: "message_update",
          message: reply([{ type: "thinking", thinking: "First" }, call("c1"), call("c2")], T + 11),
        }),
      },
      { payload: event({ type: "message_end", message: reply([{ type: "thinking", thinking: "First" }, call("c1"), call("c2")], T + 11), messageId: "m2" }) },
      { payload: event({ type: "tool_execution_start", toolCallId: "c1", toolName: "read", args: { path: "c1.ts" } }) },
      { payload: event({ type: "tool_execution_start", toolCallId: "c2", toolName: "read", args: { path: "c2.ts" }, intent: "Reading" }) },
      { snap: "two calls running" },
      { payload: event({ type: "tool_execution_end", toolCallId: "c1", toolName: "read", result: {}, isError: false }) },
      { payload: event({ type: "message_end", message: result("c1", T + 12), messageId: "m3" }) },
      { payload: event({ type: "tool_execution_end", toolCallId: "c2", toolName: "read", result: {}, isError: false }) },
      { payload: event({ type: "message_end", message: result("c2", T + 13), messageId: "m4" }) },
      { payload: event({ type: "message_start", message: reply([], T + 14) }) },
      { payload: event({ type: "message_update", message: reply([{ type: "text", text: "Both " }], T + 14) }) },
      { snap: "answer being written" },
      { payload: event({ type: "message_end", message: reply([{ type: "text", text: "Both read." }], T + 14), messageId: "m5" }) },
      { payload: event({ type: "agent_end" }) },
      { snap: "turn ended" },
    ],
  },
  {
    // The `delta` form of `message_update` (`messageUpdates: "delta"`): each update carries only its increment, which the
    // reply so far takes (the web app's `applyDelta`).
    name: "a reply streamed in increments: thinking, text and a tool call",
    window: [entry("u1", user("Hi", T + 1))],
    hasOlder: false,
    steps: [
      { payload: event({ type: "agent_start" }) },
      { payload: event({ type: "message_start", message: reply([], T + 20), messageId: "d1" }) },
      { payload: event(delta("d1", { type: "start" })) },
      { payload: event(delta("d1", { type: "thinking_start", contentIndex: 0 })) },
      { payload: event(delta("d1", { type: "thinking_delta", contentIndex: 0, delta: "Look at " })) },
      { payload: event(delta("d1", { type: "thinking_delta", contentIndex: 0, delta: "the file" })) },
      { snap: "thinking in increments" },
      { payload: event(delta("d1", { type: "thinking_end", contentIndex: 0, content: "Look at the file." })) },
      { payload: event(delta("d1", { type: "text_start", contentIndex: 1 })) },
      { payload: event(delta("d1", { type: "text_delta", contentIndex: 1, delta: "Reading " })) },
      { payload: event(delta("d1", { type: "text_delta", contentIndex: 1, delta: "it now" })) },
      { snap: "text in increments" },
      { payload: event(delta("d1", { type: "text_end", contentIndex: 1, content: "Reading it now." })) },
      { payload: event(delta("d1", { type: "toolcall_start", contentIndex: 2 })) },
      { payload: event(delta("d1", { type: "toolcall_delta", contentIndex: 2, delta: '{"path":' })) },
      { snap: "a call being written" },
      { payload: event(delta("d1", { type: "toolcall_end", contentIndex: 2, toolCall: call("c7") })) },
      { snap: "the call written" },
      {
        payload: event({
          type: "message_end",
          messageId: "d1",
          message: reply([{ type: "thinking", thinking: "Look at the file." }, { type: "text", text: "Reading it now." }, call("c7")], T + 20),
        }),
      },
      { snap: "the reply ended" },
    ],
  },
  {
    name: "a replay of messages the window holds adds nothing",
    window: [entry("u1", user("Hi", T + 1)), entry("a1", reply([{ type: "text", text: "Hello." }], T + 2))],
    hasOlder: false,
    steps: [
      { payload: event({ type: "message_end", message: user("Hi", T + 1), messageId: "r1" }) },
      { payload: event({ type: "message_end", message: reply([{ type: "text", text: "Hello." }], T + 2), messageId: "r2" }) },
      { snap: "replayed" },
    ],
  },
  {
    name: "a replay from before the window waits for the older windows",
    window: [entry("u5", user("Later", T + 50))],
    hasOlder: true,
    steps: [
      { payload: event({ type: "message_end", message: user("Earlier", T + 5), messageId: "r1" }) },
      { snap: "older message not added" },
    ],
  },
  {
    name: "the chat's omp exits mid-turn",
    window: [entry("u1", user("Go", T + 1))],
    hasOlder: false,
    steps: [
      { payload: event({ type: "agent_start" }) },
      { payload: event({ type: "tool_execution_start", toolCallId: "c9", toolName: "bash", args: { command: "make" } }) },
      { snap: "a tool runs" },
      { payload: { kind: "process", status: "exited" } },
      { snap: "exited" },
    ],
  },
  {
    name: "! runs: one running, then its result; one the file has already",
    window: [
      entry("b0", {
        role: "bashExecution",
        command: "ls",
        output: "a",
        exitCode: 0,
        timestamp: T + 20,
      }),
    ],
    hasOlder: false,
    steps: [
      { payload: { kind: "shell", status: "running", method: "bash", input: "make", startedAt: T + 30 } },
      { snap: "running" },
      {
        payload: {
          kind: "shell",
          status: "ended",
          method: "bash",
          input: "make",
          startedAt: T + 30,
          result: { output: "built", exitCode: 0, cancelled: false, truncated: false },
        },
      },
      {
        payload: {
          kind: "shell",
          status: "ended",
          method: "bash",
          input: "ls",
          startedAt: T + 10,
          result: { output: "a", exitCode: 0, cancelled: false, truncated: false },
        },
      },
      { snap: "ended" },
    ],
  },
  {
    name: "command output and an error notice stay as rows; other notices are toasts",
    window: [entry("u1", user("Go", T + 1))],
    hasOlder: false,
    steps: [
      { payload: event({ type: "command_output", text: "Compacted." }) },
      { payload: event({ type: "notice", level: "error", source: "session", message: "Could not save" }) },
      { payload: event({ type: "notice", level: "info", message: "Saved" }) },
      { payload: event({ type: "ui_notify", message: "Hello", notifyType: "info" }) },
      { snap: "notices" },
    ],
  },
  {
    name: "a background job's report goes to its call, not a running tool",
    window: [entry("u1", user("Go", T + 1)), entry("a1", reply([call("c1")], T + 2)), entry("r1", result("c1", T + 3))],
    hasOlder: false,
    steps: [
      { payload: event({ type: "agent_start" }) },
      {
        payload: event({
          type: "tool_execution_update",
          toolCallId: "c1",
          toolName: "bash",
          args: {},
          partialResult: { content: [], details: { async: { state: "running" } } },
        }),
      },
      {
        payload: event({
          type: "tool_execution_update",
          toolCallId: "c7",
          toolName: "grep",
          args: { pattern: "x" },
          partialResult: { content: [] },
        }),
      },
      { snap: "job report and a running grep" },
    ],
  },
  {
    name: "a retried tool batch drops the failed results and the stop after them",
    window: [
      entry("u1", user("Go", T + 1)),
      entry("a1", reply([call("c1"), call("c2")], T + 2)),
      entry("r1", { ...result("c1", T + 3), isError: true }),
      entry("r2", { ...result("c2", T + 4), isError: true }),
      entry("a2", reply([], T + 5, { stopReason: "aborted" })),
    ],
    hasOlder: false,
    steps: [
      { snap: "before the retry" },
      { payload: event({ type: "agent_start", resumedToolCallIds: ["c1", "c2"] }) },
      { snap: "retrying" },
    ],
  },
  {
    name: "what omp is doing: its steps, retries, compaction, a pause, status lines and a turn that goes on",
    window: [entry("u1", user("Go", T + 1))],
    hasOlder: false,
    steps: [
      { snap: "idle" },
      { payload: event({ type: "agent_start" }) },
      { snap: "working" },
      { payload: event({ type: "message_start", message: reply([], T + 2) }) },
      { payload: event({ type: "message_update", message: reply([{ type: "thinking", thinking: "Hm" }], T + 2) }) },
      { snap: "thinking" },
      {
        payload: event({
          type: "message_update",
          message: reply([{ type: "thinking", thinking: "Hm" }, { type: "text", text: "So" }], T + 2),
        }),
      },
      { snap: "writing" },
      {
        payload: event({
          type: "tool_execution_start",
          toolCallId: "c1",
          toolName: "bash",
          args: {},
          intent: "Running the tests",
        }),
      },
      { snap: "a tool with its intent" },
      { payload: event({ type: "tool_execution_start", toolCallId: "c2", toolName: "read", args: {} }) },
      { snap: "the newest tool, without an intent" },
      { payload: event({ type: "tool_execution_end", toolCallId: "c1", toolName: "bash", result: {}, isError: false }) },
      { payload: event({ type: "tool_execution_end", toolCallId: "c2", toolName: "read", result: {}, isError: false }) },
      {
        payload: event({ type: "auto_retry_start", attempt: 2, maxAttempts: 3, delayMs: 1000, errorMessage: "busy" }),
      },
      { snap: "retrying" },
      { payload: event({ type: "auto_retry_end", success: true, attempt: 2 }) },
      { payload: event({ type: "auto_compaction_start", reason: "threshold" }) },
      { snap: "compacting" },
      { payload: event({ type: "auto_compaction_end", aborted: false, willRetry: false }) },
      { payload: event({ type: "ui_notify", message: "Model switched", notifyType: "success" }) },
      { snap: "a toast" },
      { payload: event({ type: "notice", level: "warning", message: "Too long for a toast. ".repeat(10) }) },
      { payload: event({ type: "notice", level: "info", source: "mcp", message: "Mounted:\nread\nwrite" }) },
      { snap: "long status lines become rows; the toast stays" },
      { payload: event({ type: "notice", level: "warning", message: "Rate limited" }) },
      { snap: "a newer toast takes its place" },
      { payload: event({ type: "pause_changed", pausedAt: NOW - 7000 }) },
      { snap: "paused" },
      { payload: event({ type: "pause_changed", pausedAt: null }) },
      { payload: event({ type: "agent_end", messages: [], isTerminal: false }) },
      { snap: "the turn goes on by itself" },
      { payload: event({ type: "agent_start" }) },
      { payload: event({ type: "agent_end", messages: [] }) },
      { snap: "ended" },
      { payload: event({ type: "auto_compaction_start", reason: "threshold" }) },
      { snap: "compacting while idle" },
    ],
  },
];

const rowsOf = (store: ChatStore): TranscriptRow[] => [
  ...workingInGroup(groupToolRuns(buildRows(store.getSnapshot()))),
];

// A mark is what the screen shows: the store publishes some events (a reply's update, a tool's) at the next frame, so
// each mark waits past it (the store's frame is a 16 ms timer outside a browser).
const frame = () => new Promise((resolve) => setTimeout(resolve, 20));
// What the line above the box and the toast show: the step and its start, the pause, whether the turn goes on, the toast.
const statusOf = (store: ChatStore) => {
  const snapshot = store.getSnapshot();
  return {
    activity: snapshot.activity === null ? null : { label: snapshot.activity.label, since: snapshot.activity.since },
    pausedAt: snapshot.pausedAt,
    continuing: snapshot.continuing,
    toast: snapshot.toast === null ? null : { text: snapshot.toast.text, tone: snapshot.toast.tone },
  };
};
const out: unknown[] = [];
let marks = 0;
for (const { name, window, hasOlder, steps } of scenarios) {
  const store = new ChatStore();
  store.setWindow(window, hasOlder);
  const snaps: { name: string; rows: unknown[]; status: unknown }[] = [];
  for (const step of steps) {
    if ("snap" in step) {
      await frame();
      snaps.push({ name: step.snap, rows: rowsOf(store).map(shapeRow), status: statusOf(store) });
    } else store.apply(step.payload as never);
  }
  marks += snaps.length;
  out.push({ name, window, hasOlder, steps, snaps, now: NOW });
}
await Bun.write(new URL("./events.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(`events.json: ${out.length} chats, ${marks} marks, from the web app's own store.`);
