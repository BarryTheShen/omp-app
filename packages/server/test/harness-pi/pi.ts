/** The pi chat of the tests: the real one, with a model on this computer in place of the person's providers. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginName } from "../../src/harness/pi/plugins";
import type { PiOptions } from "../../src/harness/pi/session";

/** Told the program by the test (`rig.ts`). */
export interface Told {
  readonly url: string;
  readonly window: number;
  readonly settings: NonNullable<PiOptions["settings"]>;
  /** The provider wants a sign-in, whose token is renewed at this address. */
  readonly signIn?: string;
  /** Whose model it is, in place of a made-up provider's: one that the person is signed in to. */
  readonly provider?: string;
  /** Where each provider is asked how full the person's plan is. */
  readonly plansAt?: Readonly<Record<string, string>>;
  /** The models its provider has; else both. */
  readonly has?: readonly string[];
  /** These of pi's own providers are at the model's address too. */
  readonly also?: readonly string[];
  readonly plugins?: readonly PluginName[];
  /** Where the web is searched; else nowhere, as there is no network. */
  readonly searchAt?: string;
  /** So many times faster goes the program's clock. */
  readonly faster?: number;
}

export const TOLD = "TRY_PI";

type Plugin = NonNullable<PiOptions["plugins"]>[number];
/** What a tool takes, as its JSON schema. */
const takes = (properties: Record<string, { type: string }>) =>
  ({ type: "object", properties, required: Object.keys(properties) }) as never;

export function options(): PiOptions {
  const {
    url,
    window,
    settings,
    signIn,
    provider,
    plansAt,
    has = ["m", "other"],
    also = [],
    plugins = [],
    searchAt,
  }: Told = JSON.parse(process.env[TOLD] ?? "{}");
  // The plugin for the web asks no address of this computer, unless its settings say so; they are there by the time that one
  // of the plugins before it is called.
  const toWeb: Plugin = {
    name: "to the web",
    factory: () => {
      const file = join(process.env.PI_CODING_AGENT_DIR ?? "", "web-search.json");
      const settings = {
        ...JSON.parse(readFileSync(file, "utf8")),
        ssrf: { allowRanges: ["127.0.0.0/8"] },
        ...(searchAt === undefined ? {} : { exaApiKey: "none", exaBaseUrl: searchAt }),
      };
      writeFileSync(file, JSON.stringify(settings));
    },
  };
  const model = (id: string) => ({
    id,
    name: id === "m" ? "Made up" : id,
    reasoning: id !== "m",
    input: ["text" as const, "image" as const],
    cost: { input: id === "m" ? 30 : 20, output: 1, cacheRead: 3, cacheWrite: 30 },
    // So that pi would find it worth the money to keep the provider's store of the prompt warm.
    promptCache: { short: 300, long: 3_600 },
    compat: { promptCacheKeyMode: "enabled" as const },
    contextWindow: window,
    maxTokens: 4_000,
  });
  return {
    settings,
    plugins: [
      { name: "keeper", factory: keeper },
      ...(plugins.includes("web") ? [toWeb] : []),
      ...plugins,
    ],
    ...(plansAt === undefined ? {} : { plansAt }),
    providers: (models) => {
      const common = { baseUrl: url, api: "openai-completions" as const };
      const made = { ...common, models: has.map(model) };
      if (provider !== undefined) models.registerProvider(provider, made);
      else
        models.registerProvider("fake", {
          ...made,
          name: "Made up",
          ...(signIn === undefined ? { apiKey: "none" } : { oauth: account(signIn) }),
        });
      for (const each of also) models.registerProvider(each, { baseUrl: url });
    },
  };
}

async function renewed(address: string) {
  const response = await fetch(address);
  // As pi's sign-in to Anthropic says it.
  if (!response.ok)
    throw new Error(
      `HTTP request failed. status=${response.status}; body=${await response.text()}`,
    );
  return (await response.json()) as { access: string; refresh: string; expires: number };
}

/** A sign-in as a provider's own, at an address of the test's. */
const account = (address: string) => ({
  name: "Made up account",
  login: async (callbacks: {
    onAuth: (info: { url: string }) => void;
    onPrompt: (prompt: { message: string }) => Promise<string>;
  }) => {
    callbacks.onAuth({ url: `${address}/page` });
    const code = await callbacks.onPrompt({ message: "Paste the code" });
    return renewed(`${address}/token?code=${code}`);
  },
  refreshToken: ({ refresh }: { refresh: string }) =>
    renewed(`${address}/token?refresh=${refresh}`),
  getApiKey: ({ access }: { access: string }) => access,
});

/**
 * A plugin that builds itself up from its own entries again, as the to-do list's does: `keep` puts a word into one, `kept`
 * says the last. `wake` has pi answer once the chat is at rest, as a job in the background does that is done.
 */
const keeper: Extract<Plugin, { factory: unknown }>["factory"] = (pi) => {
  const KIND = "keeper";
  let word = "nothing";
  pi.on("session_start", (_event, { sessionManager }) => {
    for (const entry of sessionManager.getBranch())
      if (entry.type === "custom" && entry.customType === KIND) word = entry.data as string;
  });
  const said = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} });
  pi.registerTool({
    name: "keep",
    label: "keep",
    description: "Keeps a word",
    parameters: takes({ word: { type: "string" } }),
    execute: async (_id, params: { word: string }) => {
      word = params.word;
      pi.appendEntry(KIND, word);
      return said("kept");
    },
  });
  pi.registerTool({
    name: "kept",
    label: "kept",
    description: "Says the word",
    parameters: takes({}),
    execute: async () => said(word),
  });
  pi.registerTool({
    name: "wake",
    label: "wake",
    description: "Wakes the chat later",
    parameters: takes({ ms: { type: "number" } }),
    execute: async (_id, { ms }: { ms: number }) => {
      setTimeout(() => {
        const job = { customType: "job", content: "the job is done", display: true };
        pi.sendMessage(job, { triggerTurn: true });
      }, ms);
      return said("later");
    },
  });
};
