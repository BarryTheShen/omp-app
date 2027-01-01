import type { AssistantMessage, SessionEntry } from "@omp-app/contracts/chat";
import { noModelWords, signedOutWords, usedUpWords } from "@omp-app/contracts/chat-host";
import { describe, expect, test } from "vitest";
import { atMoment } from "../clock";
import type { ActiveTool } from "../vendor/collab-web/lib/types";
import { buildRows, groupToolRuns, leadTitle, type TranscriptRow, workingInGroup } from "./rows";

const T = 1_790_000_000_000;

function message(id: string, value: Record<string, unknown>): SessionEntry {
  return {
    type: "message",
    id,
    parentId: null,
    timestamp: new Date(T).toISOString(),
    message: value,
  } as unknown as SessionEntry;
}

const idle = {
  stream: null,
  streamDone: false,
  activeTools: new Map<string, ActiveTool>(),
  working: false,
  shell: null,
  notices: [],
  hasOlder: false,
};

function entry(id: string, value: Record<string, unknown>): SessionEntry {
  return {
    id,
    parentId: null,
    timestamp: new Date(T).toISOString(),
    ...value,
  } as unknown as SessionEntry;
}

describe("buildRows", () => {
  test("a message keeps its row when the file's copy, under omp's own id, replaces the live one", () => {
    const text = { role: "assistant", content: [{ type: "text", text: "Done." }], timestamp: T };
    const live = buildRows({ ...idle, entries: [message("live-msg-1", text)] });
    const fromFile = buildRows({ ...idle, entries: [message("a1b2c3d4", text)] });
    expect(live.map((row) => row.key)).toEqual(fromFile.map((row) => row.key));
  });

  test("the model and thinking level a chat starts with are not drawn; a later change is", () => {
    const entries = [
      entry("m0", { type: "model_change", provider: "fake", modelId: "fake-model" }),
      entry("t0", { type: "thinking_level_change", thinkingLevel: "high" }),
      message("u1", { role: "user", content: "hi", timestamp: T }),
      entry("m1", { type: "model_change", provider: "fake", modelId: "other" }),
    ];
    expect(buildRows({ ...idle, entries }).map((row) => row.key)).toEqual(
      buildRows({ ...idle, entries: entries.slice(2) }).map((row) => row.key),
    );
    expect(buildRows({ ...idle, entries }).filter((row) => row.kind === "entry")).toHaveLength(2);
    // A window that does not reach the chat's start may begin with a real change.
    expect(
      buildRows({ ...idle, hasOlder: true, entries: entries.slice(0, 1) }).map((row) => row.kind),
    ).toEqual(["entry"]);
  });

  test("what a command printed before the first message stays above it", () => {
    const entries = [
      entry("m0", { type: "model_change", provider: "fake", modelId: "fake-model" }),
      message("u1", { role: "user", content: "hi", timestamp: T }),
    ];
    const notices = [{ id: 1, text: "Session: 0 messages", after: "m0", level: "output" as const }];
    expect(buildRows({ ...idle, entries, notices }).map((row) => row.kind)).toEqual([
      "notice",
      "entry",
    ]);
  });

  test("what was chosen meanwhile stands below what was on the screen by then, live and read from the file", () => {
    const at = (time: number, value: Record<string, unknown> = {}): SessionEntry =>
      entry(`c${time}`, {
        type: "thinking_level_change",
        thinkingLevel: "high",
        timestamp: new Date(T + time).toISOString(),
        ...value,
      });
    const user = (id: string, time: number) =>
      message(id, { role: "user", content: id, timestamp: T + time });
    const words = [{ type: "text", text: "Long." }];
    const reply = { role: "assistant", content: words, timestamp: T + 10 } as AssistantMessage;
    const keys = (entries: SessionEntry[], more: object = {}) =>
      buildRows({ ...idle, entries, ...more }).map(({ key }) => key);
    const first = user("u1", 0);
    const [said, answer] = [`m:user:${T}`, `m:assistant:${T + 10}`];

    // Chosen as the reply was written: the file has the choice first.
    const written = [first, at(20), message("a1", reply as never)];
    expect(keys([first, at(20)], { stream: reply, working: true })).toEqual([said, answer, "c20"]);
    expect(keys(written)).toEqual([said, answer, "c20"]);
    expect(keys([...written, user("u2", 30)])).toEqual([said, answer, "c20", `m:user:${T + 30}`]);
    // Chosen before the reply began.
    expect(keys([first, at(5), message("a1", reply as never)])).toEqual([said, "c5", answer]);
    // One said at 15 that waited for the reply's end came in after it.
    expect(keys([...written, user("u2", 15)])).toEqual([said, answer, "c20", `m:user:${T + 15}`]);
    // omp picked the level for the message itself.
    expect(keys([first, at(40, { configured: "auto" }), user("u2", 35)])).toEqual([
      said,
      `m:user:${T + 35}`,
      "c40",
    ]);
  });

  test("a message omp shows (a background job's notice) gets its row from the live stream; one it hides does not", () => {
    const notice = (display: boolean) =>
      message("live-msg-9", {
        role: "custom",
        customType: "async-result",
        display,
        content:
          "<system-notice>\nBackground job bg_1 has completed.\nquick-done\n</system-notice>",
        details: { jobs: [{ jobId: "bg_1", type: "bash", status: "completed" }] },
        timestamp: T,
      });
    const drawn = (entries: SessionEntry[]) =>
      buildRows({ ...idle, entries }).filter((row) => row.kind === "entry");
    expect(drawn([notice(true)])).toHaveLength(1);
    expect(drawn([notice(false)])).toHaveLength(0);
  });

  test("tool results show inside their call's card, not as rows of their own", () => {
    const rows = buildRows({
      ...idle,
      entries: [
        message("u", { role: "user", content: "list files", timestamp: T }),
        message("a", {
          role: "assistant",
          content: [{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "ls" } }],
          timestamp: T + 1,
        }),
        message("r", {
          role: "toolResult",
          toolCallId: "call-1",
          toolName: "bash",
          content: [],
          timestamp: T + 2,
        }),
      ],
    });
    expect(rows.map((row) => (row.kind === "entry" ? row.entry.id : row.kind))).toEqual(["u", "a"]);
  });

  test("a running tool that no message holds yet gets a row; one already in a message does not", () => {
    const tool = (toolCallId: string): ActiveTool => ({
      toolCallId,
      toolName: "bash",
      args: {},
      startedAt: T,
    });
    const rows = buildRows({
      ...idle,
      working: true,
      activeTools: new Map([
        ["call-1", tool("call-1")],
        ["call-2", tool("call-2")],
      ]),
      entries: [
        message("a", {
          role: "assistant",
          content: [{ type: "toolCall", id: "call-1", name: "bash", arguments: {} }],
          timestamp: T,
        }),
      ],
    });
    const tools = rows.find((row) => row.kind === "tools");
    expect(tools?.kind === "tools" ? tools.tools.map((item) => item.toolCallId) : []).toEqual([
      "call-2",
    ]);
  });

  test("while omp works with nothing to show yet, the last row says it is thinking", () => {
    const rows = buildRows({ ...idle, working: true, entries: [] });
    expect(rows.map((row) => row.kind)).toEqual(["working"]);
  });

  test("under a reply that ended or was stopped nothing says omp thinks, though it has not said yet that it rests", () => {
    const kinds = (stopReason: string, more: SessionEntry[] = []) =>
      buildRows({
        ...idle,
        working: true,
        entries: [
          message("a", {
            role: "assistant",
            content: [{ type: "text", text: "Done." }],
            stopReason,
            timestamp: T,
          }),
          ...more,
        ],
      }).map((row) => row.kind);
    expect(kinds("stop")).toEqual(["entry"]);
    expect(kinds("aborted")).toEqual(["entry"]);
    expect(kinds("toolUse")).toEqual(["entry", "working"]);
    // A message that waited goes in: omp thinks about that one.
    const next = message("u", { role: "user", content: "and now?", timestamp: T + 1 });
    expect(kinds("stop", [next])).toEqual(["entry", "entry", "working"]);
  });

  test("a reply that has begun without a word yet leaves thinking… standing", () => {
    const kinds = (content: unknown[]) =>
      buildRows({
        ...idle,
        working: true,
        entries: [],
        stream: { role: "assistant", content, timestamp: T } as never,
      }).map((row) => row.kind);
    expect(kinds([])).toEqual(["working"]);
    expect(kinds([{ type: "thinking", thinking: "" }])).toEqual(["working"]);
    expect(kinds([{ type: "thinking", thinking: "Hm" }])).toEqual(["stream"]);
  });

  test("a failed request is one failure row; only the chat's last one can be retried", () => {
    const failed = (id: string, at: number, error: string) =>
      message(id, {
        role: "assistant",
        content: [],
        stopReason: "error",
        errorMessage: error,
        timestamp: at,
      });
    const entries = [
      message("u1", { role: "user", content: "first", timestamp: T }),
      failed("a1", T + 1, "401 Invalid API key"),
      message("u2", { role: "user", content: "second", timestamp: T + 2 }),
      failed("a2", T + 3, "503 Overloaded"),
    ];
    const rows = buildRows({ ...idle, entries });
    expect(
      rows.map((row) =>
        row.kind === "failure"
          ? `failure ${row.error} ${row.latest}`
          : row.kind === "entry"
            ? row.entry.id
            : row.kind,
      ),
    ).toEqual(["u1", "failure 401 Invalid API key false", "u2", "failure 503 Overloaded true"]);

    // While omp works again (a retry), the failure is no longer the last word.
    const retrying = buildRows({ ...idle, working: true, entries });
    expect(retrying.some((row) => row.kind === "failure" && row.latest)).toBe(false);
  });

  test("Retry is no message of the person's: only the reply that is written again shows", () => {
    const failed = {
      role: "assistant",
      content: [],
      stopReason: "error",
      errorMessage: "No.",
      timestamp: T,
    };
    const entries = [
      message("u1", { role: "user", content: "Go", timestamp: T - 1 }),
      message("a1", failed),
      message("live-pending-1", { role: "user", content: "/retry", timestamp: T + 1 }),
    ];
    const rows = buildRows({ ...idle, entries, working: true });
    expect(rows.map((row) => row.kind)).toEqual(["entry", "failure", "working"]);
    expect(rows.some((row) => row.kind === "failure" && row.latest)).toBe(false);
  });

  test("a reply that failed after it had begun keeps what it said, then shows the failure", () => {
    const rows = buildRows({
      ...idle,
      entries: [
        message("a", {
          role: "assistant",
          content: [{ type: "text", text: "A partial answer." }],
          stopReason: "error",
          errorMessage: "",
          timestamp: T,
        }),
      ],
    });
    expect(rows.map((row) => (row.kind === "failure" ? `failure ${row.error}` : row.kind))).toEqual(
      ["entry", "failure The request failed."],
    );
  });

  test("when a used-up limit opens again is said as the app says times, not as the server wrote it", () => {
    const at = new Date(2026, 0, 2, 13, 0).getTime();
    const wait = 64 * 60_000;
    const rows = buildRows({
      ...idle,
      entries: [
        message("a", {
          role: "assistant",
          content: [],
          stopReason: "error",
          errorMessage: usedUpWords("Claude", wait, at),
          timestamp: at,
        }),
      ],
    });
    expect(rows[0]).toMatchObject({
      error: `The limit of your Claude account is used up. It opens again ${atMoment(at + wait)}.`,
    });
  });

  test("a request that fails again and again as it is retried is one row that counts its tries", () => {
    const failed = (id: string, at: number, error: string) =>
      message(id, {
        role: "assistant",
        // As omp writes a request that failed before its first word.
        content: [{ type: "text", text: "" }],
        stopReason: "error",
        errorMessage: error,
        timestamp: at,
      });
    const entries = [
      message("u1", { role: "user", content: "first", timestamp: T }),
      failed("a1", T + 1, "503 Overloaded retry-after-ms=2000"),
      // Each names a wait of its own, which is not for reading.
      failed("a2", T + 2, "503 Overloaded retry-after-ms=4000"),
      failed("a3", T + 3, "401 Invalid API key"),
    ];
    const [, row, ...more] = buildRows({ ...idle, entries });
    expect(more).toEqual([]);
    expect(row).toMatchObject({ tries: 3, error: "401 Invalid API key", latest: true });
    // It stays the row of the first try, so its view stays as well.
    expect(row?.key).toBe(buildRows({ ...idle, entries: entries.slice(0, 2) })[1]?.key);
    // A message of the person's between them starts the count anew.
    const asked = [
      ...entries,
      message("u2", { role: "user", content: "and now?", timestamp: T + 4 }),
      failed("a4", T + 5, "401 Invalid API key"),
    ];
    expect(
      buildRows({ ...idle, entries: asked }).flatMap((each) =>
        each.kind === "failure" ? [[each.tries, each.latest]] : [],
      ),
    ).toEqual([
      [3, false],
      [1, true],
    ]);
  });

  test("a reply omp stopped itself before it said anything draws no row; one the user stopped still does", () => {
    const stopped = (id: string, errorMessage: string) =>
      message(id, {
        role: "assistant",
        content: [{ type: "text", text: "" }],
        stopReason: "aborted",
        errorMessage,
        timestamp: T,
      });
    const rows = buildRows({
      ...idle,
      entries: [
        stopped("plan-review", "__omp.silent_abort__"),
        stopped("stop", "Interrupted by user"),
      ],
    });
    expect(rows.map((row) => (row.kind === "entry" ? row.entry.id : row.kind))).toEqual(["stop"]);
  });

  test("a chat that stopped as its provider was signed out says so once, however often it is told", () => {
    const stopped = (id: string, timestamp: number) =>
      message(id, {
        role: "assistant",
        content: [],
        stopReason: "error",
        errorMessage: "No API key for provider: anthropic",
        timestamp,
      });
    const entries = [stopped("a1", T)];
    const said = (text: string) => [{ id: 1, text, after: null, level: "warning" as const }];
    const kinds = (text: string) =>
      buildRows({ ...idle, entries, notices: said(text) }).map((row) => row.kind);
    expect(kinds(signedOutWords("Claude"))).toEqual(["failure"]);
    expect(kinds(signedOutWords("ChatGPT"))).toEqual(["failure", "notice"]);
    // Tried again while still signed out, it stops once more, after what it was told: one row still.
    const twice = [...entries, stopped("a2", T + 2)];
    const between = said(signedOutWords("Claude")).map((notice) => ({ ...notice, after: "a1" }));
    expect(buildRows({ ...idle, entries: twice, notices: between })).toMatchObject([
      { kind: "failure", tries: 2, latest: true },
    ]);
    // The chat went on since: what it is told now is news.
    const later = [...entries, message("u1", { role: "user", content: "hi", timestamp: T })];
    const rows = buildRows({ ...idle, entries: later, notices: said(signedOutWords("Claude")) });
    expect(rows.map((row) => row.kind)).toEqual(["failure", "entry", "notice"]);
  });

  test("a chat that stopped as it has no model says so once, though it says it as it opens too", () => {
    const said = noModelWords("Sign-in");
    const entries = [
      message("a1", {
        role: "assistant",
        content: [],
        stopReason: "error",
        errorMessage: said,
        timestamp: T,
      }),
    ];
    const notices = [{ id: 1, text: said, after: null, level: "warning" as const }];
    expect(buildRows({ ...idle, entries, notices }).map((row) => row.kind)).toEqual(["failure"]);
  });

  test("a saved `!` run is a run box with its command, output and exit; a run in progress follows the rest", () => {
    const rows = buildRows({
      ...idle,
      shell: { method: "python", input: "print(2)", startedAt: T, excludeFromContext: false },
      notices: [{ id: 1, text: "Session: 12 messages", after: null, level: "output" }],
      entries: [
        message("b", {
          role: "bashExecution",
          command: "ls",
          output: "a.ts\n",
          exitCode: 0,
          cancelled: false,
          truncated: false,
          excludeFromContext: true,
          timestamp: T,
        }),
      ],
    });
    expect(rows.map((row) => row.kind)).toEqual(["shell", "shell", "notice"]);
    const [saved, live] = rows;
    expect(saved?.kind === "shell" ? saved.run : null).toMatchObject({
      method: "bash",
      input: "ls",
      output: "a.ts\n",
      exitCode: 0,
      excludeFromContext: true,
      running: false,
    });
    expect(live?.kind === "shell" ? live.run : null).toMatchObject({
      method: "python",
      input: "print(2)",
      running: true,
    });
  });
});

describe("groupToolRuns", () => {
  const call = (id: string, name = "bash") => ({
    type: "toolCall",
    id,
    name,
    arguments: {},
    intent: `do ${id}`,
  });
  const said = (text: string) => ({ type: "text", text });
  const reply = (id: string, at: number, content: unknown[], extra: Record<string, unknown> = {}) =>
    message(id, { role: "assistant", content, timestamp: T + at, stopReason: "toolUse", ...extra });
  const result = (id: string, callId: string, at: number) =>
    message(id, { role: "toolResult", toolCallId: callId, content: [], timestamp: T + at });
  const shape = (rows: readonly TranscriptRow[]) =>
    rows.map((row) =>
      row.kind === "toolgroup"
        ? `group[${row.items.map((item) => (item.kind === "call" ? item.id : "think")).join(",")}]`
        : row.kind === "entry" && row.entry.type === "message"
          ? `${row.entry.message.role}:${JSON.stringify((row.entry.message as { content: unknown }).content).length}`
          : row.kind,
    );

  test("calls across replies with no text between are one group; the text before them keeps its row and key", () => {
    const entries = [
      message("u1", { role: "user", content: "go", timestamp: T }),
      reply("a1", 1, [said("Checking."), call("c1")]),
      result("r1", "c1", 2),
      reply("a2", 3, [{ type: "thinking", thinking: "hm" }, call("c2", "read")]),
      result("r2", "c2", 4),
      reply("a3", 5, [said("Done.")], { stopReason: "stop" }),
    ];
    const plain = buildRows({ ...idle, entries });
    const rows = groupToolRuns(plain);
    expect(rows.map((row) => row.kind)).toEqual(["entry", "entry", "toolgroup", "entry"]);
    const group = rows[2];
    expect(group?.kind === "toolgroup" ? group.items.map((item) => item.kind) : []).toEqual([
      "call",
      "thinking",
      "call",
    ]);
    // The reply's text is drawn alone under the reply's own key; the last reply is the same row as before.
    expect(rows[1]?.key).toBe(plain[1]?.key);
    const first = rows[1];
    expect(
      first?.kind === "entry" && first.entry.type === "message"
        ? (first.entry.message as AssistantMessage).content
        : null,
    ).toEqual([said("Checking.")]);
    expect(rows[3]).toBe(plain[3]);
  });

  test("one call alone, or calls with text between them, stay as they are", () => {
    const entries = [
      reply("a1", 1, [call("c1")]),
      result("r1", "c1", 2),
      reply("a2", 3, [said("Now the next."), call("c2")]),
      result("r2", "c2", 4),
    ];
    const plain = buildRows({ ...idle, entries });
    expect(groupToolRuns(plain)).toBe(plain);
  });

  test("a group keeps its key when older calls of its run load in front of it", () => {
    const steps = [1, 2, 3, 4].flatMap((n) => [
      reply(`a${n}`, n * 2, [call(`c${n}`)]),
      result(`r${n}`, `c${n}`, n * 2 + 1),
    ]);
    const keys = new Map<string, string>();
    const window = groupToolRuns(
      buildRows({ ...idle, hasOlder: true, entries: steps.slice(4) }),
      keys,
    );
    const whole = groupToolRuns(buildRows({ ...idle, entries: steps }), keys);
    expect(shape(window)).toEqual(["group[c3,c4]"]);
    expect(shape(whole)).toEqual(["group[c1,c2,c3,c4]"]);
    expect(whole[0]?.key).toBe(window[0]?.key);
  });

  test("a call drawn alone keeps its row's key when older calls load in front of it, or the next one follows", () => {
    const step = (n: number, ...before: unknown[]) => [
      reply(`a${n}`, n * 2, [...before, call(`c${n}`)]),
      result(`r${n}`, `c${n}`, n * 2 + 1),
    ];
    const grown = (first: number, last: number, from: number, to: number) => {
      const steps = [1, 2, 3, 4].flatMap((n) => step(n));
      const keys = new Map<string, string>();
      const rows = (a: number, b: number) =>
        groupToolRuns(buildRows({ ...idle, entries: steps.slice((a - 1) * 2, b * 2) }), keys);
      return [rows(first, last), rows(from, to)] as const;
    };
    for (const [alone, run] of [grown(3, 3, 1, 3), grown(3, 3, 3, 4)]) {
      expect(alone.map((row) => row.kind)).toEqual(["entry"]);
      expect(run.map((row) => row.kind)).toEqual(["toolgroup"]);
      expect(run[0]?.key).toBe(alone[0]?.key);
    }
    // The key stays with the reply's text where it has some: two rows never share one.
    const keys = new Map<string, string>();
    const worded = [...step(1), ...step(2, said("Now this."))];
    groupToolRuns(buildRows({ ...idle, entries: worded }), keys);
    const more = groupToolRuns(buildRows({ ...idle, entries: [...worded, ...step(3)] }), keys);
    expect(shape(more).at(-1)).toBe("group[c2,c3]");
    expect(new Set(more.map((row) => row.key)).size).toBe(more.length);
  });

  test("a group keeps its key while its calls go from running to saved", () => {
    const saved = [reply("a1", 1, [call("c1")]), result("r1", "c1", 2)];
    const live = groupToolRuns(
      buildRows({
        ...idle,
        entries: saved,
        working: true,
        stream: { role: "assistant", content: [call("c2")], timestamp: T + 3 } as never,
        activeTools: new Map([
          ["c3", { toolCallId: "c3", toolName: "read", args: {}, startedAt: T }],
        ]),
      }),
    );
    const done = groupToolRuns(
      buildRows({
        ...idle,
        entries: [
          ...saved,
          reply("a2", 3, [call("c2"), call("c3", "read")]),
          result("r2", "c2", 4),
        ],
      }),
    );
    expect(shape(live)).toEqual(["group[c1,c2,c3]"]);
    expect(shape(done)).toEqual(["group[c1,c2,c3]"]);
    expect(live[0]?.key).toBe(done[0]?.key);
  });

  test("text after the calls in the same reply gets a row of its own after the group", () => {
    const rows = groupToolRuns(
      buildRows({
        ...idle,
        entries: [reply("a1", 1, [said("Before."), call("c1"), call("c2"), said("After.")])],
      }),
    );
    expect(rows.map((row) => row.kind)).toEqual(["entry", "toolgroup", "entry"]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(3);
    const after = rows[2];
    expect(
      after?.kind === "entry" && after.entry.type === "message"
        ? (after.entry.message as AssistantMessage).content
        : null,
    ).toEqual([said("After.")]);
  });

  test("one-line lead-ins ending in a colon join the calls' group; an answer, a list or one call alone do not", () => {
    const kinds = (rows: readonly TranscriptRow[]) =>
      rows.map((row) =>
        row.kind === "toolgroup"
          ? `group[${row.items.map((item) => item.kind).join(",")}]`
          : row.kind,
      );
    const joined = groupToolRuns(
      buildRows({
        ...idle,
        entries: [
          reply("a1", 1, [said("Checking the queue:"), call("c1")]),
          result("r1", "c1", 2),
          reply("a2", 3, [said("Now the log:"), call("c2")]),
          result("r2", "c2", 4),
        ],
      }),
    );
    expect(kinds(joined)).toEqual(["group[lead,call,lead,call]"]);
    // A finding over more than one line stays in view and ends the run.
    const broken = groupToolRuns(
      buildRows({
        ...idle,
        entries: [
          reply("a1", 1, [call("c1"), call("c2")]),
          reply("a2", 3, [said("Found it:\n- the cache is cold"), call("c3"), call("c4")]),
        ],
      }),
    );
    expect(kinds(broken)).toEqual(["group[call,call]", "entry", "group[call,call]"]);
    // One call: its lead-in stays as written.
    const plain = buildRows({
      ...idle,
      entries: [reply("a1", 1, [said("Checking:"), call("c1")])],
    });
    expect(groupToolRuns(plain)).toBe(plain);
  });

  test("a thinking in a group has one key while its reply is written and once it is done, so it stays open", () => {
    const saved = [reply("a1", 1, [call("c1"), call("c2")])];
    const content = [{ type: "thinking", thinking: "hm" }, call("c3")];
    const thinkings = (source: Partial<Parameters<typeof buildRows>[0]>) =>
      groupToolRuns(buildRows({ ...idle, entries: saved, working: true, ...source })).flatMap(
        (row) =>
          row.kind === "toolgroup"
            ? row.items.flatMap((item) => (item.kind === "thinking" ? [item.key] : []))
            : [],
      );
    const writing = thinkings({
      stream: { role: "assistant", content, timestamp: T + 3 } as never,
    });
    expect(writing).toHaveLength(1);
    expect(thinkings({ entries: [...saved, reply("a2", 3, content)] })).toEqual(writing);
  });

  test("a lead-in still being written joins only once a call follows it", () => {
    const saved = [reply("a1", 1, [call("c1"), call("c2")]), result("r1", "c2", 2)];
    const writing = (content: unknown[]) =>
      groupToolRuns(
        buildRows({
          ...idle,
          entries: saved,
          working: true,
          stream: { role: "assistant", content, timestamp: T + 3 } as never,
        }),
      ).map((row) => row.kind);
    // "Results:" may go on to a list: drawn as text while it is the last block.
    expect(writing([said("Results:")])).toEqual(["toolgroup", "stream"]);
    expect(writing([said("Results:"), call("c3")])).toEqual(["toolgroup"]);
  });

  test("a reply that failed stays whole, its calls with it", () => {
    const entries = [
      reply("a1", 1, [call("c1")]),
      result("r1", "c1", 2),
      reply("a2", 3, [call("c2")], { stopReason: "error", errorMessage: "overloaded" }),
    ];
    expect(shape(groupToolRuns(buildRows({ ...idle, entries })))).toEqual([
      expect.stringMatching(/^assistant:/),
      expect.stringMatching(/^assistant:/),
      "failure",
    ]);
  });

  describe("one sign that omp works", () => {
    const calls = [
      message("u1", { role: "user", content: "go", timestamp: T }),
      reply("a1", 1, [call("c1")]),
      result("r1", "c1", 2),
      reply("a2", 3, [call("c2")]),
      result("r2", "c2", 4),
    ];
    const signs = (rows: readonly TranscriptRow[]) =>
      rows.flatMap((row) =>
        row.kind === "working"
          ? ["thinking…"]
          : row.kind === "toolgroup" && row.busy
            ? ["group spins"]
            : [],
      );
    const stream = (content: unknown[]) => ({ role: "assistant", content, timestamp: T + 5 });

    test("between steps after a group of calls, the group spins and no thinking… row is drawn under it", () => {
      const rows = workingInGroup(
        groupToolRuns(buildRows({ ...idle, working: true, entries: calls })),
      );
      expect(signs(rows)).toEqual(["group spins"]);
      expect(shape(rows)).toEqual(["user:4", "group[c1,c2]"]);
    });

    test("a reply still being written that has only thinking so far is in the group, which spins", () => {
      for (const thinking of ["", "weighing it"]) {
        const rows = workingInGroup(
          groupToolRuns(
            buildRows({
              ...idle,
              working: true,
              entries: calls,
              stream: stream([{ type: "thinking", thinking }]) as never,
            }),
          ),
        );
        expect(signs(rows)).toEqual(["group spins"]);
      }
    });

    test("a single call about to run is its own sign; once it has its result, thinking… stands under it", () => {
      const asked = [
        message("u1", { role: "user", content: "go", timestamp: T }),
        reply("a1", 1, [said("Let me look."), call("c1")], { stopReason: "toolUse" }),
      ];
      const drawn = (entries: SessionEntry[]) =>
        signs(workingInGroup(groupToolRuns(buildRows({ ...idle, working: true, entries }))));
      expect(drawn(asked)).toEqual([]);
      expect(drawn([...asked, result("r1", "c1", 2)])).toEqual(["thinking…"]);
    });

    test("where nothing else shows work, thinking… does; a reply's text being written is its own sign", () => {
      const asked = [message("u1", { role: "user", content: "go", timestamp: T })];
      expect(
        signs(workingInGroup(groupToolRuns(buildRows({ ...idle, working: true, entries: asked })))),
      ).toEqual(["thinking…"]);
      const writing = workingInGroup(
        groupToolRuns(
          buildRows({
            ...idle,
            working: true,
            entries: calls,
            stream: stream([{ type: "thinking", thinking: "" }, said("The answer is")]) as never,
          }),
        ),
      );
      expect(signs(writing)).toEqual([]);
      expect(signs(groupToolRuns(buildRows({ ...idle, entries: calls })))).toEqual([]);
    });
  });
});

describe("a lead-in as a group's title", () => {
  test("reads as plain words: no Markdown marks, no closing colon", () => {
    expect(
      leadTitle(
        "Perplexity on the new code: **7.341** (BF16 reference 7.34), unchanged. GSM8K and the 19-check suite are next:",
      ),
    ).toBe(
      "Perplexity on the new code: 7.341 (BF16 reference 7.34), unchanged. GSM8K and the 19-check suite are next",
    );
    expect(leadTitle("Reading _the_ `config.yml` and [the docs](https://example.com/x):")).toBe(
      "Reading the config.yml and the docs",
    );
    expect(leadTitle("Checking ~~old~~ *new* __runs__:")).toBe("Checking old new runs");
  });

  test("keeps stars and underscores that are part of the words", () => {
    expect(leadTitle("Running snake_case_name with 2*3*4 cores:")).toBe(
      "Running snake_case_name with 2*3*4 cores",
    );
  });
});
