/**
 * Makes pi's session for a chat or for one of its helpers: with what the app chose for it and nothing that lies in a
 * folder. pi's own way (`createAgentSession` told nothing) reads plugins, MCP servers, skills, instructions, settings and
 * models from the person's pi folder and from the chat's, and trusts both.
 */
import { dirname, join } from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { lazyStream } from "@earendil-works/pi-ai/api/lazy";
import {
  type AgentSession,
  type CreateAgentSessionOptions,
  createAgentSession,
  createBashToolDefinition,
  createLocalBashOperations,
  createReadToolDefinition,
  createSyntheticSourceInfo,
  DefaultResourceLoader,
  defineTool,
  type ExtensionAPI,
  type InlineExtension,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { brand } from "@omp-app/contracts/brand";
import type { ChatFile } from "../../chat-program/chat-file";
import type { HelperKind } from "../../chat-program/helper-kinds";
import type { Rule } from "../../chat-program/instructions";
import type { OpenChat } from "../../chat-program/program";
import { chatById, chatFolders, saidIn, turnsOf } from "../../chat-program/said-in";
import type { Secrets } from "../../chat-program/secrets";
import type { ModelWindow } from "../../chat-program/summed-up";
import { forPi } from "./entries";
import { PI_FOLDER } from "./environment";
import { tellInOurWords } from "./failures";
import type { Asks } from "./helper";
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

const OF_A_HELPER = `You help a coding agent with one piece of its work. Do it with your tools, then say shortly what you did and found, with the paths of the files.

- Nobody answers a question of yours: decide, and say what you decided.
- Your last message is all that the agent reads of your work.
- What the user wrote for their chats holds for your work too. What it says about talking with the user is the agent's part.`;

/** The rules the agent is to look up, as it is told of them. */
const listed = (rules: readonly Rule[]): string[] =>
  rules.length === 0
    ? []
    : [
        `The user wrote rules for some of the work. Read a rule's file before you do what it is about:\n${rules
          .map(({ name, description, globs, path }) => {
            const files = globs.length === 0 ? "" : ` (${globs.join(", ")})`;
            return `- ${name}${files}: ${description} (${path})`;
          })
          .join("\n")}`,
      ];

/** The models of the person's sign-ins. */
export async function modelsOf({ providers }: PiOptions): Promise<ModelRuntime> {
  const models = await ModelRuntime.create({
    credentials: signIns,
    modelsPath: null,
    modelsStorePath: join(PI_FOLDER, "models-store.json"),
  });
  providers?.(models);
  return models;
}

/** What the person asks beside the chat, by its signal: a paused chat answers that too. */
export const askedBeside = new WeakSet<AbortSignal>();

/**
 * The models for a chat. Each is asked only once `hold` lets it, as a paused chat asks for nothing, and without the values
 * of the saved secrets, whoever asks and wherever in the request they stand.
 *
 * On a plan, a provider is to keep what it reads of a chat for an hour where it can, as its own program asks it to. Else it
 * forgets it in five minutes: the message that comes after a coffee then has the whole chat read anew, ten times as dear.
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
        const signal = request?.signal;
        if (signal === undefined || !askedBeside.has(signal)) await hold(signal);
        const forAnHour =
          request?.cacheRetention === undefined &&
          model.promptCache?.long !== undefined &&
          models.isUsingSubscription(model.provider);
        return stream(
          model,
          secrets.hidden(context),
          forAnHour ? { ...request, cacheRetention: "long" } : request,
        );
      },
      undefined,
      request?.signal,
    );
  tellInOurWords(models, signIns);
  return models;
}

/** pi's settings for a chat or a helper. */
function settled(
  settings: PiOptions["settings"],
  { summedUpAt }: Pick<OpenChat, "summedUpAt">,
): SettingsManager {
  const manager = SettingsManager.inMemory(
    {
      // Else pi sends a chat's last request again and again for half an hour after its last reply.
      cacheWarming: "off",
      // What was said during one step is all heard at the next.
      steeringMode: "all",
      ...settings,
    },
    { projectTrusted: false },
  );
  const set = manager.getCompactionSettings.bind(manager);
  // pi itself has a chat fill its model's window but for so many tokens, the same for every model.
  manager.getCompactionSettings = (named) => {
    if (named === undefined) return set(named);
    // Its session asks with the whole model.
    const model = named as ModelWindow;
    const at = summedUpAt(model);
    return at === null
      ? { ...set(model), enabled: false }
      : { ...set(model), reserveTokens: model.contextWindow - at };
  };
  return manager;
}

export interface PiSession {
  readonly session: AgentSession;
  readonly manager: SessionManager;
  /** The entries of the chat's file it was given. */
  readonly given: readonly string[];
  /** The plugins it could not take, and why. */
  readonly missing: readonly { readonly path: string; readonly error: string }[];
}

/** pi's session of a chat. */
interface ChatSession extends PiSession {
  /** The model the chat had, where pi has it no more: pi's session has another one then, which nobody chose. */
  readonly gone: string | undefined;
}

/** What the app brings to a session, a chat's and a helper's alike. */
type OfTheApp = Pick<OpenChat, "instructions" | "secrets" | "summedUpAt">;

/** What it brings to a chat's. */
interface OfTheChat extends OfTheApp, Pick<OpenChat, "notes"> {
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
  { ours, notes, ...app }: OfTheChat,
  { plugins = [], settings }: PiOptions,
  { before, anew = false }: From = {},
): Promise<ChatSession> {
  const { model: had, thinkingLevel } = file.setTo;
  // Named, or pi takes another provider's for one that is signed out, and says it nowhere.
  const model = had === undefined ? undefined : modelBy(models, had);
  const made = await sessionOf(
    file,
    { ...app, settings, ...(before === undefined ? {} : { before }) },
    {
      systemPrompt: app.instructions.system ?? INSTRUCTIONS,
      appendSystemPrompt: [notes, ...listed(app.instructions.rules)],
      extensionFactories: [ours, ...(await Promise.all(plugins.map(plugin)))],
    },
    {
      modelRuntime: models,
      ...(model === undefined ? {} : { model }),
      // pi itself would look for it only where something was said already.
      ...(thinkingLevel === undefined
        ? {}
        : { thinkingLevel: (thinkingLevel ?? "off") as ThinkingLevel }),
      sessionStartEvent: { type: "session_start", reason: anew ? "reload" : "startup" },
    },
  );
  return { ...made, gone: model === undefined ? had : undefined };
}

/** What a session of a helper's is made from. */
export interface OfAHelper extends Pick<OfTheApp, "instructions"> {
  readonly file: ChatFile;
  readonly asks: Asks;
  readonly kind: HelperKind | undefined;
}

/** pi's session for a helper. Of the chat's plugins it has the web's alone. */
export const openHelper = async (
  { file, asks: { model, thinkingLevel }, instructions, kind }: OfAHelper,
  models: ModelRuntime,
  hook: (pi: ExtensionAPI) => void,
  { secrets, summedUpAt }: Omit<OfTheApp, "instructions">,
  { plugins = [], settings }: PiOptions,
): Promise<PiSession> =>
  sessionOf(
    file,
    { instructions, secrets, summedUpAt, settings },
    {
      systemPrompt: [instructions.system, OF_A_HELPER, kind?.instructions]
        .filter(Boolean)
        .join("\n\n"),
      appendSystemPrompt: listed(instructions.rules),
      extensionFactories: [
        { name: brand.name, factory: hook },
        ...(plugins.includes("web") ? [await plugin("web")] : []),
      ],
    },
    { modelRuntime: models, model, thinkingLevel },
  );

async function sessionOf(
  file: ChatFile,
  {
    before,
    settings,
    instructions: { files, skills },
    secrets,
    summedUpAt,
  }: OfTheApp & Pick<PiOptions, "settings"> & Pick<From, "before">,
  told: Partial<ConstructorParameters<typeof DefaultResourceLoader>[0]>,
  asks: CreateAgentSessionOptions,
): Promise<PiSession> {
  const cwd = file.folder;
  const entries = await forPi(file, before);
  // pi goes on with this very list: what it adds is to be told from what it was given.
  const given = entries.map(({ id }) => id);
  const manager = SessionManager.inMemory(cwd, undefined, entries);
  const settingsManager = settled(settings, { summedUpAt });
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
    ...told,
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    ...asks,
    cwd,
    agentDir: PI_FOLDER,
    settingsManager,
    resourceLoader,
    sessionManager: manager,
    tools: offered(),
    customTools: [readTool(cwd), shellTool(cwd, secrets.filled)],
  });
  return { session, manager, given, missing: resourceLoader.getExtensions().errors };
}

/** A model by its name in a chat's file. */
function modelBy(models: ModelRuntime, name: string): ReturnType<ModelRuntime["getModel"]> {
  const slash = name.indexOf("/");
  return models.getModel(name.slice(0, slash), name.slice(slash + 1));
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

/** pi's own, which reads what was said in another chat too, by the address that omp has for it. */
function readTool(cwd: string) {
  const own = createReadToolDefinition(cwd);
  const ours: typeof own = {
    ...own,
    description: `${own.description} \`session://<id>\` is another chat of the user's, by its id.`,
    execute: async (call, params, ...more) => {
      const [, id, turns] =
        /^session:\/\/([^/?#\s]+)(?:\?turns=([^&#]*))?$/.exec(params.path) ?? [];
      if (id === undefined) return own.execute(call, params, ...more);
      const chat = await chatById(chatFolders(process.env), id);
      if (chat === null) throw new Error(`The user has no chat with the id ${id}.`);
      const said = Buffer.from(
        await saidIn(chat, id, turns === undefined ? undefined : turnsOf(turns)),
      );
      // Its lines are counted and cut as a file's.
      const lines = createReadToolDefinition(cwd, {
        operations: {
          access: async () => {},
          readFile: async () => said,
          detectImageMimeType: async () => null,
        },
      });
      return lines.execute(call, params, ...more);
    },
  };
  return defineTool(ours as unknown as ToolDefinition);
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
