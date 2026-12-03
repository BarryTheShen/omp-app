/**
 * Writes `rows.json`: chats (session entries, and the live state of a turn) and the transcript rows the web app draws
 * for them, made by its own code (`apps/ui/src/chat/rows.ts`: `buildRows`, then `groupToolRuns`, then
 * `workingInGroup`), each row in a plain shape (`shape`). The desktop app's Rust rows (`src/rows.rs`) are held to
 * them by `tests/rows.rs`, so the two apps show the same rows, groups and keys for the same chat.
 *
 *   bun apps/qt/core/tests/fixtures/rows.ts
 */
import type { SessionEntry } from "@oh-my-pi/pi-wire";
import {
  buildRows,
  groupToolRuns,
  type TranscriptRow,
  workingInGroup,
} from "../../../../ui/src/chat/rows";
import type { ActiveTool } from "../../../../ui/src/vendor/collab-web/lib/types";

const T = 1_790_000_000_000;
let clock = T;
const at = () => (clock += 1000);

const msg = (id: string, message: Record<string, unknown>): SessionEntry =>
  ({
    type: "message",
    id,
    parentId: null,
    timestamp: new Date(T).toISOString(),
    message,
  }) as unknown as SessionEntry;
const other = (id: string, value: Record<string, unknown>): SessionEntry =>
  ({ id, parentId: null, timestamp: new Date(T).toISOString(), ...value }) as unknown as SessionEntry;

const user = (id: string, text: string) =>
  msg(id, { role: "user", content: [{ type: "text", text }], timestamp: at() });
const reply = (id: string, content: unknown[], extra: Record<string, unknown> = {}) =>
  msg(id, { role: "assistant", content, stopReason: "stop", timestamp: at(), ...extra });
const text = (value: string) => ({ type: "text", text: value });
const think = (value: string) => ({ type: "thinking", thinking: value });
const call = (id: string, name: string, intent?: string) => ({
  type: "toolCall",
  id,
  name,
  arguments: { path: `${id}.ts` },
  ...(intent === undefined ? {} : { intent }),
});
const result = (id: string, callId: string) =>
  msg(id, {
    role: "toolResult",
    toolCallId: callId,
    toolName: "read",
    content: [{ type: "text", text: "ok" }],
    isError: false,
    timestamp: at(),
  });
const active = (id: string, name = "bash"): ActiveTool => ({
  toolCallId: id,
  toolName: name,
  args: { command: "ls" },
  startedAt: T,
});

interface Live {
  readonly stream?: Record<string, unknown> | null;
  readonly streamDone?: boolean;
  readonly activeTools?: ActiveTool[];
  readonly working?: boolean;
  readonly shell?: { method: "bash" | "python"; input: string; excludeFromContext: boolean } | null;
  readonly notices?: { id: number; text: string; level: "info" }[];
  readonly hasOlder?: boolean;
}

const cases: { name: string; entries: SessionEntry[]; live?: Live }[] = [];
const add = (name: string, entries: SessionEntry[], live: Live = {}) =>
  cases.push({ name, entries, live });

add("a question and a plain answer", [user("u1", "Why?"), reply("a1", [text("Because.")])]);
add("two calls in a reply are one group, the answer after them a row of its own", [
  user("u1", "Look"),
  reply("a1", [call("c1", "read"), call("c2", "read"), text("Found it.")]),
  result("r1", "c1"),
  result("r2", "c2"),
]);
add("a lead-in and thinking go in the group; the reply's last text stays out", [
  user("u1", "Go"),
  reply("a1", [
    text("Checking the queue:"),
    call("c1", "read", "Reading the queue"),
    think("Next the log."),
    call("c2", "grep"),
    text("The queue is empty."),
  ]),
  result("r1", "c1"),
  result("r2", "c2"),
]);
add("one call is no group", [user("u1", "Go"), reply("a1", [call("c1", "read"), text("Done.")])]);
add("a run crosses replies", [
  user("u1", "Go"),
  reply("a1", [call("c1", "read")]),
  result("r1", "c1"),
  reply("a2", [think("Then this."), call("c2", "read")]),
  result("r2", "c2"),
  reply("a3", [text("All read.")]),
]);
add("a failure with words, then a failure with none, the last word", [
  user("u1", "Go"),
  reply("a1", [text("Partly")], { stopReason: "error", errorMessage: "Overloaded" }),
  user("u2", "Again"),
  reply("a2", [], { stopReason: "error", errorMessage: "  " }),
]);
add("a failure followed by a message is not the last word", [
  user("u1", "Go"),
  reply("a1", [], { stopReason: "error", errorMessage: "Overloaded" }),
  user("u2", "Again"),
]);
add("a stopped reply stays whole and breaks a run", [
  user("u1", "Go"),
  reply("a1", [call("c1", "read")]),
  reply("a2", [call("c2", "read")], { stopReason: "aborted" }),
  reply("a3", [call("c3", "read")]),
]);
add("a reply stopped silently with nothing in it draws nothing", [
  user("u1", "Plan"),
  reply("a1", [], { stopReason: "aborted", errorMessage: "__omp.silent_abort__" }),
  reply("a2", [], { stopReason: "aborted", errorId: 0x0200_0000 }),
  reply("a3", [], { stopReason: "aborted", errorMessage: "Stopped" }),
]);
add("! and $ runs", [
  msg("b1", {
    role: "bashExecution",
    command: "ls",
    output: "a\nb",
    exitCode: 0,
    timestamp: at(),
  }),
  msg("p1", {
    role: "pythonExecution",
    code: "1+1",
    output: "2",
    cancelled: true,
    truncated: true,
    excludeFromContext: true,
    timestamp: at(),
  }),
]);
add("the starting model and level are not changes; later ones are", [
  other("m0", { type: "model_change", provider: "p", modelId: "a" }),
  other("t0", { type: "thinking_level_change", thinkingLevel: "high" }),
  user("u1", "Hi"),
  other("m1", { type: "model_change", provider: "p", modelId: "b" }),
  other("t1", { type: "thinking_level_change", thinkingLevel: "low" }),
]);
add(
  "older entries above: a change at the top is drawn",
  [other("m0", { type: "model_change", provider: "p", modelId: "a" }), user("u1", "Hi")],
  { hasOlder: true },
);
add("compaction, summaries and custom messages", [
  other("k1", { type: "compaction", summary: "Earlier", firstKeptEntryId: "u1", tokensBefore: 9 }),
  other("s1", { type: "branch_summary", fromId: "x", summary: "Branch" }),
  other("x1", { type: "custom_message", customType: "collab-prompt", content: "Hi", display: false }),
  other("x2", { type: "custom_message", customType: "other", content: "Hidden", display: false }),
  other("x3", { type: "custom_message", customType: "other", content: "Shown", display: true }),
  msg("j1", { role: "custom", customType: "job", content: "done", display: true, timestamp: at() }),
  msg("j2", { role: "custom", customType: "job", content: "quiet", display: false, timestamp: at() }),
  other("l1", { type: "label", targetId: "u1", label: "x" }),
]);
const same = at();
add("two messages of one role and time get keys of their own", [
  msg("u1", { role: "user", content: [text("a")], timestamp: same }),
  msg("u2", { role: "user", content: [text("b")], timestamp: same }),
  msg("u3", { role: "user", content: [text("c")] }),
]);
add("blank text neither breaks a run nor gets a row", [
  user("u1", "Go"),
  reply("a1", [call("c1", "read"), text("  "), call("c2", "read")]),
]);
add("a message between calls splits the run; the second half gets a key of its own", [
  user("u1", "Go"),
  reply("a1", [call("c1", "read"), call("c2", "read")]),
  user("u2", "and"),
  reply("a2", [call("c1", "read"), call("c3", "read")]),
]);
add(
  "a reply being written with running tools: one group, busy at the end",
  [user("u1", "Go"), reply("a1", [call("c1", "read")]), result("r1", "c1")],
  {
    stream: {
      role: "assistant",
      content: [think("More"), call("c2", "read"), text("Results:")],
      timestamp: at(),
    },
    streamDone: false,
    activeTools: [active("c1"), active("c2"), active("c9", "grep")],
    working: true,
  },
);
add("thinking… under a group last in the chat: the group shows it", [
  user("u1", "Go"),
  reply("a1", [call("c1", "read"), call("c2", "read")]),
], { working: true });
add(
  "a running ! and notices come last",
  [user("u1", "Go"), reply("a1", [text("Ok.")])],
  {
    shell: { method: "bash", input: "make", excludeFromContext: false },
    notices: [{ id: 3, text: "Saved", level: "info" }],
  },
);

/** A row in a plain shape: what the list draws and under what key, without the objects behind it. */
function shape(row: TranscriptRow): Record<string, unknown> {
  switch (row.kind) {
    case "entry": {
      const message = row.entry.type === "message" ? (row.entry.message as { role: string; content?: unknown }) : null;
      return {
        kind: "entry",
        key: row.key,
        id: row.entry.id,
        type: row.entry.type,
        ...(message?.role === "assistant"
          ? { blocks: (message.content as { type: string }[]).map((block) => block.type) }
          : {}),
      };
    }
    case "failure":
      return { kind: "failure", key: row.key, error: row.error, latest: row.latest };
    case "stream":
      return {
        kind: "stream",
        key: row.key,
        pending: row.pending,
        blocks: row.message.content.map((block) => block.type),
      };
    case "tools":
      return { kind: "tools", key: row.key, first: row.first, tools: row.tools.map((tool) => tool.toolCallId) };
    case "working":
      return { kind: "working", key: row.key };
    case "shell":
      return { kind: "shell", key: row.key, ...row.run, exitCode: row.run.exitCode ?? null };
    case "notice":
      return { kind: "notice", key: row.key, id: row.notice.id };
    case "toolgroup":
      return {
        kind: "toolgroup",
        key: row.key,
        busy: row.busy === true,
        items: row.items.map((item) =>
          item.kind === "call"
            ? { kind: "call", id: item.id, name: item.name, intent: item.intent ?? null, pending: item.pending }
            : item.kind === "thinking"
              ? { kind: "thinking", key: item.key, redacted: item.redacted }
              : { kind: "lead", key: item.key, text: item.text },
        ),
      };
  }
}

const out = cases.map(({ name, entries, live = {} }) => {
  const input = {
    entries,
    stream: live.stream ?? null,
    streamDone: live.streamDone ?? false,
    activeTools: live.activeTools ?? [],
    working: live.working ?? false,
    shell: live.shell ?? null,
    notices: live.notices ?? [],
    hasOlder: live.hasOlder ?? false,
  };
  const rows = workingInGroup(
    groupToolRuns(
      buildRows({
        ...input,
        stream: input.stream as never,
        activeTools: new Map(input.activeTools.map((tool) => [tool.toolCallId, tool])),
        notices: input.notices as never,
      }),
    ),
  );
  return { name, input, rows: rows.map(shape) };
});
await Bun.write(new URL("./rows.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(`rows.json: ${out.length} chats, ${out.reduce((n, one) => n + one.rows.length, 0)} rows, from the web app's own code.`);
