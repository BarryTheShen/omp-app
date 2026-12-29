/**
 * Has the chat's model answer a side question: by the request the chat would make next, with the question at its end, so
 * that the provider has most of it at hand from the chat's own. What the model may do in the chat is named in it as well,
 * for that reason alone: a call it makes here is never carried out.
 */
import {
  type AssistantMessage,
  type Message,
  normalizeContext,
  type UserMessage,
} from "@earendil-works/pi-ai";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { SideQuestion } from "../../chat-program/side-questions";

const asked = (text: string): UserMessage => ({
  role: "user",
  content: text,
  timestamp: Date.now(),
});

export async function answerBeside(
  session: AgentSession,
  { text, before, signal, onText }: SideQuestion,
): Promise<string> {
  const { agent, sessionManager } = session;
  const { model, thinkingLevel, tools } = agent.state;
  const answered = (answer: string): AssistantMessage => ({
    role: "assistant",
    content: [{ type: "text", text: answer }],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: NOTHING,
    stopReason: "stop",
    timestamp: Date.now(),
  });
  const { messages } = sessionManager.buildSessionProjection();
  const chat = await agent.convertToLlm(
    (await agent.transformContext?.(messages, signal)) ?? messages,
  );
  const context = normalizeContext({
    // Until something was said in the chat, it does not say these itself.
    ...(chat.some(({ role }) => role === "system")
      ? {}
      : { systemPrompt: session.systemPrompt, tools }),
    messages: [
      ...chat,
      ...before.flatMap((earlier): Message[] => [asked(earlier.text), answered(earlier.answer)]),
      asked(text),
    ],
  });
  // Forbidden from the start, calls would have the provider read the whole chat anew.
  for (const toolChoice of [undefined, "none"] as const) {
    const stream = await agent.streamFunction(model, context, {
      sessionId: agent.sessionId,
      ...(thinkingLevel === "off" ? {} : { reasoning: thinkingLevel }),
      thinkingBudgets: agent.thinkingBudgets,
      // The chat's own requests go on over its line, from where they were.
      transport: "sse",
      disableContinuation: true,
      ...(toolChoice === undefined ? {} : { toolChoice }),
      signal,
    });
    for await (const event of stream) if (event.type === "text_delta") onText(event.delta);
    const { content, stopReason, errorMessage, usage } = await stream.result();
    sessionManager.appendUsage("beside", model.provider, model.id, usage);
    if (stopReason === "error" || stopReason === "aborted")
      throw new Error(errorMessage ?? "The model did not answer.");
    const answer = content.map((part) => (part.type === "text" ? part.text : "")).join("");
    if (answer.trim() !== "") return answer;
  }
  throw new Error("The model gave no answer.");
}

const NOTHING: AssistantMessage["usage"] = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
