import type { TSchema } from "@oh-my-pi/pi-ai";
import type { ToolDefinition } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type { AppTool } from "../chat-program/app-tool";

/**
 * One of the app's own tools as omp's SDK takes a tool definition. omp takes a `customTools` entry for one only when it is
 * marked `__isToolDefinition` (`isCustomTool`, `sdk.ts`; the mark omp's `defineTool` gives its own); an unmarked entry is
 * taken for an older custom tool and called with its arguments in another order, `(id, params, onUpdate, context, signal)`,
 * where the context has no `agent` and the abort signal comes last. Marked, `execute` gets `(id, params, signal,
 * onUpdate, ctx)` with `ctx.agent.kind`: "main" for the chat's own agent, "sub" for a subagent.
 */
export function appToolDefinition(tool: AppTool): ToolDefinition {
  const definition: ToolDefinition = {
    name: tool.name,
    label: tool.label,
    description: tool.description,
    parameters: tool.parameters as TSchema,
    // omp asks for an approval by what a tool does to the computer: these do nothing to it (`changesComputer`).
    approval: "read",
    loadMode: tool.withOwnTools ? "essential" : "discoverable",
    strict: false,
    execute: (_toolCallId, params, signal, _onUpdate, ctx) =>
      tool.run(params, { agent: ctx.agent?.kind === "sub" ? "sub" : "main", signal }),
  };
  return Object.assign(definition, { __isToolDefinition: true });
}
