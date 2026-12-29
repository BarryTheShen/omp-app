/**
 * A chat on pi: its turns, its file and its queue are the app's (`chat-program/`), the agent is pi's SDK, inside this
 * program.
 *
 * pi has no pause. It is held in three places: before each request to a model, whoever makes it and before the sign-in's
 * token is read, as that one may run out during a pause; before a tool; and as a step's tools are done. There it is also
 * told what was said meanwhile, as a message of its own, which it then keeps.
 */
import { lazyStream } from "@earendil-works/pi-ai/api/lazy";
import type {
  AgentSession,
  AgentSessionEvent,
  ExtensionAPI,
  ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import type { ChatModel, ToolResultMessage } from "@omp-app/contracts/chat";
import type {
  ChatEvent,
  ChatHostMethod,
  ChatHostState,
  QueuedMessage,
} from "@omp-app/contracts/chat-host";
import type { ChatFile } from "../../chat-program/chat-file";
import { HostMethodError } from "../../chat-program/method-error";
import { NO_MODEL_HINT } from "../../chat-program/no-model";
import type { HarnessedChat, OpenChat } from "../../chat-program/program";
import { type Run, type RunEvent, TURNS_METHODS } from "../../chat-program/turns";
import { shown, shownCall } from "./forms";
import { AGAIN, Journal } from "./journal";
import { openModels, openSession, type PiOptions, shell } from "./session";
import { signInMethods } from "./sign-in";

export const PI = { harness: "pi", version: "1.12.0", features: ["typed"] };
export const PI_METHODS = [
  ...TURNS_METHODS,
  "set_model",
  "get_model_menu",
  "set_thinking_level",
  "get_available_thinking_levels",
  "compact",
  "bash",
  "abort_bash",
  "get_login_providers",
  "login",
  "cancel_sign_in",
  "get_provider_accounts",
  "logout_account",
] as const satisfies readonly ChatHostMethod[];

type Message = Extract<AgentSessionEvent, { type: "message_end" }>["message"];

export const piChat =
  (options: PiOptions = {}) =>
  async (chat: OpenChat): Promise<HarnessedChat> => {
    const models = await openModels(options);
    const pi = new PiChat(chat, models, options);
    await pi.open();
    return pi;
  };

class PiChat implements HarnessedChat {
  readonly #chat: OpenChat;
  readonly #models: ModelRuntime;
  readonly #options: PiOptions;
  /** What pi's session is of: the chat's file, until the chat begins anew. */
  #file!: ChatFile;
  #session!: AgentSession;
  #journal!: Journal;
  /** Has pi's session say something of its own; begins no run of the chat, as a plugin's message does. */
  #tell!: AgentSession["sendCustomMessage"];
  #say!: AgentSession["sendUserMessage"];
  #run: Run | undefined;
  /** What the person said and pi is still to take up, by its entries in the file. */
  readonly #asked: string[] = [];
  /** What a tool's result says for its card beside pi's own, by its call, until the result's message comes. */
  readonly #cards = new Map<string, Readonly<Record<string, unknown>>>();

  constructor(chat: OpenChat, models: ModelRuntime, options: PiOptions) {
    this.#chat = chat;
    this.#models = models;
    this.#options = options;
    this.methods = this.#answers();
    const stream = models.streamSimple.bind(models);
    models.streamSimple = (model, context, request) =>
      lazyStream(
        model,
        async () => {
          await chat.hold(request?.signal);
          return stream(model, context, request);
        },
        undefined,
        request?.signal,
      );
  }

  /** Makes pi's session of the chat's file. */
  async open(): Promise<void> {
    this.#file = this.#chat.file();
    const { session, manager, given } = await openSession(
      this.#file,
      this.#models,
      { name: "omp-app", factory: (pi) => this.#hook(pi) },
      this.#options,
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
    await session.bindExtensions({
      onError: ({ extensionPath, event, error }) =>
        this.#warn(`${extensionPath} failed at ${event}: ${error}`),
    });
    this.#journal.keep();
  }

  readonly state = (): Pick<
    ChatHostState,
    "model" | "thinkingLevel" | "contextUsage" | "isCompacting" | "autoCompactionEnabled"
  > => {
    const { model, thinkingLevel, isCompacting } = this.#session;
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
    };
  };

  readonly answer = async (run: Run): Promise<void> => {
    if (this.#chat.file() !== this.#file) {
      await this.#end();
      await this.open();
    }
    const asked = this.#lastSaid(run.messages.length);
    const [id] = asked.slice(-1);
    if (id !== undefined && this.#journal.has(id)) return this.#during(run, () => this.#again());
    // Another try of what pi never heard: it was refused before a run of pi's began.
    run.messages.slice(0, -1).forEach((message, at) => {
      this.#leave(message, asked[at]);
    });
    const message = run.messages.at(-1);
    if (message === undefined) return;
    let begun = false;
    await this.#during(run, async () => {
      if (id !== undefined) this.#asked.push(id);
      try {
        if (this.#session.model === undefined) throw new Error(NO_MODEL_HINT);
        await this.#session.prompt(message.text, {
          images: [...(message.images ?? [])],
          expandPromptTemplates: false,
          preflightResult: (what) => {
            begun = what === "started";
            // Stopped while pi made ready: until now there was nothing in it to stop.
            if (run.signal.aborted) void this.#session.abort();
          },
        });
      } finally {
        if (!begun) {
          this.#asked.length = 0;
          this.#leave(message, id);
        }
      }
    });
  };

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
      ...signInMethods(this.#models, this.#chat.frame),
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
    pi.on("tool_call", async () => void (await this.#run?.step()));
    pi.on("turn_end", async ({ message }) => {
      const run = this.#run;
      if (run === undefined || message.role !== "assistant") return;
      if (message.stopReason === "error" || message.stopReason === "aborted") return;
      const said = await run.step();
      this.#asked.push(...this.#lastSaid(said.length));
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

  /** Puts a message into pi's session that no run of pi's took up, so that it stands there as in the chat's file. */
  #leave({ text, images = [] }: QueuedMessage, id: string | undefined): void {
    const { sessionManager } = this.#session;
    const message = {
      role: "user" as const,
      content: [{ type: "text" as const, text }, ...images],
      timestamp: Date.now(),
    };
    if (id !== undefined) this.#journal.wrote(message, id);
    sessionManager.appendMessage(message);
    this.#journal.keep();
    this.#session.refreshContext();
  }

  /** The last messages a person said, by their entries. */
  #lastSaid(count: number): string[] {
    if (count === 0) return [];
    return this.#file.entries
      .filter((entry) => entry.type === "message" && entry.message.role === "user")
      .slice(-count)
      .map(({ id }) => id);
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

const named = ({ provider, id, name }: ChatModel): ChatModel => ({ provider, id, name });

/** What the app's card of a command reads that pi does not say in the result's details. */
function cardOf(event: Extract<AgentSessionEvent, { type: "tool_execution_end" }>): object & {
  readonly [field: string]: unknown;
} {
  if (event.toolName !== "bash") return {};
  const said = event.result?.structuredContent as { readonly exit_code?: number } | undefined;
  return {
    ...(event.durationMs === undefined ? {} : { wallTimeMs: Math.round(event.durationMs) }),
    ...(said?.exit_code ? { exitCode: said.exit_code } : {}),
  };
}
