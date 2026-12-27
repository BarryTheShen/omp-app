/** A chat's light entries (`lightEntry`): nothing a closed row shows is missing, and nothing else is in them. */

import { lightEntry, undrawnEntry, withAppNotice } from "@omp-app/contracts";
import type { SessionEntry, ToolResultMessage } from "@omp-app/contracts/chat";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { EntryRow } from "../vendor/collab-web/components/transcript/Transcript";
import { buildRows, drawn, groupToolRuns } from "./rows";

type Raw = Record<string, unknown>;

/** Text only an opened part shows. */
const HIDDEN = "ONLY-WHEN-OPEN";
const long = (start: string) => `${start} ${"and more of it, ".repeat(40)}${HIDDEN}`;
const deep = "src/a/very/deep/folder/".repeat(6);

const reply = (content: unknown[]): Raw => ({
  type: "message",
  id: "reply",
  parentId: "p",
  timestamp: "2026-12-22T10:00:00.000Z",
  message: {
    role: "assistant",
    content,
    usage: { input: 1, output: 2, cost: { total: 0.1 } },
    stopReason: "toolUse",
    timestamp: 1,
  },
});
const result = (name: string, details: unknown, isError: boolean, text: string): Raw => ({
  type: "message",
  id: "result",
  parentId: "reply",
  timestamp: "2026-12-22T10:00:01.000Z",
  message: {
    role: "toolResult",
    toolCallId: "call",
    toolName: name,
    content: [{ type: "text", text }],
    ...(details === undefined ? {} : { details }),
    isError,
    timestamp: 2,
  },
});

/** The transcript's row of `entry`, its cards closed. */
function row(entry: Raw, results: readonly Raw[] = []): string {
  const byCall = new Map(
    results.map((each) => [
      (each.message as ToolResultMessage).toolCallId,
      each.message as ToolResultMessage,
    ]),
  );
  return renderToStaticMarkup(
    <EntryRow entry={entry as unknown as SessionEntry} results={byCall} active={new Map()} />,
  ).replace(/ title="[^"]*"/, "");
}

const patch = [
  `${"@@"}:open ${deep}one.ts`,
  `${"@@"}:find`,
  "const a = 1;",
  `${"@@"}:rep`,
  long("const a = 2;"),
  `${"@@"}:open two.ts`,
  `${"@@"}:find`,
  "x",
  `${"@@"}:after`,
  "y",
].join("\n");
const command = (index: number) => ({
  tool: `mcp__calendar_list_events_${index}`,
  mode: "execute",
  exitCode: 0,
  args: { calendar: "work", note: long("note") },
  inner: { content: [{ type: "text", text: long("events") }] },
});

/** Each tool's step: its arguments, its result's details, whether it failed. */
const STEPS: [string, Raw, unknown?, boolean?][] = [
  ["bash", { command: long("cat a.txt |\n   grep b") }, { exitCode: 0, cwd: "/work", trace: {} }],
  ["bash", { command: long("false") }, { exitCode: 1 }, true],
  ["bash", { command: "run them" }, { toolCommands: [1, 2, 3, 4, 5].map(command) }],
  ["read", { path: `${deep}file-with-its-name-last.ts:10-20` }, { meta: long("m") }],
  ["edit", { input: patch }, { diff: `+a\n+b\n-c\n ${HIDDEN}`, perFileResults: [HIDDEN] }],
  [
    "apply_patch",
    { input: `*** Begin Patch\n*** Update File: a.ts\n${long("+x")}` },
    { diff: "+x" },
  ],
  ["edit", { path: "a.ts", input: long("no header") }, { diff: "+x" }, true],
  ["write", { path: "notes.md", content: `${"line\n".repeat(300)}${HIDDEN}` }],
  ["write", { path: "short.md", content: "one\ntwo" }],
  [
    "todo",
    {
      op: "init",
      list: ["A", "B", "C", "D"].map((name) => ({
        phase: name,
        items: [long(name)],
      })),
    },
  ],
  ["todo", { ops: [1, 2, 3, 4, 5].map((at) => ({ op: "done", task: `task ${at}` })) }],
  [
    "task",
    {
      agent: "luna",
      context: long("# Goal"),
      tasks: [1, 2, 3, 4, 5].map((at) => ({ id: `T${at}`, description: long(`Task ${at}`) })),
    },
  ],
  [
    "ask",
    { html: `<form><p>${long("Which?")}</p><h2>Later heading</h2><input name="a"></form>` },
    {
      answers: [{ question: "Which?", answer: "This" }],
    },
  ],
  ["grep", { pattern: `(${"alternative|".repeat(20)}last)`, path: "src" }, { matches: 4 }],
  ["glob", { path: "src/**/*.ts" }],
  ["web_search", { query: long("how to") }, { response: { sources: [{ url: HIDDEN }] } }],
  ["wait", { i: "Waiting" }, { jobs: [{ id: "j", output: HIDDEN }] }],
  [
    "eval",
    { language: "py", title: "Count them", code: long("print(1)") },
    { cells: [{ title: "Count them", output: long("1") }] },
  ],
  ["browser", { action: "open", url: `https://example.com/${deep}` }, { url: "https://x.test/" }],
  ["lsp", { action: "references", file: "a.ts", symbol: "thing" }],
  ["propose", { title: "my-plan" }, { planFilePath: "local://my-plan.md", title: "My plan" }],
  ["retain", { items: [1, 2, 3, 4].map((at) => ({ content: long(`fact ${at}`) })) }, { count: 4 }],
  ["unknown_tool", { first: long("one"), next: { nested: [long("two")] } }, { any: long("x") }],
];

describe("light entries", () => {
  test.each(STEPS)(
    "a closed %s step looks the same, without what only an open one shows",
    (name, args, details, failed) => {
      const whole = [
        reply([
          { type: "thinking", thinking: long("hm"), thinkingSignature: "sig" },
          { type: "text", text: "Doing it." },
          { type: "toolCall", id: "call", name, arguments: args, intent: "Doing the thing" },
        ]),
        result(name, details, failed === true, long("output")),
      ];
      const light = whole.map(lightEntry);
      expect(row(light[0] as Raw, [light[1] as Raw])).toBe(row(whole[0] as Raw, [whole[1] as Raw]));
      // A question's form stays whole: its line needs its first heading and its number of fields.
      if (name !== "ask") expect(JSON.stringify(light)).not.toContain(HIDDEN);
    },
  );

  test("a recall's line still says how many it found", () => {
    const whole = [
      reply([{ type: "toolCall", id: "call", name: "recall", arguments: { query: "x" } }]),
      result("recall", undefined, false, `Found 7 relevant memories\n${long("1.")}`),
    ];
    const light = whole.map(lightEntry);
    expect(row(whole[0] as Raw, [whole[1] as Raw])).toContain("7 found");
    expect(row(light[0] as Raw, [light[1] as Raw])).toContain("7 found");
    expect(JSON.stringify(light)).not.toContain(HIDDEN);
  });

  test("steps with nothing cut carry no mark, so opening one reads nothing", () => {
    const light = lightEntry(
      reply([{ type: "toolCall", id: "call", name: "read", arguments: { path: "a.ts" } }]),
    );
    expect(JSON.stringify(light)).not.toContain("argsCut");
    const empty = { ...result("read", undefined, false, "") };
    (empty.message as Raw).content = [];
    expect(lightEntry(empty).message).toEqual({
      role: "toolResult",
      toolCallId: "call",
      toolName: "read",
      content: [],
      timestamp: 2,
    });
  });

  test("a folded notice shows the same line, a short one is whole, and one omp hides is left out", () => {
    const notice = (content: string, display = true): Raw => ({
      type: "custom_message",
      id: "n",
      customType: "async-result",
      display,
      details: {
        jobs: [1, 2, 3, 4].map((at) => ({
          jobId: `a-job-with-a-long-name-${at}`,
          type: "bash",
          durationMs: 5,
        })),
      },
      content,
    });
    const said = notice(`<system-notice>\nBackground job j done.\n${long("out")}`);
    expect(row(lightEntry(said))).toBe(row(said));
    expect(JSON.stringify(lightEntry(said))).not.toContain(HIDDEN);
    expect(lightEntry(said)).toHaveProperty("contentCut", true);
    expect(lightEntry(notice("short"))).toEqual(notice("short"));
    expect(undrawnEntry(notice("x", false))).toBe(true);
  });

  test("a long notice of the app's keeps its heading and its line, however often it is cut", () => {
    const to =
      "The user sent this to all chats on Tuesday, 10:00 (Asia/Shanghai). Nobody waits for it.";
    const text = withAppNotice(
      "broadcast",
      `${to}\n\n  Use <b> & the new names.\n\n  ${long("So")}`,
    );
    for (const content of [text, [{ type: "text", text }]]) {
      const said: Raw = {
        type: "custom_message",
        id: "n",
        customType: "app-notice",
        display: true,
        details: { source: "broadcast" },
        content,
      };
      const light = lightEntry(said);
      expect(row(light)).toBe(row(said));
      expect(row(light)).toContain("From you to all chats");
      expect(JSON.stringify(light)).not.toContain(HIDDEN);
      expect(lightEntry(light)).toEqual(light);
    }
  });

  test("a person's message and a reply's words stay whole", () => {
    const words = "word ".repeat(5_000);
    const sent = { type: "message", id: "u", message: { role: "user", content: words } };
    expect(lightEntry(sent)).toEqual(sent);
    expect(JSON.stringify(lightEntry(reply([{ type: "text", text: words }])))).toContain(words);
  });

  test("what is left out as not drawn is what the transcript does not draw", () => {
    const message = (role: string, more: Raw = {}): Raw => ({
      type: "message",
      id: "x",
      message: { role, content: [{ type: "text", text: "hi" }], ...more },
    });
    const kinds: Raw[] = [
      message("user"),
      message("assistant"),
      message("developer"),
      message("custom", { customType: "irc:incoming", display: true }),
      message("custom", { customType: "todo-reminder", display: false }),
      { type: "custom_message", id: "x", customType: "collab-prompt", content: "hi" },
      { type: "custom_message", id: "x", customType: "skill-notice", content: "hi" },
      { type: "custom", id: "x", customType: "tool_execution_start", data: {} },
      { type: "model_usage", id: "x", usage: {} },
      { type: "compaction", id: "x", summary: "s", tokensBefore: 1 },
      { type: "branch_summary", id: "x", summary: "s" },
      { type: "model_change", id: "x", model: "m" },
      { type: "thinking_level_change", id: "x", thinkingLevel: "high" },
      { type: "label", id: "x" },
    ];
    for (const entry of kinds)
      expect([entry.type, undrawnEntry(entry)]).toEqual([
        entry.type,
        !drawn(entry as unknown as SessionEntry),
      ]);
    // A result and a `!` run show through their step and their own block.
    for (const role of ["toolResult", "bashExecution", "pythonExecution"])
      expect(undrawnEntry(message(role))).toBe(false);
  });

  test("thinking in a group of steps says where the whole of it is, also when the reply is split in rows", () => {
    const step = (id: string) => ({ type: "toolCall", id, name: "read", arguments: {} });
    const light = lightEntry(
      reply([
        { type: "text", text: "First this." },
        { type: "thinking", thinking: "one" },
        step("a"),
        { type: "thinking", thinking: "two" },
        step("b"),
        { type: "text", text: "Then that." },
        { type: "thinking", thinking: "three" },
      ]),
    );
    const rows = groupToolRuns(
      buildRows({
        entries: [light as unknown as SessionEntry],
        stream: null,
        streamDone: true,
        activeTools: new Map(),
        working: false,
        shell: null,
        notices: [],
        hasOlder: false,
      }),
    );
    const group = rows.find((each) => each.kind === "toolgroup");
    const thoughts = group?.kind === "toolgroup" ? group.items : [];
    expect(thoughts.flatMap((item) => (item.kind === "thinking" ? [item.cutFrom] : []))).toEqual([
      { entryId: "reply", part: 1 },
      { entryId: "reply", part: 3 },
    ]);
    // The last row holds the reply's sixth and seventh parts: its thinking is still the file's seventh.
    const last = rows.at(-1);
    const parts = last?.kind === "entry" ? (last.entry as unknown as Raw) : {};
    expect((parts.message as { content: unknown[] }).content.at(-1)).toMatchObject({ part: 6 });
  });
});
