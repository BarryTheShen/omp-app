/**
 * The app's own tools as pi's: Workbench's threads, the list shared with the person, messages to all. A server may give a
 * chat that runs new words for Workbench's (`set_thread_tools`). pi copies a tool as it takes it: those are given to it
 * again.
 */
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { AppTool } from "../../chat-program/app-tool";
import { renewThreadTools } from "../../chat-program/work-threads";

export class AppTools {
  readonly #tools: readonly AppTool[];
  #pi: ExtensionAPI | undefined;

  constructor(tools: readonly AppTool[]) {
    this.#tools = tools;
  }

  /** Gives them to a session of pi's; the one before, if there was one, is over. */
  register(pi: ExtensionAPI): void {
    this.#pi = pi;
    for (const tool of this.#tools) pi.registerTool(definitionOf(tool));
  }

  /** Takes new words for Workbench's; the names of those that changed. */
  renew(specs: Parameters<typeof renewThreadTools>[1]): string[] {
    const toolNames = renewThreadTools(this.#tools, specs);
    for (const tool of this.#tools)
      if (toolNames.includes(tool.name)) this.#pi?.registerTool(definitionOf(tool));
    return toolNames;
  }
}

const definitionOf = ({ name, label, description, parameters, run }: AppTool): ToolDefinition => ({
  name,
  label,
  description,
  parameters: parameters as ToolDefinition["parameters"],
  execute: async (_call, params, signal) => {
    const { content, details } = await run(params, { agent: "main", signal });
    return { content: [...content], details };
  },
});
