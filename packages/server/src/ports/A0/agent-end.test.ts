import { describe, expect, test } from "bun:test";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import { lightAgentEnd } from "./agent-end";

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
    const light = lightAgentEnd(runEnd({ stopReason: "stop" }));
    expect(JSON.stringify(light).length).toBeLessThan(1_000);
    expect(light).toMatchObject({
      type: "agent_end",
      isTerminal: true,
      messages: [{ role: "assistant", stopReason: "stop", content: [] }],
    });
  });

  test("keeps a failed reply's error, which the inbox shows", () => {
    const light = lightAgentEnd(runEnd({ stopReason: "error", errorMessage: "429 rate limited" }));
    expect(light).toMatchObject({
      messages: [{ role: "assistant", stopReason: "error", errorMessage: "429 rate limited" }],
    });
  });

  test("a run with no reply ends with none, and other events are left as they are", () => {
    expect(
      lightAgentEnd({ type: "agent_end", messages: [] } as unknown as ChatEvent),
    ).toMatchObject({
      messages: [],
    });
    const start = { type: "agent_start" } as unknown as ChatEvent;
    expect(lightAgentEnd(start)).toBe(start);
  });
});
