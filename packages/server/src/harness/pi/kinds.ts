/** What pi makes of a kind of helpers (`chat-program/helper-kinds.ts`): which of its tools and models are meant. */
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { CONFIGURED_THINKING_LEVELS } from "@omp-app/contracts/chat";
import type { HelperKind } from "../../chat-program/helper-kinds";

/** By omp's name for a tool, those here that do the same; what pi has nothing for (`lsp`, `wait`) is missing. */
const TOOLS: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries({
    // omp's reads folders and web pages too.
    read: ["read", "ls", "fetch_content", "get_search_content"],
    bash: ["bash"],
    edit: ["edit"],
    write: ["write"],
    grep: ["grep"],
    search: ["grep"],
    // What pi calls `find` goes by names; omp's `find` goes by what a file does, which pi has nothing for.
    glob: ["find"],
    web_search: ["web_search", "get_search_content"],
    // omp's agent has its browser in there.
    eval: ["browser_open", "browser_look", "browser_do", "browser_script", "browser_tabs"],
  }),
);

/** Whether a helper of the kind has this tool of pi's. Those of MCP servers go by the servers it has. */
export function hasTool({ tools, servers }: HelperKind, name: string): boolean {
  if (name === "tool_search" || name.startsWith("mcp__")) return servers?.length !== 0;
  return tools === undefined || tools.some((each) => TOOLS.get(each.toLowerCase())?.includes(name));
}

type Model = NonNullable<AgentSession["model"]>;

/** What omp has for a thinking level, and pi has not. */
const NOT_PIS: ReadonlySet<string> = new Set(["inherit", "auto", "persistent"]);
export const levelOf = (word: string | undefined): ThinkingLevel | undefined =>
  word !== undefined && isLevel(word) && !NOT_PIS.has(word) ? (word as ThinkingLevel) : undefined;
const isLevel = (word: string): boolean =>
  (CONFIGURED_THINKING_LEVELS as readonly string[]).includes(word);

/**
 * The first of `names` that is among the models one can ask, with the thinking level it is named with. `own`: the provider
 * that a name without one means first.
 */
export function firstOf(
  names: readonly string[],
  available: readonly Model[],
  own: string | undefined,
): { readonly model: Model; readonly thinkingLevel: ThinkingLevel | undefined } | undefined {
  const by = (name: string): Model | undefined =>
    available.find(({ provider, id }) => `${provider}/${id}` === name) ??
    available.find(({ provider, id }) => id === name && provider === own) ??
    available.find(({ id }) => id === name);
  for (const name of names) {
    // Some models have a colon in their own name.
    const whole = by(name);
    if (whole !== undefined) return { model: whole, thinkingLevel: undefined };
    const [, id = "", level = ""] = /^(.+):([a-z]+)$/.exec(name) ?? [];
    const model = isLevel(level) ? by(id) : undefined;
    if (model !== undefined) return { model, thinkingLevel: levelOf(level) };
  }
  return undefined;
}
