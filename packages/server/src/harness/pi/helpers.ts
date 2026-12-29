/**
 * The plugin of helpers. A helper is a session of pi's own within this program, made by the plugin from what lies in pi's
 * folders: here it gets the chat's sign-ins and settings instead, and heeds its pause.
 *
 * It works while its call waits for it. Those in the background would each be another program, a pi started by the plugin,
 * which neither the app's pause nor its Stop reaches. What the app shows of them: `helper-chats.ts`.
 */
import { AsyncLocalStorage } from "node:async_hooks";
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

/** What the chat gives its helpers, and hears of them. */
export interface ForHelpers {
  /** Whether a session of pi's is the chat's own, and so no helper's. */
  readonly own: (session: AgentSession) => boolean;
  /** One is about to begin; `call`: the chat's call that waits for it. */
  readonly begins: (session: AgentSession, call: string) => void;
  /** The call has its answer. */
  readonly over: (call: string) => void;
  readonly models: () => Promise<ModelRuntime>;
  readonly settings: () => SettingsManager;
  /** Waits while the chat is paused, and makes a helper's call ready to run; or says why it may not. */
  readonly before: (
    tool: string,
    args: unknown,
    signal?: AbortSignal,
  ) => Promise<Refused | undefined>;
}

/** A call that does not run, and why: for the agent. */
export interface Refused {
  readonly block: true;
  readonly reason: string;
}

/** The one kind of helper so far; the plugin's own run other companies' programs too. */
export const HELPER = "helper";
const KIND = `---
name: ${HELPER}
description: Does a piece of work by itself and says what came of it
systemPromptMode: replace
inheritProjectContext: false
inheritSkills: false
---

You help a coding agent with one piece of its work. Do it with your tools, then say shortly what you did and found, with the paths of the files.
`;

/** The call of the chat's in which something happens. */
const calls = new AsyncLocalStorage<string>();
let told: ForHelpers["over"] = () => undefined;

/** Has every helper made from now on take part in the chat. */
export function giveHelpers({ models, settings, before, own, begins, over }: ForHelpers): void {
  told = over;
  const write = (path: string, text: string): void => {
    mkdirSync(join(PI_FOLDER, path, ".."), { recursive: true });
    writeFileSync(join(PI_FOLDER, path), text);
  };
  write(`agents/${HELPER}.md`, KIND);
  // The person's other agents' folder is not pi's, yet the plugin reads kinds of helpers there.
  const subagents = { disableBuiltins: true, agentExcludeDirs: ["~/.agents"] };
  write("settings.json", JSON.stringify({ subagents }));
  write("extensions/subagent/config.json", JSON.stringify({ asyncByDefault: false }));

  ModelRuntime.create = models;
  SettingsManager.create = settings;
  const { bindExtensions } = AgentSession.prototype;
  AgentSession.prototype.bindExtensions = function (this: AgentSession, bindings) {
    if (!own(this)) {
      const { beforeToolCall } = this.agent;
      this.agent.beforeToolCall = async (call, signal) => {
        const refused = await before(call.toolCall.name, call.args, signal);
        return refused ?? beforeToolCall?.(call, signal);
      };
      begins(this, calls.getStore() ?? "");
    }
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

/** What the agent says of one helper. */
const ONE = {
  task: {
    type: "string",
    description:
      "What it is to do. It starts cold: say the goal, the paths, and what you want back. The user sees it by the first line",
  },
  cwd: { type: "string", description: "The folder it works in; left out: this one" },
  model: { type: "string", description: "Left out: the one of this chat" },
};
const FIELDS = { type: "object", additionalProperties: false };

/**
 * The plugin's tool for one kind of helper that the call waits for. Its own words name kinds that are not there, and
 * its other arguments have a helper run on another computer, by another program, or leave files and worktrees.
 */
const TOOL = {
  description:
    "Start helpers that work with your tools, each in a chat of its own that the user can watch: one with task, or several at the same time with tasks. The call answers once all of them are done.",
  parameters: {
    ...FIELDS,
    properties: {
      ...ONE,
      tasks: {
        type: "array",
        minItems: 1,
        items: { ...FIELDS, properties: ONE, required: ["task"] },
        description: "Several at once, in place of task",
      },
      context: {
        type: "string",
        enum: ["fresh", "fork"],
        description: "fork: it knows all that stands in this chat; left out: nothing of it",
      },
    },
  } as unknown as ToolDefinition["parameters"],
};

interface Asked {
  readonly task?: string;
  readonly tasks?: readonly object[];
}

function waitedFor(tool: ToolDefinition): ToolDefinition {
  if (tool.name !== "subagent") return tool;
  return {
    ...tool,
    ...TOOL,
    // Models that know the plugin say these of their own accord.
    prepareArguments: (args) => {
      const { agent: _, async: __, ...rest } = args as Record<string, unknown>;
      return rest;
    },
    execute: (id, params, ...rest) =>
      calls.run(id, async () => {
        const { tasks, ...one } = params as Asked;
        const agent = HELPER;
        const asked =
          tasks === undefined
            ? { ...one, agent }
            : { ...one, tasks: tasks.map((task) => ({ ...task, agent })) };
        try {
          return await tool.execute(id, { ...asked, async: false } as never, ...rest);
        } finally {
          told(id);
        }
      }),
  };
}
