/**
 * Makes pi's session for a chat: with what the app chose for it and nothing that lies in a folder. pi's own way
 * (`createAgentSession` told nothing) reads plugins, MCP servers, skills, instructions, settings and models from the
 * person's pi folder and from the chat's, and trusts both.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type AgentSession,
  createAgentSession,
  createBashToolDefinition,
  createLocalBashOperations,
  DefaultResourceLoader,
  defineTool,
  type InlineExtension,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { ChatFile } from "../../chat-program/chat-file";
import { forPi } from "./entries";
import { PI_FOLDER } from "./environment";
import { SignIns } from "./sign-ins";

/** What a build of the program brings beside this folder's. */
export interface PiOptions {
  /** pi's plugins. */
  readonly plugins?: readonly InlineExtension[];
  /** Adds providers to pi's own. */
  readonly providers?: (models: ModelRuntime) => void;
  /** Settings of pi's beside the app's. */
  readonly settings?: Parameters<typeof SettingsManager.inMemory>[0];
}

const INSTRUCTIONS = `You are a coding agent in a chat of omp-app, on the person's own computer. You help by reading files, running commands, and changing and writing files.

- Look before you change something, and check afterwards that it works.
- Name files by their paths.
- Keep your answers short and plain.`;

/** The models of the person's sign-ins. */
export async function openModels({ providers }: PiOptions): Promise<ModelRuntime> {
  const models = await ModelRuntime.create({
    credentials: new SignIns(join(homedir(), ".pi", "agent", "auth.json")),
    modelsPath: null,
    modelsStorePath: join(PI_FOLDER, "models-store.json"),
  });
  providers?.(models);
  return models;
}

export interface PiSession {
  readonly session: AgentSession;
  readonly manager: SessionManager;
  /** The entries of the chat's file it was given. */
  readonly given: readonly string[];
}

/** pi's session for the chat with this file, or with what came `before` one of its entries; `ours` is what the chat's program does in it. */
export async function openSession(
  file: ChatFile,
  models: ModelRuntime,
  ours: InlineExtension,
  { plugins = [], settings }: PiOptions,
  before?: string,
): Promise<PiSession> {
  const cwd = file.folder;
  const entries = await forPi(file, before);
  // pi goes on with this very list: what it adds is to be told from what it was given.
  const given = entries.map(({ id }) => id);
  const manager = SessionManager.inMemory(cwd, undefined, entries);
  const settingsManager = SettingsManager.inMemory(
    {
      // Else pi sends a chat's last request again and again for half an hour after its last reply.
      cacheWarming: "off",
      // What was said during one step is all heard at the next.
      steeringMode: "all",
      ...settings,
    },
    { projectTrusted: false },
  );
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir: PI_FOLDER,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPrompt: INSTRUCTIONS,
    appendSystemPrompt: [],
    extensionFactories: [ours, ...plugins],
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
  return { session, manager, given };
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
