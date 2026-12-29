/**
 * A chat on pi: its turns, its file and its queue are the app's (`chat-program/`), the agent is pi's SDK, inside this
 * program.
 *
 * pi has no pause. It is held in three places: before each request to a model, whoever makes it and before the sign-in's
 * token is read, as that one may run out during a pause; before a tool; and as a step's tools are done. There it is also
 * told what was said meanwhile, as a message of its own, which it then keeps.
 */
import type {
  AgentSession,
  AgentSessionEvent,
  ExtensionAPI,
  ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import type { ChatModel, ToolResultMessage } from "@omp-app/contracts/chat";
import {
  type ChatEvent,
  type ChatHostState,
  providerWord,
  type QueuedMessage,
  signedOutWords,
} from "@omp-app/contracts/chat-host";
import type { ChatFile } from "../../chat-program/chat-file";
import { HostMethodError } from "../../chat-program/method-error";
import { NO_MODEL_HINT } from "../../chat-program/no-model";
import type { HarnessedChat, HarnessWays, OpenChat } from "../../chat-program/program";
import type { Run, RunEvent } from "../../chat-program/turns";
import { AppTools } from "./app-tools";
import { counting } from "./entries";
import { shown, shownCall } from "./forms";
import { giveHelpers } from "./helpers";
import { Jobs } from "./jobs";
import { AGAIN, Journal } from "./journal";
import { openModels, openSession, type PiOptions, settled, shell } from "./session";
import { signInMethods } from "./sign-in";
import { phasesOf, todosOf } from "./todos";

type Message = Extract<AgentSessionEvent, { type: "message_end" }>["message"];

export const PI_WAYS: HarnessWays = { traits: { ownTodos: true }, counting };

export const piChat =
  (options: PiOptions = {}) =>
  async (chat: OpenChat): Promise<HarnessedChat> => {
    const hold = (signal?: AbortSignal): Promise<void> => chat.hold(signal);
    const models = await openModels(options, hold);
    if (options.plugins?.includes("helpers") === true)
      giveHelpers({
        models: () => openModels(options, hold),
        settings: () => settled(options.settings),
        hold,
      });
    const pi = new PiChat(chat, models, options);
    await pi.open();
    return pi;
  };

class PiChat implements HarnessedChat {
  readonly #chat: OpenChat;
  readonly #models: ModelRuntime;
  readonly #options: PiOptions;
  readonly #tools: AppTools;
  /** What pi's session is of: the chat's file, until the chat begins anew. */
  #file!: ChatFile;
  #session!: AgentSession;
  #journal!: Journal;
  #jobs!: Jobs;
  /** Has pi's session say something of its own; begins no run of the chat, as a plugin's message does. */
  #tell!: AgentSession["sendCustomMessage"];
  #say!: AgentSession["sendUserMessage"];
  #run: Run | undefined;
  /** pi's session is not the chat any more: it is made anew before the next run. */
  #stale = false;
  /** What the person said and pi is still to take up, by its entries in the file. */
  readonly #asked: string[] = [];
  /** What a tool's result says for its card beside pi's own, by its call, until the result's message comes. */
  readonly #cards = new Map<string, Readonly<Record<string, unknown>>>();

  constructor(chat: OpenChat, models: ModelRuntime, options: PiOptions) {
    this.#chat = chat;
    this.#models = models;
    this.#options = options;
    this.#tools = new AppTools(chat.tools);
    this.methods = this.#answers();
  }

  /** Makes pi's session of the chat's file; `before`: with what came before this entry, which is about to be said. */
  async open(before?: string): Promise<void> {
    this.#file = this.#chat.file();
    this.#stale = false;
    const { session, manager, given, missing } = await openSession(
      this.#file,
      this.#models,
      { ours: { name: "omp-app", factory: (pi) => this.#hook(pi) }, notes: this.#chat.notes },
      this.#options,
      before,
    );
    this.#session = session;
    this.#journal = new Journal(this.#file, manager, given);
    this.#tell = session.sendCustomMessage.bind(session);
    this.#say = session.sendUserMessage.bind(session);
    // A plugin that has pi answer while nothing runs (a background job is done): a run of the chat.
    session.sendCustomMessage = async (message, how) => {
      const begins = how?.triggerTurn === true && how.deliverAs !== "nextTurn";
      if (!begins || session.isStreaming) return this.#tell(message, how);
      this.#chat.begin((run) => this.#during(run, () => this.#tell(message, how)));
    };
    session.sendUserMessage = async (content, how) => {
      if (session.isStreaming) return this.#say(content, how);
      this.#chat.begin((run) => this.#during(run, () => this.#say(content, how)));
    };
    session.subscribe((event) => this.#hear(event));
    for (const { path, error } of missing) this.#warn(`${path} is missing: ${error}`);
    await session.bindExtensions({
      onError: ({ extensionPath, event, error }) =>
        this.#warn(`${extensionPath} failed at ${event}: ${error}`),
    });
    this.#journal.keep();
  }

  readonly state = (): Pick<
    ChatHostState,
    | "model"
    | "thinkingLevel"
    | "contextUsage"
    | "isCompacting"
    | "autoCompactionEnabled"
    | "todoPhases"
  > => {
    const { thinkingLevel, isCompacting } = this.#session;
    const model = modelOf(this.#session);
    const usage = this.#session.getContextUsage();
    return {
      ...(model === undefined ? {} : { model: named(model) }),
      thinkingLevel,
      ...(typeof usage?.tokens === "number"
        ? {
            contextUsage: {
              tokens: usage.tokens,
              contextWindow: usage.contextWindow,
              percent: usage.percent ?? 0,
            },
          }
        : {}),
      isCompacting,
      autoCompactionEnabled: true,
      todoPhases: todosOf(this.#chat.file()),
    };
  };

  readonly works = (): boolean => this.#jobs.running > 0;

  readonly answer = async (run: Run): Promise<void> => {
    const message = run.messages.at(-1);
    if (message === undefined) return;
    const file = this.#chat.file();
    const id = lastSaid(file, 1)[0];
    if (this.#stale || file !== this.#file || modelOf(this.#session) === undefined) {
      await this.#end();
      await this.open(id);
    }
    await this.#during(run, async () => {
      await this.#checkSignIn();
      if (id !== undefined && this.#journal.has(id)) await this.#again();
      else await this.#ask(message, id, run.signal);
    });
  };

  /** Has pi answer a message, the chat's entry by this id. */
  async #ask({ text, images = [] }: QueuedMessage, id: string | undefined, signal: AbortSignal) {
    if (id !== undefined) this.#asked.push(id);
    // Until pi has begun, it has not taken the message: the next try begins with another session.
    this.#stale = true;
    await this.#session.prompt(text, {
      images: [...images],
      expandPromptTemplates: false,
      preflightResult: () => {
        this.#stale = false;
        // Stopped while pi made ready: until now there was nothing in it to stop.
        if (signal.aborted) void this.#session.abort();
      },
    });
  }

  readonly methods: HarnessedChat["methods"];

  #answers(): HarnessedChat["methods"] {
    return {
      set_model: async ({ provider, modelId }) => {
        const model = this.#models.getModel(provider, modelId);
        if (model === undefined) throw new Error(`Model not found: ${provider}/${modelId}`);
        await this.#session.setModel(model);
        this.#journal.keep();
        this.#chat.frame.emit({ type: "config_update", model: named(model) });
        return named(model);
      },
      get_model_menu: async () => ({
        models: (await this.#models.getAvailable()).map(({ provider, id, name }) => ({
          provider,
          modelId: id,
          name,
        })),
        recent: [],
      }),
      set_thinking_level: async ({ level }) => {
        if (level === "auto" || level === "inherit" || level === "persistent")
          throw new HostMethodError("invalid_params", `pi has no thinking level "${level}".`);
        this.#session.setThinkingLevel(level);
        this.#journal.keep();
        return {};
      },
      get_available_thinking_levels: async () => ({
        levels: this.#session.getAvailableThinkingLevels(),
      }),
      compact: ({ customInstructions }) =>
        this.#chat.alone(async (signal) => {
          const stop = (): void => this.#session.abortCompaction();
          signal.addEventListener("abort", stop, { once: true });
          await this.#session.compact(customInstructions);
          return {};
        }),
      bash: async ({ command, excludeFromContext = false }) => {
        const { output, exitCode, cancelled, truncated } = await this.#session.executeBash(
          command,
          undefined,
          { excludeFromContext, operations: shell() },
        );
        this.#journal.keep();
        return { output, exitCode, cancelled, truncated };
      },
      abort_bash: async () => {
        this.#session.abortBash();
        return {};
      },
      set_thread_tools: async ({ tools }) => ({ toolNames: this.#tools.renew(tools) }),
      get_jobs: async ({ recentLimit }) => ({ jobs: await this.#jobs.list(recentLimit) }),
      inspect_job: async ({ jobId }) => ({ job: await this.#jobs.inspect(jobId) }),
      cancel_job: async ({ jobId }) => ({ cancelled: await this.#jobs.cancel(jobId) }),
      ...signInMethods(this.#models, this.#chat),
    };
  }

  readonly outsideTheOrder: HarnessedChat["outsideTheOrder"] = [
    "bash",
    "abort_bash",
    "compact",
    "login",
    "cancel_sign_in",
  ];

  readonly close = async (): Promise<void> => {
    await this.#end();
    // A token that is being renewed is saved first: the old one is spent.
    await this.#models.dispose();
  };

  async #end(): Promise<void> {
    this.#session.abortBash();
    await this.#session.abort();
    await this.#session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    this.#session.dispose();
  }

  /** Where the chat's program takes part in pi's work. */
  #hook(pi: ExtensionAPI): void {
    this.#tools.register(pi);
    this.#jobs = new Jobs(pi.events, this.#chat.settle);
    pi.on("tool_call", async () => void (await this.#run?.step()));
    pi.on("turn_end", async ({ message }) => {
      const run = this.#run;
      if (run === undefined || message.role !== "assistant") return;
      if (message.stopReason === "error" || message.stopReason === "aborted") return;
      const said = await run.step();
      this.#asked.push(...lastSaid(this.#file, said.length));
      for (const { text, images = [] } of said)
        await this.#say([{ type: "text", text }, ...images], { deliverAs: "steer" });
    });
    // After a stop pi still sums up a chat that is over its limit, for a request that never comes.
    pi.on("session_before_compact", () => ({ cancel: this.#run?.signal.aborted === true }));
    // What makes pi's session run once more is no word of the chat's.
    pi.on("context", ({ messages }) => {
      const said = messages.filter(
        (message) => message.role !== "custom" || message.customType !== AGAIN,
      );
      return said.length === messages.length ? undefined : { messages: said };
    });
  }

  /** Fails, in the app's words, where pi would name commands of its terminal: nobody is signed in. */
  async #checkSignIn(): Promise<void> {
    const model = modelOf(this.#session);
    if (model !== undefined && (await this.#models.checkAuth(model.provider)) !== undefined) return;
    // pi has not heard the message.
    this.#stale = true;
    if (model === undefined) throw new Error(NO_MODEL_HINT);
    const provider = this.#models.getProvider(model.provider);
    const listed = provider?.auth.oauth?.name ?? provider?.name;
    throw new Error(signedOutWords(providerWord(model.provider, listed)));
  }

  /** A run of the chat, while pi does `work`. */
  async #during(run: Run, work: () => Promise<unknown>): Promise<void> {
    const stop = (): void => void this.#session.abort();
    this.#run = run;
    run.signal.addEventListener("abort", stop, { once: true });
    try {
      run.signal.throwIfAborted();
      await work();
    } finally {
      run.signal.removeEventListener("abort", stop);
      this.#journal.keep();
      this.#cards.clear();
      this.#run = undefined;
    }
  }

  /**
   * Has pi ask again for what its session ends with. Its agent's own `continue` would begin a run that the session knows
   * nothing of; a message that says nothing begins one it does. A reply that failed is in no request.
   */
  async #again(): Promise<void> {
    const nothing = { customType: AGAIN, content: "", display: false };
    await this.#tell(nothing, { triggerTurn: true });
  }

  #warn(message: string): void {
    this.#chat.frame.emit({ type: "notice", level: "warning", message });
  }

  /** What pi's session tells, told to the chat. */
  #hear(event: AgentSessionEvent): void {
    this.#journal.keep();
    const emit = (told: RunEvent): void => this.#run?.emit(told);
    switch (event.type) {
      case "message_start":
        if (event.message.role === "assistant" || event.message.role === "toolResult")
          emit({ type: "message_start", message: this.#shown(event.message) } as RunEvent);
        return;
      case "message_update":
        emit({ ...event, message: this.#shown(event.message) } as RunEvent);
        return;
      case "message_end":
        this.#ended(event.message);
        return;
      case "tool_execution_start":
      case "tool_execution_update": {
        const { name, args } = shownCall(event.toolName, event.args);
        emit({ ...event, toolName: name, args });
        return;
      }
      case "tool_execution_end": {
        const card = cardOf(event);
        this.#cards.set(event.toolCallId, card);
        const { name } = shownCall(event.toolName, {});
        const result = { ...event.result, details: { ...event.result?.details, ...card } };
        emit({ ...event, toolName: name, result });
        return;
      }
      case "compaction_start":
        this.#beside({
          type: "auto_compaction_start",
          reason: event.reason === "overflow" ? "overflow" : "threshold",
        });
        return;
      case "compaction_end":
        this.#beside({
          type: "auto_compaction_end",
          aborted: event.aborted,
          ...(event.result === undefined ? {} : { result: event.result }),
        });
        if (event.errorMessage !== undefined) this.#warn(event.errorMessage);
        return;
      case "auto_retry_start":
      case "auto_retry_end":
        emit(event);
        return;
      case "thinking_level_changed":
        this.#beside({ type: event.type, thinkingLevel: event.level });
        return;
    }
  }

  /** Tells what may also be while no run is. */
  #beside(event: RunEvent & ChatEvent): void {
    this.#chat.frame.emit(event);
  }

  #ended(message: Message): void {
    switch (message.role) {
      case "user": {
        const id = this.#asked.shift();
        if (id !== undefined) {
          this.#journal.wrote(message, id);
          return;
        }
        // A plugin said it, in the person's place.
        const said = { ...message, attribution: "agent" as const };
        this.#run?.emit({ type: "message_start", message: said });
        this.#run?.emit({ type: "message_end", message: said });
        this.#journal.wrote(message);
        return;
      }
      case "assistant":
      case "toolResult":
        this.#run?.emit({ type: "message_end", message: this.#shown(message) } as RunEvent);
        this.#journal.wrote(message);
        return;
      case "custom":
        // Its entry is the journal's: here it only shows.
        if (message.display)
          this.#chat.frame.emit({ type: "message_end", message, messageId: crypto.randomUUID() });
        return;
    }
  }

  #shown<Said extends Message>(message: Said): Said {
    if (message.role === "assistant" && message.stopReason === "aborted")
      return shown({ ...message, errorMessage: "Stopped" } as never);
    if (message.role !== "toolResult") return shown(message as never);
    const details = {
      ...(message.details as object | undefined),
      ...this.#cards.get(message.toolCallId),
    };
    return shown({ ...message, details } as ToolResultMessage) as unknown as Said;
  }
}

/** The last messages a person said in a chat, by their entries. */
function lastSaid(file: ChatFile, count: number): string[] {
  if (count === 0) return [];
  return file.entries
    .filter((entry) => entry.type === "message" && entry.message.role === "user")
    .slice(-count)
    .map(({ id }) => id);
}

/** The model of pi's session: one by the provider "unknown" stands for none. */
const modelOf = ({ model }: AgentSession): AgentSession["model"] =>
  model?.provider === "unknown" ? undefined : model;

const named = ({ provider, id, name }: ChatModel): ChatModel => ({ provider, id, name });

/** What the app's card of a command reads that pi does not say in the result's details. */
function cardOf(event: Extract<AgentSessionEvent, { type: "tool_execution_end" }>): object & {
  readonly [field: string]: unknown;
} {
  if (event.toolName === "todo") return { phases: phasesOf(event.result?.details?.tasks) };
  if (event.toolName !== "bash") return {};
  const said = event.result?.structuredContent as { readonly exit_code?: number } | undefined;
  return {
    ...(event.durationMs === undefined ? {} : { wallTimeMs: Math.round(event.durationMs) }),
    ...(said?.exit_code ? { exitCode: said.exit_code } : {}),
  };
}
