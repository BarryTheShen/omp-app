import { describe, expect, test } from "bun:test";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import { SessionEventStream } from "./events";

/** omp's events, built from the fields the stream reads; the rest of omp's shapes does not matter here. */
function event(fields: Record<string, unknown>): AgentSessionEvent {
  return fields as unknown as AgentSessionEvent;
}
const assistant = { role: "assistant", content: [{ type: "text", text: "so far" }] };
const start = (message: object = assistant) => event({ type: "message_start", message });
const update = (delta: string) =>
  event({
    type: "message_update",
    message: assistant,
    assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta, partial: assistant },
  });
const end = (message: object = assistant) => event({ type: "message_end", message });

function streamOf(): { readonly stream: SessionEventStream; readonly sent: ChatEvent[] } {
  const sent: ChatEvent[] = [];
  return { stream: new SessionEventStream((sentEvent) => sent.push(sentEvent)), sent };
}

function idsOf(sent: readonly ChatEvent[]): (string | undefined)[] {
  return sent.map((sentEvent) => ("messageId" in sentEvent ? sentEvent.messageId : undefined));
}

describe("the chat's event stream", () => {
  test("a message keeps one id from start to end, and a record that starts inside a streaming reply gets its own", () => {
    const { stream, sent } = streamOf();
    for (const sentEvent of [
      start(),
      update("a"),
      start({ role: "custom", customType: "advisor" }),
      end({ role: "custom", customType: "advisor" }),
      update("b"),
      end(),
    ]) {
      stream.forward(sentEvent);
    }
    expect(idsOf(sent)).toEqual(["msg-1", "msg-1", "msg-2", "msg-2", "msg-1", "msg-1"]);
  });

  test("a reply's start goes out without the words omp has by then, which its pieces bring; what is live has them", () => {
    const { stream, sent } = streamOf();
    stream.forward(start({ ...assistant, model: "fast", timestamp: 7 }));
    expect(sent).toEqual([
      {
        type: "message_start",
        message: { role: "assistant", content: [], model: "fast", timestamp: 7 },
        messageId: "msg-1",
      } as unknown as ChatEvent,
    ]);
    expect(stream.live()).toMatchObject([{ messageId: "msg-1", message: assistant }]);
  });

  test("in the delta form an update carries its increment, not the reply so far", () => {
    const { stream, sent } = streamOf();
    stream.setOptions({ messageUpdates: "delta" });
    stream.forward(start());
    stream.forward(update("next"));
    expect(sent[1]).toEqual({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "next" },
    });
  });

  test("the full form keeps omp's whole update", () => {
    const { stream, sent } = streamOf();
    stream.forward(start());
    stream.forward(update("next"));
    const whole = { ...update("next"), messageId: "msg-1" } as unknown as ChatEvent;
    expect(sent[1]).toEqual(whole);
  });

  test("a run's end closes messages it left open, so the next message's updates get the next message's id", () => {
    const { stream, sent } = streamOf();
    stream.forward(start());
    stream.forward(event({ type: "agent_end", messages: [] }));
    stream.forward(start());
    stream.forward(update("x"));
    stream.forward(end());
    expect(idsOf(sent)).toEqual(["msg-1", undefined, "msg-2", "msg-2", "msg-2"]);
  });

  test("a loop's pause and the run's end go out as the flagged agent_end chat hosts on an older omp send", () => {
    const { stream, sent } = streamOf();
    stream.forward(start());
    // A retry after an error: the session works on by itself.
    stream.forward(event({ type: "agent_pause", messages: [], yielded: false, awaiting: false }));
    // The model finished its turn; only a background job can resume the run.
    stream.forward(event({ type: "agent_pause", messages: [], yielded: true, awaiting: true }));
    stream.forward(event({ type: "agent_end", messages: [] }));
    stream.forward(start());
    expect(sent.slice(1)).toEqual([
      { type: "agent_end", messages: [], isTerminal: false, yielded: false },
      {
        type: "agent_end",
        messages: [],
        isTerminal: false,
        yielded: true,
        awaitingAsyncWork: true,
      },
      { type: "agent_end", messages: [], isTerminal: true, yielded: true },
      { type: "message_start", message: { ...assistant, content: [] }, messageId: "msg-2" },
    ] as unknown as ChatEvent[]);
  });

  test("a summary somebody asked for goes out as one omp makes by itself does", () => {
    const { stream, sent } = streamOf();
    stream.forward(event({ type: "manual_compaction_start", mode: "soft" }));
    stream.forward(
      event({
        type: "manual_compaction_end",
        aborted: false,
        skipped: true,
        errorMessage: "Too small",
      }),
    );
    stream.forward(event({ type: "manual_compaction_end", aborted: true }));
    const start = { type: "auto_compaction_start", reason: "threshold", action: "context-full" };
    const end = { type: "auto_compaction_end", action: "context-full", willRetry: false };
    expect(sent as unknown[]).toEqual([
      start,
      { ...end, aborted: false },
      { ...end, aborted: true },
    ]);
  });

  test("what is live: a message being written, with what omp has so far, until it ends", () => {
    const { stream } = streamOf();
    stream.setOptions({ messageUpdates: "delta" });
    stream.forward(start({ role: "assistant", content: [] }));
    const soFar = { role: "assistant", content: [{ type: "text", text: "Hel" }] };
    stream.forward(
      event({
        type: "message_update",
        message: soFar,
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "l", partial: soFar },
      }),
    );
    // A new server starts the message with its text so far; the next deltas add to it.
    expect(stream.live()).toEqual([
      { type: "message_start", message: soFar, messageId: "msg-1" } as unknown as ChatEvent,
    ]);
    stream.forward(end(soFar));
    expect(stream.live()).toEqual([]);
  });

  test("what is live: a tool that runs, until it ends or the run does", () => {
    const { stream } = streamOf();
    const running = event({
      type: "tool_execution_start",
      toolCallId: "call-1",
      toolName: "bash",
      args: {},
    });
    stream.forward(running);
    stream.forward(
      event({ type: "tool_execution_start", toolCallId: "call-2", toolName: "read", args: {} }),
    );
    stream.forward(
      event({ type: "tool_execution_end", toolCallId: "call-2", toolName: "read", result: {} }),
    );
    expect(stream.live()).toEqual([running as ChatEvent]);
    stream.forward(event({ type: "agent_end", messages: [] }));
    expect(stream.live()).toEqual([]);
  });
});

describe("a running tool's updates", () => {
  /** A stream on a test clock: `advance(ms)` moves it and runs the timers due by then. */
  function pacedStream() {
    const sent: ChatEvent[] = [];
    let now = 0;
    const timers: { at: number; run: () => void }[] = [];
    const stream = new SessionEventStream((sentEvent) => sent.push(sentEvent), {
      now: () => now,
      setTimeout: (run, ms) => {
        const timer = { at: now + ms, run };
        timers.push(timer);
        return timer;
      },
      clearTimeout: (handle) => {
        const at = timers.indexOf(handle as (typeof timers)[number]);
        if (at >= 0) timers.splice(at, 1);
      },
    });
    const advance = (ms: number) => {
      now += ms;
      for (const timer of timers.filter((each) => each.at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    };
    return { stream, sent, advance };
  }
  /** omp's bash update: the output so far, and the script as it ran. */
  const output = (text: string) =>
    event({
      type: "tool_execution_update",
      toolCallId: "call-1",
      toolName: "bash",
      args: { command: "make" },
      partialResult: {
        content: [{ type: "text", text }],
        details: { trace: "x".repeat(17_000), cwd: "/work" },
      },
    });
  const texts = (sent: readonly ChatEvent[]) =>
    sent.map(
      (each) =>
        (each as unknown as { partialResult: { content: { text: string }[] } }).partialResult
          .content[0]?.text,
    );

  test("an update leaves the script's trace to the tool's end and carries the end of a long output", () => {
    const { stream, sent } = pacedStream();
    stream.forward(output(`${"a".repeat(20_000)}tail`));
    const partial = (sent[0] as unknown as { partialResult: Record<string, unknown> })
      .partialResult;
    expect(partial.details).toBeUndefined();
    const text = texts(sent)[0] ?? "";
    expect(text.endsWith("tail")).toBe(true);
    expect(text.length).toBeLessThan(2_200);
  });

  test("updates go out four times a second at most, the newest of them", () => {
    const { stream, sent, advance } = pacedStream();
    stream.forward(output("1"));
    for (const text of ["12", "123", "1234"]) {
      advance(50);
      stream.forward(output(text));
    }
    expect(texts(sent)).toEqual(["1"]);
    advance(100);
    expect(texts(sent)).toEqual(["1", "1234"]);
  });

  test("a waiting update is dropped when its tool ends, and sent when the run ends", () => {
    const { stream, sent, advance } = pacedStream();
    stream.forward(output("1"));
    stream.forward(output("12"));
    stream.forward(
      event({ type: "tool_execution_end", toolCallId: "call-1", toolName: "bash", result: {} }),
    );
    advance(1_000);
    expect(sent.map((each) => each.type)).toEqual(["tool_execution_update", "tool_execution_end"]);

    // A background job reports on its call after the call returned; its last report waits when the run ends.
    stream.forward(output("job 1"));
    stream.forward(output("job 2"));
    stream.forward(event({ type: "agent_end", messages: [] }));
    expect(texts(sent.slice(2, 4))).toEqual(["job 1", "job 2"]);
    expect(sent.at(-1)?.type).toBe("agent_end");
  });
});
