import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  TASK_SUBAGENT_EVENT_CHANNEL,
  TASK_SUBAGENT_LIFECYCLE_CHANNEL,
  TASK_SUBAGENT_PROGRESS_CHANNEL,
} from "@oh-my-pi/pi-coding-agent/task/types";
import { EventBus } from "@oh-my-pi/pi-coding-agent/utils/event-bus";
import { HELPERS_MAX, HelpersEvent, type SubagentEvent } from "@omp-app/contracts/chat-host";
import type { StreamTimer } from "../chat-program/events";
import { PROGRESS_EVERY_MS } from "../chat-program/helpers";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { PROGRESS_TEXT_CHARS, readSubagentTranscript, SubagentRoster } from "./subagents";

/** omp's reports about one subagent, with the fields the roster reads. */
const started = (id: string, sessionFile: string) => ({
  id,
  index: 0,
  agent: "task",
  agentSource: "bundled",
  status: "started",
  sessionFile,
  parentToolCallId: `call-${id}`,
});
const ended = (id: string, sessionFile: string) => ({
  ...started(id, sessionFile),
  status: "completed",
});
const progress = (id: string, more: Record<string, unknown> = {}, status = "running") => ({
  index: 0,
  agent: "task",
  agentSource: "bundled",
  task: "a small task",
  parentToolCallId: `call-${id}`,
  progress: {
    id,
    index: 0,
    agent: "task",
    agentSource: "bundled",
    status,
    task: "a small task",
    description: "Reading the files",
    recentTools: [],
    recentOutput: [],
    toolCount: 0,
    requests: 1,
    tokens: 100,
    cost: 0.01,
    durationMs: 1_000,
    ...more,
  },
});

/** A clock the test moves by hand. */
function fakeTimer() {
  let now = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  let next = 0;
  const timer: StreamTimer = {
    now: () => now,
    setTimeout: (run, ms) => {
      due.set(++next, { at: now + ms, run });
      return next;
    },
    clearTimeout: (handle) => due.delete(handle as number),
  };
  const advance = (ms: number): void => {
    now += ms;
    for (const [handle, { at, run }] of [...due]) {
      if (at > now) continue;
      due.delete(handle);
      run();
    }
  };
  return { timer, advance };
}

function roster(timer?: StreamTimer) {
  const bus = new EventBus();
  /** What the apps get, and what the server alone is told. */
  const events: Exclude<SubagentEvent, HelpersEvent>[] = [];
  const helpers: HelpersEvent[] = [];
  const emit = (event: SubagentEvent): void => {
    if (event.type === "helpers") helpers.push(event);
    else events.push(event);
  };
  return { bus, events, helpers, roster: new SubagentRoster(bus, emit, timer) };
}

const progressOut = (events: SubagentEvent[]) =>
  events.flatMap((event) => (event.type === "subagent_progress" ? [event.payload.progress] : []));

describe("the subagent roster", () => {
  test("a subagent is listed while it runs; afterwards its transcript stays readable, and events follow the level", () => {
    const { bus, events, roster: subagents } = roster();
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("a", "/sessions/a.jsonl"));
    expect(events).toEqual([]);
    subagents.setLevel("progress");
    bus.emit(TASK_SUBAGENT_PROGRESS_CHANNEL, progress("a"));
    bus.emit(TASK_SUBAGENT_EVENT_CHANNEL, { id: "a", event: { type: "turn_start" } });
    expect(subagents.list()).toMatchObject([
      { id: "a", status: "running", description: "Reading the files" },
    ]);
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, ended("a", "/sessions/a.jsonl"));
    expect(subagents.list()).toEqual([]);
    expect(subagents.transcriptFile({ subagentId: "a" })).toBe("/sessions/a.jsonl");
    expect(events.map((event) => event.type)).toEqual(["subagent_progress", "subagent_lifecycle"]);
  });

  test("a report carries a line of the brief and of each call's arguments, and every number the views show", () => {
    const { bus, events, roster: subagents } = roster();
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("a", "/sessions/a.jsonl"));
    subagents.setLevel("progress");
    const brief = "b".repeat(20_000);
    const args = "x".repeat(20_000);
    const report = progress("a", {
      task: brief,
      assignment: brief,
      currentTool: "write",
      currentToolArgs: args,
      currentToolIntent: "Writing the report",
      currentToolStartMs: 5,
      currentToolCommands: [{ text: args }],
      lastIntent: "Reading",
      recentTools: Array.from({ length: 5 }, (_, at) => ({
        tool: "read",
        args,
        endMs: 100 - at,
        commands: [{ text: args }],
      })),
      recentOutput: [args, "short"],
      extractedToolData: { read: [args] },
      streaming: { kind: "call", tool: "write", args },
      contextTokens: 5_000,
      contextWindow: 200_000,
      resolvedModel: "openai-codex/gpt-6-luna",
    });
    bus.emit(TASK_SUBAGENT_PROGRESS_CHANNEL, {
      ...report,
      task: brief,
      assignment: brief,
    });
    const [sent] = events;
    if (sent?.type !== "subagent_progress") throw new Error("no progress went out");
    // omp's report was over 300 KB.
    expect(JSON.stringify(report).length).toBeGreaterThan(300_000);
    expect(JSON.stringify(sent).length).toBeLessThan(5_000);
    expect(sent.payload.task.length).toBe(PROGRESS_TEXT_CHARS + 1);
    expect(sent.payload.progress).toMatchObject({
      status: "running",
      currentTool: "write",
      currentToolIntent: "Writing the report",
      currentToolStartMs: 5,
      lastIntent: "Reading",
      toolCount: 0,
      tokens: 100,
      cost: 0.01,
      durationMs: 1_000,
      contextTokens: 5_000,
      contextWindow: 200_000,
      resolvedModel: "openai-codex/gpt-6-luna",
      recentOutput: [`${args.slice(0, PROGRESS_TEXT_CHARS)}…`, "short"],
    });
    expect(sent.payload.progress.recentTools.map((tool) => tool.endMs)).toEqual([
      100, 99, 98, 97, 96,
    ]);
    expect(sent.payload.progress).not.toHaveProperty("currentToolCommands");
    expect(sent.payload.progress).not.toHaveProperty("extractedToolData");
    // The roster the views read on open is as light.
    expect(JSON.stringify(subagents.list()).length).toBeLessThan(5_000);
  });

  test("progress goes out at most once a second, the latest of it; a new status and the end go out at once", () => {
    const { timer, advance } = fakeTimer();
    const { bus, events, roster: subagents } = roster(timer);
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("a", "/sessions/a.jsonl"));
    subagents.setLevel("progress");
    // omp reports every 150 ms.
    for (let tokens = 1; tokens <= 6; tokens++) {
      bus.emit(TASK_SUBAGENT_PROGRESS_CHANNEL, progress("a", { tokens }));
      advance(150);
    }
    // Reports at 0, 150, …, 750 ms: the first at once, the latest of the rest a second after it.
    expect(progressOut(events).map((sent) => sent.tokens)).toEqual([1]);
    advance(PROGRESS_EVERY_MS - 900);
    expect(progressOut(events).map((sent) => sent.tokens)).toEqual([1, 6]);
    bus.emit(TASK_SUBAGENT_PROGRESS_CHANNEL, progress("a", { tokens: 7 }));
    bus.emit(TASK_SUBAGENT_PROGRESS_CHANNEL, progress("a", { tokens: 8 }, "completed"));
    expect(progressOut(events).map((sent) => [sent.tokens, sent.status])).toEqual([
      [1, "running"],
      [6, "running"],
      [8, "completed"],
    ]);
    // A report held back goes out before the subagent's end, never after it.
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("b", "/sessions/b.jsonl"));
    bus.emit(TASK_SUBAGENT_PROGRESS_CHANNEL, progress("b", { tokens: 1 }));
    bus.emit(TASK_SUBAGENT_PROGRESS_CHANNEL, progress("b", { tokens: 2 }));
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, ended("b", "/sessions/b.jsonl"));
    advance(PROGRESS_EVERY_MS);
    expect(
      events
        .slice(-3)
        .map((event) =>
          event.type === "subagent_progress"
            ? event.payload.progress.tokens
            : event.type === "subagent_lifecycle"
              ? event.payload.status
              : event.type,
        ),
    ).toEqual([1, 2, "completed"]);
  });

  test("one that is woken goes on counting from what it had come to; another of its name begins at nothing", () => {
    const { bus, events, roster: subagents } = roster();
    subagents.setLevel("progress");
    const numbers = (toolCount: number, tokens: number, cost: number, durationMs: number) => ({
      toolCount,
      requests: toolCount,
      tokens,
      cost,
      durationMs,
    });
    const run = (file: string, ...reports: Record<string, unknown>[]) => {
      bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("a", file));
      for (const report of reports)
        bus.emit(TASK_SUBAGENT_PROGRESS_CHANNEL, progress("a", report, "completed"));
      bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, ended("a", file));
    };
    run("/sessions/a.jsonl", numbers(3, 90, 0.5, 4_000), numbers(15, 240, 2, 16_000));
    run("/sessions/a.jsonl", numbers(0, 0, 0, 0), numbers(1, 15, 0.25, 1_000));
    run("/sessions/a.jsonl", numbers(2, 10, 0.25, 500));
    expect(progressOut(events).at(-1)).toMatchObject(numbers(18, 265, 2.5, 17_500));
    run("/sessions/other/a.jsonl", numbers(1, 5, 0.5, 100));
    expect(progressOut(events).at(-1)).toMatchObject(numbers(1, 5, 0.5, 100));
  });

  test("at the events level a subagent's own session events go out too", () => {
    const { bus, events, roster: subagents } = roster();
    subagents.setLevel("events");
    bus.emit(TASK_SUBAGENT_EVENT_CHANNEL, { id: "a", event: { type: "turn_start" } });
    subagents.setLevel("progress");
    bus.emit(TASK_SUBAGENT_EVENT_CHANNEL, { id: "a", event: { type: "turn_end" } });
    expect(events).toEqual([
      { type: "subagent_event", payload: { id: "a", event: { type: "turn_start" } } },
    ]);
  });

  test("each subagent reply's cost goes out at every level, for the chat's part of its provider's window", () => {
    const { bus, events } = roster();
    const end = (usage: unknown) => ({
      id: "a",
      event: {
        type: "message_end",
        message: { role: "assistant", provider: "openai-codex", usage },
      },
    });
    bus.emit(TASK_SUBAGENT_EVENT_CHANNEL, end({ cost: { total: 0.25 }, totalTokens: 4_000.4 }));
    // Its own messages, the tool results, and a reply that cost nothing say nothing.
    bus.emit(TASK_SUBAGENT_EVENT_CHANNEL, {
      id: "a",
      event: { type: "message_end", message: { role: "user", provider: "openai-codex" } },
    });
    bus.emit(TASK_SUBAGENT_EVENT_CHANNEL, end({ cost: { total: 0 }, totalTokens: 0 }));
    expect(events).toEqual([
      { type: "subagent_spend", provider: "openai-codex", cost: 0.25, tokens: 4_000 },
    ]);
  });

  test("the server is told who works at each start and end with no app listening, and one that attaches the ends of before", () => {
    const { bus, helpers, roster: subagents } = roster();
    subagents.replayHelpers();
    expect(helpers).toEqual([]);
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("a", "/sessions/a.jsonl"));
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("b", "/sessions/b.jsonl"));
    bus.emit(TASK_SUBAGENT_PROGRESS_CHANNEL, progress("a"));
    // omp says a start once more when a subagent's run begins anew.
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("a", "/sessions/a.jsonl"));
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, ended("a", "/sessions/a.jsonl"));
    const end = {
      id: "a",
      at: expect.any(Number),
      status: "completed" as const,
      name: "Reading the files",
    };
    expect(helpers).toEqual([
      { type: "helpers", working: ["a"], ended: [] },
      { type: "helpers", working: ["a", "b"], ended: [] },
      { type: "helpers", working: ["b"], ended: [end] },
    ]);
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, ended("b", "/sessions/b.jsonl"));
    subagents.replayHelpers();
    expect(helpers.at(-1)).toEqual({
      type: "helpers",
      working: [],
      ended: [end, { id: "b", at: expect.any(Number), status: "completed" }],
    });
    // Woken: it works again, under the name it had.
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("a", "/sessions/a.jsonl"));
    expect(subagents.list()).toMatchObject([{ id: "a", description: "Reading the files" }]);
    subagents.replayHelpers();
    expect(helpers.at(-1)).toMatchObject({ working: ["a"], ended: [{ id: "b" }] });
    subagents.clear();
    expect(helpers.at(-1)).toEqual({ type: "helpers", working: [], ended: [] });
  });

  test("what the server is told keeps to what it takes: a long description is cut, and of too many the latest are named", () => {
    const { bus, helpers } = roster();
    const long = { ...started("a", "/sessions/a.jsonl"), description: "x".repeat(9_000) };
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, long);
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, ended("a", "/sessions/a.jsonl"));
    expect(HelpersEvent.parse(helpers.at(-1)).ended).toHaveLength(1);
    for (let n = 0; n <= HELPERS_MAX; n += 1)
      bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started(`s${n}`, `/sessions/s${n}.jsonl`));
    const { working } = HelpersEvent.parse(helpers.at(-1));
    expect([working[0], working.at(-1)]).toEqual(["s1", `s${HELPERS_MAX}`]);
  });

  test("after a session change the old subagents are gone, and their late progress is dropped", () => {
    const { bus, roster: subagents } = roster();
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("a", "/sessions/a.jsonl"));
    subagents.clear();
    bus.emit(TASK_SUBAGENT_PROGRESS_CHANNEL, progress("a"));
    expect(subagents.list()).toEqual([]);
    expect(() => subagents.transcriptFile({ subagentId: "a" })).toThrow(
      "Could not find the subagent",
    );
  });

  test("only this session's subagents' transcripts open, never another file", () => {
    const { bus, roster: subagents } = roster();
    bus.emit(TASK_SUBAGENT_LIFECYCLE_CHANNEL, started("a", "/sessions/a.jsonl"));
    expect(subagents.transcriptFile({ sessionFile: "/sessions/a.jsonl" })).toBe(
      "/sessions/a.jsonl",
    );
    expect(() => subagents.transcriptFile({ sessionFile: "/etc/passwd" })).toThrow(
      "Unknown subagent session file",
    );
  });
});

describe("a subagent's transcript", () => {
  let folder: string | undefined;
  afterEach(async () => {
    if (folder) await removeTree(folder);
  });

  const message = (text: string) =>
    JSON.stringify({
      type: "message",
      id: text,
      parentId: null,
      timestamp: "2026-10-26T00:00:00.000Z",
      message: { role: "user", content: text },
    });

  test("whole lines are read from the offset; a line still being written waits; a shorter file starts over", async () => {
    folder = await mkdtemp(join(tmpdir(), "omp-app-subagent-transcript-"));
    const file = join(folder, "a.jsonl");
    await writeFile(file, `${message("one")}\n${message("two").slice(0, 10)}`);
    const first = await readSubagentTranscript(file);
    expect(first.messages).toMatchObject([{ role: "user", content: "one" }]);
    await writeFile(file, `${message("one")}\n${message("two")}\n`);
    const next = await readSubagentTranscript(file, first.nextByte);
    expect(next.messages).toMatchObject([{ role: "user", content: "two" }]);
    await writeFile(file, `${message("new")}\n`);
    const replaced = await readSubagentTranscript(file, next.nextByte);
    expect(replaced).toMatchObject({
      reset: true,
      fromByte: 0,
      messages: [{ role: "user", content: "new" }],
    });
  });

  test("a transcript not written yet reads as empty", async () => {
    expect(await readSubagentTranscript("/nonexistent/omp-app/a.jsonl", 5)).toEqual({
      sessionFile: "/nonexistent/omp-app/a.jsonl",
      fromByte: 5,
      nextByte: 5,
      reset: false,
      entries: [],
      messages: [],
    });
  });
});
