/**
 * The app's own tools as pi's: Workbench's threads, the list shared with the person, messages to all; and those of the
 * pages around the chat, which come and go with them. A server may give a chat that runs new words for Workbench's
 * (`set_thread_tools`). pi copies a tool as it takes it: what changes is given to it again.
 */
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { AppTool, AppToolCall, AppToolResult } from "../../chat-program/app-tool";
import { HostMethodError } from "../../chat-program/method-error";
import type { PageTool } from "../../chat-program/page-tools";
import { renewThreadTools } from "../../chat-program/work-threads";

export class AppTools {
  readonly #tools: readonly AppTool[];
  /** Those of the pages that show the chat now. */
  #ofPages: readonly PageTool[] = [];
  /** The names of all that a page ever gave: pi keeps one that went, out of its model's sight. */
  readonly #named = new Set<string>();
  #pi: ExtensionAPI | undefined;

  constructor(tools: readonly AppTool[]) {
    this.#tools = tools;
  }

  /** Gives them to a session of pi's; the one before, if there was one, is over. */
  register(pi: ExtensionAPI): void {
    this.#pi = pi;
    for (const tool of this.#tools) pi.registerTool(ofTheApp(tool));
    for (const tool of this.#ofPages) pi.registerTool(ofAPage(tool));
  }

  /** Takes new words for Workbench's; the names of those that changed. */
  renew(specs: Parameters<typeof renewThreadTools>[1]): string[] {
    const toolNames = renewThreadTools(this.#tools, specs);
    for (const tool of this.#tools)
      if (toolNames.includes(tool.name)) this.#pi?.registerTool(ofTheApp(tool));
    return toolNames;
  }

  /** Takes the pages' tools in the place of those it had of them; their names. None may stand for one of the chat's own. */
  give(tools: readonly PageTool[]): string[] {
    const names = new Set(tools.map(({ name }) => name));
    const taken = this.#pi
      ?.getAllTools()
      .find(({ name }) => names.has(name) && !this.#named.has(name));
    if (taken !== undefined)
      throw new HostMethodError("invalid_params", `The chat has a tool "${taken.name}" already.`);
    for (const tool of this.#ofPages)
      if (!names.has(tool.name)) this.#pi?.registerTool({ ...ofAPage(tool), exposure: "hidden" });
    this.#ofPages = tools;
    for (const tool of tools) {
      this.#named.add(tool.name);
      this.#pi?.registerTool(ofAPage(tool));
    }
    return [...names];
  }
}

/** `agent`: whose it is, the chat's or a helper's. */
export const ofTheApp = (tool: AppTool, agent: AppToolCall["agent"] = "main"): ToolDefinition =>
  definitionOf(tool, (_id, params, signal) => tool.run(params, { agent, signal }));

const ofAPage = (tool: PageTool): ToolDefinition =>
  definitionOf(tool, (id, params, signal) =>
    tool.run(id, params as Record<string, unknown>, signal),
  );

function definitionOf(
  { name, label, description, parameters }: Omit<PageTool, "run">,
  run: (id: string, params: unknown, signal: AbortSignal | undefined) => Promise<AppToolResult>,
): ToolDefinition {
  return {
    name,
    label,
    description,
    parameters: parameters as ToolDefinition["parameters"],
    execute: async (id, params, signal) => {
      const { content, details } = await run(id, params, signal);
      return { content: [...content], details };
    },
  };
}
