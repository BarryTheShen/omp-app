/**
 * Makes pi's session for a chat: with what the app chose for it and nothing that lies in a folder. pi's own way
 * (`createAgentSession` told nothing) reads plugins, MCP servers, skills, instructions, settings and models from the
 * person's pi folder and from the chat's, and trusts both.
 */
import { dirname, join } from "node:path";
import { lazyStream } from "@earendil-works/pi-ai/api/lazy";
import {
  type AgentSession,
  createAgentSession,
  createBashToolDefinition,
  createLocalBashOperations,
  createSyntheticSourceInfo,
  DefaultResourceLoader,
  defineTool,
  type InlineExtension,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { brand } from "@omp-app/contracts/brand";
import type { ChatFile } from "../../chat-program/chat-file";
import type { OpenChat } from "../../chat-program/program";
import type { Secrets } from "../../chat-program/secrets";
import { forPi } from "./entries";
import { PI_FOLDER } from "./environment";
import { tellInOurWords } from "./failures";
import { type PluginName, plugin } from "./plugins";
import { signIns } from "./sign-ins";

/** What a build of the program brings beside this folder's. */
export interface PiOptions {
  /** pi's plugins: by name, or as they are. */
  readonly plugins?: readonly (PluginName | InlineExtension)[];
  /** Adds providers to pi's own. */
  readonly providers?: (models: ModelRuntime) => void;
  /** Settings of pi's beside the app's. */
  readonly settings?: Parameters<typeof SettingsManager.inMemory>[0];
  /** Where a provider is asked how full the person's plan is (`limits.ts`), in place of its own address. */
  readonly plansAt?: Readonly<Record<string, string>>;
}

const INSTRUCTIONS = `You are a coding agent in a chat of ${brand.name}, on the person's own computer. You help by reading files, running commands, and changing and writing files.

- Look before you change something, and check afterwards that it works.
- Name files by their paths.
- Keep your answers short and plain.`;

const createModels = ModelRuntime.create.bind(ModelRuntime);

/** The models of the person's sign-ins. */
export async function modelsOf({ providers }: PiOptions): Promise<ModelRuntime> {
  const models = await createModels({
    credentials: signIns,
    modelsPath: null,
    modelsStorePath: join(PI_FOLDER, "models-store.json"),
  });
  providers?.(models);
  return models;
}

/**
 * The models for a chat. Each is asked only once `hold` lets it, as a paused chat asks for nothing, and without the values
 * of the saved secrets, whoever asks and wherever in the request they stand.
 */
export async function openModels(
  options: PiOptions,
  { hold, secrets }: Pick<OpenChat, "hold" | "secrets">,
): Promise<ModelRuntime> {
  const models = await modelsOf(options);
  const stream = models.streamSimple.bind(models);
  models.streamSimple = (model, context, request) =>
    lazyStream(
      model,
      async () => {
        await hold(request?.signal);
        return stream(model, secrets.hidden(context), request);
      },
      undefined,
      request?.signal,
    );
  tellInOurWords(models, signIns);
  return models;
}

/** pi's settings for the chat and its helpers. */
export const settled = (settings: PiOptions["settings"]): SettingsManager =>
  SettingsManager.inMemory(
    {
      // Else pi sends a chat's last request again and again for half an hour after its last reply.
      cacheWarming: "off",
      // What was said during one step is all heard at the next.
      steeringMode: "all",
      ...settings,
    },
    { projectTrusted: false },
  );

export interface PiSession {
  readonly session: AgentSession;
  readonly manager: SessionManager;
  /** The entries of the chat's file it was given. */
  readonly given: readonly string[];
  /** The plugins it could not take, and why. */
  readonly missing: readonly { readonly path: string; readonly error: string }[];
  /** The model the chat had, where pi has it no more: pi's session has another one then, which nobody chose. */
  readonly gone: string | undefined;
}

/** What the app brings to a chat's session. */
interface OfTheApp extends Pick<OpenChat, "notes" | "instructions" | "secrets"> {
  /** What the chat's program does in it. */
  readonly ours: InlineExtension;
}

/** What a session of the chat is made from. */
export interface From {
  /** What came before this one of its entries; else all of it. */
  readonly before?: string;
  /** Another session of this chat's ends here, whose jobs go on in this one. */
  readonly anew?: boolean;
}

/** pi's session for the chat with this file. */
export async function openSession(
  file: ChatFile,
  models: ModelRuntime,
  { ours, notes, instructions: { files, skills }, secrets }: OfTheApp,
  { plugins = [], settings }: PiOptions,
  { before, anew = false }: From = {},
): Promise<PiSession> {
  const cwd = file.folder;
  const entries = await forPi(file, before);
  // pi goes on with this very list: what it adds is to be told from what it was given.
  const given = entries.map(({ id }) => id);
  const had = modelIn(file);
  // Named, or pi takes another provider's for one that is signed out, and says it nowhere.
  const model = had && models.getModel(had.provider, had.modelId);
  const manager = SessionManager.inMemory(cwd, undefined, entries);
  const settingsManager = settled(settings);
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir: PI_FOLDER,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    agentsFilesOverride: () => ({
      agentsFiles: files.map(({ path, text }) => ({ path, content: text })),
    }),
    skillsOverride: () => ({
      skills: skills.map(({ name, description, path, listed }) => ({
        name,
        description,
        filePath: path,
        baseDir: dirname(path),
        sourceInfo: createSyntheticSourceInfo(path, { source: "omp-app" }),
        disableModelInvocation: !listed,
      })),
      diagnostics: [],
    }),
    systemPrompt: INSTRUCTIONS,
    appendSystemPrompt: [notes],
    extensionFactories: [ours, ...(await Promise.all(plugins.map(plugin)))],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd,
    agentDir: PI_FOLDER,
    modelRuntime: models,
    ...(model === undefined ? {} : { model }),
    settingsManager,
    resourceLoader,
    sessionManager: manager,
    tools: offered(),
    customTools: [shellTool(cwd, secrets.filled)],
    sessionStartEvent: { type: "session_start", reason: anew ? "reload" : "startup" },
  });
  return {
    session,
    manager,
    given,
    missing: resourceLoader.getExtensions().errors,
    gone: had && model === undefined ? `${had.provider}/${had.modelId}` : undefined,
  };
}

/**
 * The model a chat goes on with: the last one chosen, also after what is to be said again, or, where a summary took that
 * entry's place, the last to answer.
 */
function modelIn({ entries }: ChatFile): { provider: string; modelId: string } | undefined {
  const chosen = entries.findLast((entry) => entry.type === "model_change");
  if (chosen !== undefined) {
    const slash = chosen.model.indexOf("/");
    return { provider: chosen.model.slice(0, slash), modelId: chosen.model.slice(slash + 1) };
  }
  const answer = entries.findLast(
    (entry) => entry.type === "message" && entry.message.role === "assistant",
  );
  if (answer?.type !== "message" || answer.message.role !== "assistant") return undefined;
  const { provider, model: modelId } = answer.message;
  return provider === undefined || modelId === undefined ? undefined : { provider, modelId };
}

/** Beside pi's four: those that search need a program each, and are left out where it is missing. */
function offered(): string[] {
  const has = (...names: string[]): boolean => names.some((name) => Bun.which(name) !== null);
  return [has("rg") ? "+grep" : "-grep", has("fd", "fdfind") ? "+find" : "-find", "+ls"];
}

/**
 * Runs commands as the person's own shell would: with nothing of pi's in the environment, nor its `bin/` in the PATH.
 * `filled`: gives a command the values of the secrets it names.
 */
export function shell(filled: Secrets["filled"]): ReturnType<typeof createLocalBashOperations> {
  const { exec } = createLocalBashOperations();
  return {
    exec: (command, cwd, options) =>
      exec(filled(command), cwd, { ...options, env: { ...process.env } }),
  };
}

function shellTool(cwd: string, filled: Secrets["filled"]) {
  return defineTool(
    createBashToolDefinition(cwd, {
      operations: shell(filled),
      // Its variables tell a program of the chat it runs in; omp's own commands read some by the same names.
      exposeSessionEnvironment: false,
    }) as unknown as ToolDefinition,
  );
}
