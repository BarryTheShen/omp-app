import { describe, expect, test } from "bun:test";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import { lightEvent } from "./light-event";

const big = "x".repeat(1_000_000);

/** A run's end as omp sends it: the person's message, a tool call and its 1 MB result, then the last reply. */
function runEnd(last: Record<string, unknown>): ChatEvent {
  return {
    type: "agent_end",
    isTerminal: true,
    messages: [
      { role: "user", content: [{ type: "text", text: "do it" }], timestamp: 1 },
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "c1", name: "read", arguments: {} }],
        stopReason: "toolUse",
        timestamp: 2,
      },
      {
        role: "toolResult",
        toolCallId: "c1",
        toolName: "read",
        content: [{ type: "text", text: big }],
        timestamp: 3,
      },
      { role: "assistant", content: [{ type: "text", text: big }], timestamp: 4, ...last },
    ],
  } as unknown as ChatEvent;
}

describe("a run's end as the pages and apps get it", () => {
  test("is small however big the run was, and still says how its last reply ended", () => {
    const light = lightEvent(runEnd({ stopReason: "stop" }));
    expect(JSON.stringify(light).length).toBeLessThan(1_000);
    expect(light).toMatchObject({
      type: "agent_end",
      isTerminal: true,
      messages: [{ role: "assistant", stopReason: "stop", content: [] }],
    });
  });

  test("keeps a failed reply's error, which the inbox shows", () => {
    const light = lightEvent(runEnd({ stopReason: "error", errorMessage: "429 rate limited" }));
    expect(light).toMatchObject({
      messages: [{ role: "assistant", stopReason: "error", errorMessage: "429 rate limited" }],
    });
  });

  test("a reply's end has all that is shown of it, and nothing omp keeps for its own next request", () => {
    const shown = {
      role: "assistant",
      stopReason: "error",
      errorMessage: "Refusal: blocked",
      usage: { totalTokens: 9 },
      timestamp: 4,
      content: [
        { type: "thinking", thinking: "hm", duration: 3 },
        { type: "text", text: "Here" },
        { type: "toolCall", id: "c1", name: "read", arguments: { path: "a" } },
      ],
    };
    const [thinking, ...rest] = shown.content;
    // As one the provider refused: `fallbackCreditHandle` holds the whole request.
    const kept = {
      ...shown,
      content: [{ ...thinking, thinkingSignature: big }, ...rest],
      requestControls: { tools: big },
      inputTransformations: [{ type: big }],
      contextSnapshot: { promptTokens: 1 },
      providerPayload: { items: big },
      fallbackCreditHandle: { token: "t", params: { messages: big } },
    };
    const end = { type: "message_end", messageId: "m1", message: kept } as unknown as ChatEvent;
    const light = lightEvent(end);
    expect(light).toEqual({
      type: "message_end",
      messageId: "m1",
      message: shown,
    } as unknown as ChatEvent);
    expect(lightEvent(light)).toEqual(light);
    expect(lightEvent(runEnd(kept))).toMatchObject({
      messages: [{ role: "assistant", stopReason: "error", errorMessage: "Refusal: blocked" }],
    });
    expect(JSON.stringify(lightEvent(runEnd(kept))).length).toBeLessThan(1_000);
    // omp's own copy stays whole: its next request needs what was left out here.
    expect(kept.fallbackCreditHandle.params.messages).toBe(big);
    expect(kept.content[0]).toHaveProperty("thinkingSignature", big);
  });

  test("a run with no reply ends with none, and other events are left as they are", () => {
    expect(lightEvent({ type: "agent_end", messages: [] } as unknown as ChatEvent)).toMatchObject({
      messages: [],
    });
    const start = { type: "agent_start" } as unknown as ChatEvent;
    expect(lightEvent(start)).toBe(start);
  });

  test("a compaction's end goes out without what it made, and still says whether it made it, was aborted or retries", () => {
    const end = {
      type: "auto_compaction_end",
      action: "context-full",
      result: { summary: big, firstKeptEntryId: "e1", tokensBefore: 900_000 },
      aborted: false,
      willRetry: true,
    } as unknown as ChatEvent;
    const light = lightEvent(end);
    expect(JSON.stringify(light).length).toBeLessThan(1_000);
    expect(light).toEqual({
      type: "auto_compaction_end",
      action: "context-full",
      result: {},
      aborted: false,
      willRetry: true,
    } as unknown as ChatEvent);
    // It goes through here twice, in the chat's program and in the server.
    expect(lightEvent(light)).toEqual(light);
    const none = { ...end, result: undefined, aborted: true } as ChatEvent;
    expect(lightEvent(none)).toEqual(none);
  });
});

const event = (value: Record<string, unknown>): ChatEvent => value as unknown as ChatEvent;
const output = [{ type: "text", text: big }];

describe("a tool's output, which omp tells five times", () => {
  test("goes out whole with its message's end, and nowhere else", () => {
    const message = { role: "toolResult", toolCallId: "c1", toolName: "bash", content: output };
    const end = event({ type: "message_end", messageId: "m1", message });
    expect(lightEvent(end)).toBe(end);
    for (const other of [
      { type: "message_start", messageId: "m1", message },
      { type: "turn_end", message: { role: "assistant", content: output }, toolResults: [message] },
      {
        type: "tool_execution_end",
        toolCallId: "c1",
        toolName: "bash",
        isError: false,
        result: { content: output, details: { output: big, toolCommands: [{ tool: "read" }] } },
      },
    ])
      expect(JSON.stringify(lightEvent(event(other))).length).toBeLessThan(300);
  });

  test("a reply's start is left as it is: it streams from there", () => {
    const start = event({
      type: "message_start",
      messageId: "m1",
      message: { role: "assistant", content: output },
    });
    expect(lightEvent(start)).toBe(start);
  });

  test("a running call sends the end of its output, as its card shows it, and its arguments cut", () => {
    const light = lightEvent(
      event({
        type: "tool_execution_update",
        toolCallId: "c1",
        toolName: "bash",
        args: { command: "x".repeat(5_000), timeout: 5 },
        partialResult: {
          content: [{ type: "text", text: `${big}the end` }],
          details: { output: big },
        },
      }),
    ) as unknown as {
      args: { command: string; timeout: number };
      partialResult: { content: { text: string }[] };
    };
    expect(JSON.stringify(light).length).toBeLessThan(3_000);
    expect(light.partialResult.content[0]?.text).toEndWith("the end");
    // More than the 2,048 characters the card shows, so it still says that something came before.
    expect(light.partialResult.content[0]?.text.length).toBeGreaterThan(2_048);
    expect(light.partialResult).not.toHaveProperty("details");
    expect(light.args.timeout).toBe(5);
    expect(light.args.command.length).toBeLessThan(300);
  });

  test("a job in the background keeps its details, each text cut to its end", () => {
    const light = lightEvent(
      event({
        type: "tool_execution_update",
        toolCallId: "c1",
        toolName: "bash",
        args: {},
        partialResult: {
          content: [],
          details: { async: { state: "running", jobId: "j1" }, output: `${big}last` },
        },
      }),
    ) as unknown as { partialResult: { details: { async: unknown; output: string } } };
    expect(light.partialResult.details.async).toEqual({ state: "running", jobId: "j1" });
    expect(light.partialResult.details.output).toEndWith("last");
    expect(light.partialResult.details.output.length).toBeLessThan(5_000);
  });

  test("a job's update holds nothing of the command's trace, which grows for as long as it runs", () => {
    const step = { seq: 1, t_ns: 207_760, kind: "CmdStart", command: { run: 299, vpid: 1 } };
    const light = lightEvent(
      event({
        type: "tool_execution_update",
        toolCallId: "c1",
        toolName: "bash",
        args: {},
        partialResult: {
          content: [],
          details: {
            async: { state: "running", jobId: "j1" },
            exitCode: 0,
            trace: { history: Array(10_000).fill(step) },
            changes: Array(1_000).fill({ path: "a.ts", newText: "x".repeat(100) }),
          },
        },
      }),
    ) as unknown as { partialResult: { details: unknown } };
    expect(light.partialResult.details).toEqual({
      async: { state: "running", jobId: "j1" },
      exitCode: 0,
    });
  });
});

describe("what the apps read of a finished call stays", () => {
  const ended = (toolName: string, details: unknown) =>
    (
      lightEvent(
        event({
          type: "tool_execution_end",
          toolCallId: "c1",
          toolName,
          isError: false,
          result: { content: output, details },
        }),
      ) as unknown as { result: { details?: unknown } }
    ).result.details;

  test("the to-do list, and a plan proposed by the tool, by bash or by write", () => {
    const phases = [{ name: "Now", tasks: [] }];
    expect(ended("todo", { phases })).toEqual({ phases });
    const plan = { planFilePath: "local://a-plan.md", title: "A plan" };
    expect(ended("propose", plan)).toEqual(plan);
    const run = { tool: "propose", mode: "execute", exitCode: 0, inner: plan };
    expect(ended("bash", { output: big, toolCommands: [{ tool: "read" }, run] })).toEqual({
      toolCommands: [run],
    });
    expect(ended("write", { diff: big, xdev: { tool: "propose", inner: plan } })).toEqual({
      xdev: { tool: "propose", inner: plan },
    });
    expect(ended("write", { diff: big, xdev: { tool: "lsp", inner: big } })).toBeUndefined();
  });

  test("a result without details, or none at all, breaks nothing", () => {
    for (const result of [undefined, null, "text", { content: output }])
      expect(
        lightEvent(
          event({ type: "tool_execution_end", toolCallId: "c1", toolName: "bash", result }),
        ),
      ).toMatchObject({ result: { content: [] } });
    expect(
      lightEvent(
        event({
          type: "tool_execution_update",
          toolCallId: "c1",
          toolName: "bash",
          args: null,
          partialResult: null,
        }),
      ),
    ).toMatchObject({ args: null, partialResult: null });
  });
});
