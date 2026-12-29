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
    load: () => import("pi-web-access/dist/index.js"),
    tools: ["web_search", "fetch_content", "get_search_content"],
  },
  background: {
    load: () => import("pi-background-tasks/dist/extensions/background-tasks.js"),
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
