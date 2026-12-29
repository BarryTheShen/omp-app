/**
 * The plugin of helpers. A helper is a session of pi's own within this program, made by the plugin from what lies in pi's
 * folders: here it gets the chat's sign-ins and settings instead, and heeds its pause.
 *
 * It works while its call waits for it. Those in the background would each be another program, a pi started by the plugin,
 * which neither the app's pause nor its Stop reaches.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AgentSession,
  type ExtensionFactory,
  ModelRuntime,
  SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { PI_FOLDER } from "./environment";
import { withTools } from "./plugins";

/** What the chat gives its helpers. */
export interface ForHelpers {
  readonly models: () => Promise<ModelRuntime>;
  readonly settings: () => SettingsManager;
  /** Waits while the chat is paused. */
  readonly hold: (signal?: AbortSignal) => Promise<void>;
}

/** The one kind of helper so far; the plugin's own run other companies' programs too. */
const KIND = `---
name: helper
description: Does a piece of work by itself and says what came of it
systemPromptMode: replace
inheritProjectContext: false
inheritSkills: false
---

You help a coding agent with one piece of its work. Do it with your tools, then say shortly what you did and found, with the paths of the files.
`;

/** Has every helper made from now on take part in the chat. */
export function giveHelpers({ models, settings, hold }: ForHelpers): void {
  const write = (path: string, text: string): void => {
    mkdirSync(join(PI_FOLDER, path, ".."), { recursive: true });
    writeFileSync(join(PI_FOLDER, path), text);
  };
  write("agents/helper.md", KIND);
  // The person's other agents' folder is not pi's, yet the plugin reads kinds of helpers there.
  const own = { disableBuiltins: true, agentExcludeDirs: ["~/.agents"] };
  write("settings.json", JSON.stringify({ subagents: own }));
  write("extensions/subagent/config.json", JSON.stringify({ asyncByDefault: false }));

  ModelRuntime.create = models;
  SettingsManager.create = settings;
  const { bindExtensions } = AgentSession.prototype;
  AgentSession.prototype.bindExtensions = function (this: AgentSession, bindings) {
    const { beforeToolCall } = this.agent;
    this.agent.beforeToolCall = async (call, signal) => {
      await hold(signal);
      return beforeToolCall?.(call, signal);
    };
    return bindExtensions.call(this, bindings);
  };
}

const helpers: ExtensionFactory = async (pi) => {
  const { default: plugin } = (await import("pi-subagents")) as {
    readonly default: ExtensionFactory;
  };
  return plugin(withTools(pi, (tool) => pi.registerTool(waitedFor(tool))));
};
export default helpers;

function waitedFor(tool: ToolDefinition): ToolDefinition {
  if (tool.name !== "subagent") return tool;
  return {
    ...tool,
    execute: (id, params, ...rest) =>
      tool.execute(id, { ...(params as object), async: false } as never, ...rest),
  };
}
