/**
 * The tools of the pages around a chat: a browser's side panel, an editor's or a notes app's gives the chat it shows its
 * own, for as long as it shows it (`set_host_tools`). A call goes to the server, which has the page do it.
 */
import type { HostToolDefinition } from "@omp-app/contracts/chat-host";
import { type AppTool, type AppToolResult, resultOf } from "./app-tool";
import type { ChatFrame } from "./frame";

export interface PageTool extends Pick<AppTool, "name" | "label" | "description" | "parameters"> {
  /** Does the model's call by this id. What the page refuses is thrown in its words; a stop ends it at the page too. */
  readonly run: (
    id: string,
    args: Record<string, unknown>,
    signal: AbortSignal | undefined,
  ) => Promise<AppToolResult>;
}

export const pageTools = (
  definitions: readonly HostToolDefinition[],
  { requests, emit }: Pick<ChatFrame, "requests" | "emit">,
): PageTool[] =>
  definitions.map(({ name, label = name, description, parameters }) => ({
    name,
    label,
    description,
    parameters,
    run: async (toolCallId, args, signal) => {
      const call = { toolCallId, toolName: name, arguments: args };
      const stopped = (requestId: string): void => emit({ type: "tool_cancel", requestId });
      return resultOf(await requests.ask("tool.call", call, signal, stopped), "The page refused.");
    },
  }));
