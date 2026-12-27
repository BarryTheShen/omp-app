import { expect, test } from "bun:test";
import { Agent, type AgentEvent, type AgentTool } from "@oh-my-pi/pi-agent-core";
import type { AssistantMessage, Model, UserMessage } from "@oh-my-pi/pi-ai";
import { AssistantMessageEventStream } from "@oh-my-pi/pi-ai/utils/event-stream";

/**
 * How a tool tells of its progress, as `patches/@oh-my-pi%2Fpi-agent-core` has it. omp keeps that way open for as long as
 * what the tool started can still speak: for a subagent, as long as the chat lives. It held the whole chat as it was at
 * the call, so a chat that had asked for hundreds of subagents kept hundreds of its former selves.
 */
const usage = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const model = {
  id: "fake",
  name: "Fake",
  api: "anthropic-messages",
  provider: "fake",
  baseUrl: "http://127.0.0.1:1",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 200_000,
  maxTokens: 1_000,
} as unknown as Model;
const reply = (
  content: AssistantMessage["content"],
  stopReason: "toolUse" | "stop",
): AssistantMessage => ({
  role: "assistant",
  content,
  api: "anthropic-messages",
  provider: "fake",
  model: "fake",
  usage,
  stopReason,
  timestamp: Date.now(),
});

/** What a tool may say after its call. */
type Say = (text: string) => void;

/** An agent whose model calls the tool `start` for each message, and `start` keeps its way to speak in `ways`. */
function agentThatStarts(ways: Say[]): Agent {
  const start = {
    name: "start",
    label: "Start",
    description: "Starts something that goes on.",
    parameters: { type: "object", properties: {} },
    execute: async (_id, _params, _signal, onUpdate) => {
      const say: Say = (text) => onUpdate?.({ content: [{ type: "text", text }] });
      ways.push(say);
      say("started");
      return { content: [{ type: "text", text: "It goes on." }] };
    },
  } as AgentTool;
  let calls = 0;
  return new Agent({
    initialState: { systemPrompt: ["You start things."], model, tools: [start] },
    streamFn: () => {
      calls += 1;
      const message =
        calls % 2 === 1
          ? reply(
              [{ type: "toolCall", id: `call-${calls}`, name: "start", arguments: {} }],
              "toolUse",
            )
          : reply([{ type: "text", text: "Done." }], "stop");
      const stream = new AssistantMessageEventStream();
      queueMicrotask(() => {
        stream.push({ type: "start", partial: message });
        stream.push({ type: "done", reason: message.stopReason as "stop" | "toolUse", message });
      });
      return stream;
    },
  });
}

test("what a tool started speaks to its call after the turn has ended, as during it", async () => {
  const ways: Say[] = [];
  const agent = agentThatStarts(ways);
  const heard: string[] = [];
  agent.subscribe((event: AgentEvent) => {
    if (event.type === "agent_end") heard.push("the end");
    if (event.type !== "tool_execution_update") return;
    heard.push(`${event.toolCallId} ${event.toolName}: ${event.partialResult.content[0].text}`);
  });
  await agent.prompt("go");
  ways[0]?.("still at it");
  expect(heard).toEqual(["call-1 start: started", "the end", "call-1 start: still at it"]);
});

test("and keeps nothing of the chat as it was at the call", async () => {
  const ways: Say[] = [];
  const agent = agentThatStarts(ways);
  const asked: WeakRef<UserMessage>[] = [];
  for (let turn = 0; turn < 20; turn += 1) {
    const message: UserMessage = { role: "user", content: `turn ${turn}`, timestamp: turn };
    asked.push(new WeakRef(message));
    await agent.prompt(message);
    // As a summary does with what came before it.
    agent.replaceMessages([]);
  }
  await Bun.sleep(0);
  Bun.gc(true);
  expect(ways).toHaveLength(20);
  // (The engine may take one still on its stack for used.)
  expect(asked.filter((message) => message.deref() !== undefined).length).toBeLessThan(4);
});
