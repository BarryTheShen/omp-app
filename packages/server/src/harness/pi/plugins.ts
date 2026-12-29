/**
 * pi's plugins that a chat may have, each at an exact version in this folder's package and part of the program: a folder's
 * or a person's own are never looked for. Read only once a chat takes one: they are large. Of each only the tools named
 * here are offered; most of theirs double what the app has, or start a pi of their own that the app knows nothing of.
 */
import type {
  ExtensionAPI,
  ExtensionFactory,
  InlineExtension,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";

interface Plugin {
  readonly load: () => Promise<unknown>;
  readonly tools: readonly string[];
}

const PLUGINS = {
  web: {
    load: () => import("./web"),
    tools: ["web_search", "fetch_content", "get_search_content"],
  },
  background: {
    load: () => import("./background"),
    tools: ["bg_run", "bg_status", "bg_logs", "bg_kill"],
  },
  todo: { load: () => import("./todo.js"), tools: ["todo"] },
  helpers: { load: () => import("./helpers"), tools: ["subagent"] },
} as const satisfies Record<string, Plugin>;

export type PluginName = keyof typeof PLUGINS;

export async function plugin(one: PluginName | InlineExtension): Promise<InlineExtension> {
  if (typeof one !== "string") return one;
  const { load, tools }: Plugin = PLUGINS[one];
  const { default: factory } = (await load()) as { readonly default: ExtensionFactory };
  return {
    name: one,
    factory: (pi) =>
      factory(
        withTools(pi, (tool) => {
          if (tools.includes(tool.name)) pi.registerTool(tool);
        }),
      ),
  };
}

/** pi as a plugin sees it, with another way to add a tool. */
export function withTools(pi: ExtensionAPI, add: (tool: ToolDefinition) => void): ExtensionAPI {
  return new Proxy(pi, {
    get: (all, name) => (name === "registerTool" ? add : Reflect.get(all, name)),
  });
}

/** A plugin's tool that does not ask the agent for `names`, nor heeds them from it; `given` stands in their place. */
export function without(
  tool: ToolDefinition,
  names: readonly string[],
  given: Readonly<Record<string, unknown>> = {},
): ToolDefinition {
  const { parameters, prepareArguments } = tool;
  const { properties, required = [] } = parameters as unknown as {
    readonly properties: Readonly<Record<string, unknown>>;
    readonly required?: readonly string[];
  };
  const kept = (all: object) =>
    Object.fromEntries(Object.entries(all).filter(([name]) => !names.includes(name)));
  return {
    ...tool,
    parameters: {
      ...parameters,
      properties: kept(properties),
      required: required.filter((name) => !names.includes(name)),
    } as unknown as ToolDefinition["parameters"],
    prepareArguments: (args) => {
      const all = { ...kept(args as object), ...given };
      return prepareArguments === undefined ? all : prepareArguments(all);
    },
  };
}
