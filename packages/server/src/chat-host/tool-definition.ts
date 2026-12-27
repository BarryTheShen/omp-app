import type { AgentToolResult } from "@oh-my-pi/pi-agent-core";
import type { ToolDefinition } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type { ChatHostHostMethodMap } from "@omp-app/contracts/chat-host";
import type { HostRequests } from "../chat-program/requests";

/**
 * The app's own tool as omp's SDK takes a tool definition. omp takes a `customTools` entry for one only when it is marked
 * `__isToolDefinition` (`isCustomTool`, `sdk.ts`; the mark omp's `defineTool` gives its own); an unmarked entry is taken
 * for an older custom tool and called with its arguments in another order, `(id, params, onUpdate, context, signal)`,
 * where the context has no `agent` and the abort signal comes last. Marked, `execute` gets `(id, params, signal,
 * onUpdate, ctx)` with `ctx.agent.kind`: "main" for the chat's own agent, "sub" for a subagent.
 */
export function appToolDefinition(definition: ToolDefinition): ToolDefinition {
  return Object.assign(definition, { __isToolDefinition: true });
}

/**
 * Passes a call of one of the app's own tools on to the server and gives the agent its answer. What the server refuses is
 * thrown in its words, which the agent gets as a failed call.
 */
export async function askServer<
  M extends
    | "app.todos"
    | "app.threads"
    | "app.agent_notes"
    | "app.broadcast"
    | "app.persistent"
    | "app.wake_up",
>(
  requests: HostRequests | undefined,
  method: M,
  params: ChatHostHostMethodMap[M]["params"],
  signal: AbortSignal | undefined,
): Promise<AgentToolResult<unknown>> {
  if (requests === undefined) throw new Error("The app is not ready for this yet.");
  // Its "abort" was told already, and would be waited for without end.
  if (signal?.aborted === true) throw new Error("The call was stopped.");
  const sent = requests.send(method, params);
  const { promise: stopped, reject } = Promise.withResolvers<never>();
  const stop = (): void => {
    requests.forget(sent.id);
    // omp waits for a tool it stopped: one that never ended kept the whole chat stopping.
    reject(new Error("The call was stopped."));
  };
  signal?.addEventListener("abort", stop, { once: true });
  const answer = await Promise.race([sent.answer, stopped]).finally(() =>
    signal?.removeEventListener("abort", stop),
  );
  if (answer.isError) {
    const words = answer.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n")
      .trim();
    throw new Error(words || "The app refused that.");
  }
  return {
    content: answer.content,
    ...(answer.details === undefined ? {} : { details: answer.details }),
  };
}
