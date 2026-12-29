/**
 * Makes pi's session for a chat: with what the app chose for it and nothing that lies in a folder. pi's own way
 * (`createAgentSession` told nothing) reads plugins, MCP servers, skills, instructions, settings and models from the
 * person's pi folder and from the chat's, and trusts both.
 */
import { homedir } from "node:os";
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
import type { Instructions } from "../../chat-program/instructions";
import { forPi } from "./entries";
import { PI_FOLDER } from "./environment";
import { type McpServers, mcp } from "./mcp";
import { type PluginName, plugin } from "./plugins";
import { SignIns } from "./sign-ins";

/** What a build of the program brings beside this folder's. */
export interface PiOptions {
  /** pi's plugins: by name, or as they are. */
  readonly plugins?: readonly (PluginName | InlineExtension)[];
  readonly servers?: McpServers;
  /** Adds providers to pi's own. */
  readonly providers?: (models: ModelRuntime) => void;
  /** Settings of pi's beside the app's. */
  readonly settings?: Parameters<typeof SettingsManager.inMemory>[0];
}

const INSTRUCTIONS = `You are a coding agent in a chat of ${brand.name}, on the person's own computer. You help by reading files, running commands, and changing and writing files.

- Look before you change something, and check afterwards that it works.
- Name files by their paths.
- Keep your answers short and plain.`;

const createModels = ModelRuntime.create.bind(ModelRuntime);

/** The models of the person's sign-ins, each asked only once `hold` lets it: a paused chat asks for nothing. */
export async function openModels({ providers }: PiOptions, hold: Hold): Promise<ModelRuntime> {
  const models = await createModels({
    credentials: new SignIns(join(homedir(), ".pi", "agent", "auth.json")),
    modelsPath: null,
    modelsStorePath: join(PI_FOLDER, "models-store.json"),
  });
  providers?.(models);
  const stream = models.streamSimple.bind(models);
  models.streamSimple = (model, context, request) =>
    lazyStream(
      model,
      async () => {
        await hold(request?.signal);
        return stream(model, context, request);
      },
      undefined,
      request?.signal,
    );
  return models;
}

/** Waits while the chat is paused; fails once it is stopped. */
type Hold = (signal?: AbortSignal) => Promise<void>;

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
}

/** What the app brings to a chat's session. */
interface OfTheApp {
  /** What the chat's program does in it. */
  readonly ours: InlineExtension;
  /** What the app tells every chat. */
  readonly notes: string;
  /** What the person wrote for their chats. */
  readonly instructions: Instructions;
}

/** pi's session for the chat with this file, or with what came `before` one of its entries. */
export async function openSession(
  file: ChatFile,
  models: ModelRuntime,
  { ours, notes, instructions: { files, skills } }: OfTheApp,
  { plugins = [], servers, settings }: PiOptions,
  before?: string,
): Promise<PiSession> {
  const cwd = file.folder;
  const entries = await forPi(file, before);
  // pi goes on with this very list: what it adds is to be told from what it was given.
  const given = entries.map(({ id }) => id);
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
    extensionFactories: [
      ours,
      ...(await Promise.all(plugins.map(plugin))),
      ...(servers === undefined ? [] : [mcp(servers)]),
    ],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd,
    agentDir: PI_FOLDER,
    modelRuntime: models,
    settingsManager,
    resourceLoader,
    sessionManager: manager,
    tools: offered(),
    customTools: [shellTool(cwd)],
  });
  return { session, manager, given, missing: resourceLoader.getExtensions().errors };
}

/** Beside pi's four: those that search need a program each, and are left out where it is missing. */
function offered(): string[] {
  const has = (...names: string[]): boolean => names.some((name) => Bun.which(name) !== null);
  return [has("rg") ? "+grep" : "-grep", has("fd", "fdfind") ? "+find" : "-find", "+ls"];
}

/** Runs commands as the person's own shell would: with nothing of pi's in the environment, nor its `bin/` in the PATH. */
export function shell(): ReturnType<typeof createLocalBashOperations> {
  const { exec } = createLocalBashOperations();
  return {
    exec: (command, cwd, options) => exec(command, cwd, { ...options, env: { ...process.env } }),
  };
}

function shellTool(cwd: string) {
  return defineTool(
    createBashToolDefinition(cwd, {
      operations: shell(),
      // Its variables tell a program of the chat it runs in; omp's own commands read some by the same names.
      exposeSessionEnvironment: false,
    }) as unknown as ToolDefinition,
  );
}
