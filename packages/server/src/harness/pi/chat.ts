/**
 * A chat on pi: its turns, its file and its queue are the app's (`chat-program/`), the agent is pi's SDK, inside this
 * program.
 *
 * pi has no pause. It is held in three places: before each request to a model, whoever makes it and before the sign-in's
 * token is read, as that one may run out during a pause; before a tool; and as a step's tools are done. There it is also
 * told what was said meanwhile, as a message of its own, which it then keeps.
 */
import { dirname, join } from "node:path";
import type {
  AgentSession,
  AgentSessionEvent,
  ExtensionAPI,
  ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import { brand } from "@omp-app/contracts/brand";
import type { ChatMessage, ChatModel } from "@omp-app/contracts/chat";
import {
  type ChatEvent,
  type ChatHostState,
  noModelWords,
  type QueuedMessage,
} from "@omp-app/contracts/chat-host";
import type { ChatFile } from "../../chat-program/chat-file";
import { type Skill, withSkillPath } from "../../chat-program/instructions";
import { lastMessagesAfter } from "../../chat-program/last-messages";
import type { LeftNotice } from "../../chat-program/left-notices";
import { RECALLED } from "../../chat-program/memory";
import { HostMethodError } from "../../chat-program/method-error";
import { modelGoneWords } from "../../chat-program/model-gone";
import { pageTools } from "../../chat-program/page-tools";
import type { HarnessedChat, HarnessWays, OpenChat } from "../../chat-program/program";
import type { SideQuestion } from "../../chat-program/side-questions";
import type { Run, RunEvent } from "../../chat-program/turns";
import { AppTools } from "./app-tools";
import { answerBeside } from "./beside";
import { Cards, type PiMessage } from "./cards";
import { counting, keptFrom, picturesOf } from "./entries";
import { keepJobsIn } from "./environment";
import { signedOutOf } from "./failures";
import { noticeOf } from "./forms";
import { type Asks, hideResults, type Refused } from "./helper";
import { HelperChats } from "./helper-chats";
import { registerHelperTools } from "./helpers";
import { Jobs } from "./jobs";
import { AGAIN, Journal } from "./journal";
import { firstOf } from "./kinds";
import { McpTools } from "./mcp";
import {
  askedBeside,
  type From,
  openHelper,
  openModels,
  openSession,
  type PiOptions,
  shell,
} from "./session";
import { signInMethods } from "./sign-in";
import { onSignIn } from "./signed-in";
import { taskOf, todosOf } from "./todos";

export const PI_WAYS: HarnessWays = {
  traits: { ownTodos: true, quietSummary: true },
  counting,
  mcpServers: true,
  browser: true,
};
/** The tools whose calls get the values of the secrets they name (`shellTool`). */
const COMMANDS = ["bash"];

export const piChat =
  (options: PiOptions = {}) =>
  async (chat: OpenChat): Promise<HarnessedChat> => {
    const models = await openModels(options, chat);
    const pi = new PiChat(chat, models, options);
    await pi.open();
    await pi.helpers.findUntold();
    // Once the server knows the chat: until then it hears nothing of it.
    setImmediate(() => {
      pi.tellNoModel();
      pi.tellOfHelpers();
    });
    return pi;
  };

class PiChat implements HarnessedChat {
  readonly helpers: HelperChats;
  readonly #chat: OpenChat;
  readonly #models: ModelRuntime;
  readonly #options: PiOptions;
  readonly #tools: AppTools;
  readonly #mcpTools: McpTools;
  /** What pi's session is of: the chat's file, until the chat begins anew. */
  #file!: ChatFile;
  #session!: AgentSession;
  #journal!: Journal;
  #jobs!: Jobs;
  /** Has pi's session say something of its own; begins no run of the chat, as a plugin's message does. */
  #tell!: AgentSession["sendCustomMessage"];
  #say!: AgentSession["sendUserMessage"];
  #run: Run | undefined;
  /** A run that tells the chat of its helpers' ends is to begin as soon as it may. */
  #reporting = false;
  /** The chat's model, where pi has it no more, until another is chosen. */
  #gone: string | undefined;
  /** pi's session is not the chat any more: it is made anew before the next run. */
  #stale = false;
  /** The summary under way is one nobody asked for. */
  #unasked = false;
  /** What the person said and pi is still to take up, by its entries in the file. */
  readonly #asked: string[] = [];
  /** Notices of the app's that are not in the chat yet, each with what is to be told once it is. */
  readonly #toLeave: { readonly notice: LeftNotice; readonly there: () => void }[] = [];
  readonly #cards: Cards;
  /** pi's session is made anew, or given other tools, by one at a time. */
  #renewing: Promise<unknown> = Promise.resolve();
  readonly #signIns: ReturnType<typeof signInMethods>;
  readonly #heard: ReturnType<typeof onSignIn>;

  constructor(chat: OpenChat, models: ModelRuntime, options: PiOptions) {
    this.#chat = chat;
    this.#models = models;
    this.#options = options;
    this.#tools = new AppTools(chat.tools);
    this.#mcpTools = new McpTools({
      servers: chat.mcpServers,
      file: chat.file,
      hidden: chat.secrets.hidden,
      notice: (message) => this.#warn(message),
    });
    this.helpers = new HelperChats({
      chat,
      open: (helper, hook) => openHelper(helper, models, hook, chat, options),
      ready: (tool, args, skills) => this.#ready(tool, args, skills),
      own: this.#own,
      asks: async (names, level) => {
        if (names.length === 0) return undefined;
        const found = firstOf(names, await models.getAvailable(), this.#model()?.provider);
        const { thinkingLevel } = this.#session;
        return (
          found && {
            model: found.model,
            thinkingLevel: found.thinkingLevel ?? level ?? thinkingLevel,
          }
        );
      },
      models: async () =>
        (await models.getAvailable()).map(({ provider, id }) => `${provider}/${id}`),
      ended: this.#reportHelpers,
    });
    this.#cards = new Cards({ task: (id) => taskOf(chat.file(), id) });
    this.#signIns = signInMethods(models, chat, () => this.#takeUp());
    this.#heard = onSignIn(dirname(dirname(chat.file().path)), () => this.#takeUp());
    this.methods = this.#answers();
  }

  /** Makes pi's session of the chat's file: with all of it, or with what came before an entry that is about to be said. */
  async open(from?: From): Promise<void> {
    this.#file = this.#chat.file();
    this.#stale = true;
    // Beside the chat's file, as omp keeps such: it goes when the chat is deleted.
    keepJobsIn(join(this.#file.helpers, "jobs"));
    const { notes, instructions, secrets, summedUpAt } = this.#chat;
    const { session, manager, given, missing, gone } = await openSession(
      this.#file,
      this.#models,
      {
        ours: { name: brand.name, factory: (pi) => this.#hook(pi) },
        notes,
        instructions,
        secrets,
        summedUpAt,
      },
      this.#options,
      from,
    );
    this.#session = session;
    this.#gone = gone;
    this.#stale = false;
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
    const model = this.#model();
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
      autoCompactionEnabled: model === undefined || this.#chat.summedUpAt(model) !== null,
      todoPhases: todosOf(this.#chat.file()),
    };
  };

  readonly works = (): boolean => this.#jobs.running > 0 || this.helpers.busy;

  readonly replay = (): void => {
    this.tellNoModel();
    this.helpers.replay();
  };

  /** Says of a chat without a model that it needs a sign-in, before anybody writes to it in vain. */
  readonly tellNoModel = (): void => {
    if (this.#hasNone) this.#warn(NO_MODEL);
  };

  /**
   * Says in the chat which helpers ended that it does not know of, as those its last program ended with. Its agent reads it
   * with what is said next: a chat that is opened to be read, or that the person stopped, does not begin to work by that.
   */
  readonly tellOfHelpers = (): void => {
    if (!this.helpers.untold) return;
    void this.#tell(this.helpers.take());
    this.#journal.keep();
  };

  /** Helpers ended: a chat at rest begins a run with what they found, one at work reads it at its next step. */
  readonly #reportHelpers = (): void => {
    if (this.#run !== undefined || this.#reporting) return;
    this.#reporting = true;
    this.#chat.begin((run) => {
      this.#reporting = false;
      return this.#during(run, () => this.#tell(this.helpers.take(), { triggerTurn: true }));
    });
  };

  readonly beginsAnew = (): void => {
    this.#reporting = false;
    void this.helpers.leave();
  };

  /** With what the chat itself asks, for a helper. */
  readonly #own = async (): Promise<Asks> => {
    const refusal = await this.#refusal();
    const model = this.#model();
    if (refusal !== undefined || model === undefined) throw new Error(refusal ?? NO_MODEL);
    return { model, thinkingLevel: this.#session.thinkingLevel };
  };

  /** Nobody chose a model for the chat, nor could pi: nobody was signed in to a provider. */
  get #hasNone(): boolean {
    return this.#gone === undefined && this.#model() === undefined;
  }

  /** Somebody signed in: a chat without a model gets the one pi chooses. */
  #takeUp(): void {
    void this.#renew(async () => {
      if (this.#run !== undefined || !this.#hasNone) return;
      if ((await this.#models.getAvailable()).length === 0) return;
      await this.#end("reload");
      await this.open({ anew: true });
      this.#chat.frame.emit({ type: "model_changed" });
    }).catch((error: Error) => this.#warn(`The sign-in was not taken up: ${error.message}`));
  }

  #renew<Done>(work: () => Promise<Done>): Promise<Done> {
    const done = this.#renewing.then(work);
    this.#renewing = done.catch(() => undefined);
    return done;
  }

  readonly wentBack = (): Promise<void> =>
    this.#renew(async () => {
      await this.#end("reload");
      await this.open({ anew: true });
    });

  readonly answer = async (run: Run): Promise<void> => {
    const message = run.messages.at(-1);
    if (message === undefined) return;
    const file = this.#chat.file();
    const [id, before] = lastSaid(file, 2).reverse();
    await this.#renew(async () => {
      // Stopped before pi was given it, while the memory was searched, the message before stands in the file alone.
      const heard = before === undefined || this.#journal.has(before);
      if (heard && !this.#stale && file === this.#file && this.#model() !== undefined) return;
      const anew = file === this.#file;
      await this.#end(anew ? "reload" : "new");
      await this.open({ anew, ...(id === undefined ? {} : { before: id }) });
    });
    await this.#during(run, async () => {
      const refusal = await this.#refusal();
      if (refusal !== undefined) {
        // pi has not heard the message.
        this.#stale = true;
        throw new Error(refusal);
      }
      if (id !== undefined && this.#journal.has(id)) await this.#again();
      else await this.#ask(message, id, run);
    });
  };

  /** Has pi answer a message, the chat's entry by this id. */
  async #ask(
    { text, images = [] }: QueuedMessage,
    id: string | undefined,
    { signal, background }: Run,
  ) {
    if (id !== undefined) this.#asked.push(id);
    // Until pi has begun, it has not taken the message: the next try begins with another session.
    this.#stale = true;
    if (background !== null)
      await this.#tell(
        { customType: RECALLED, content: background, display: false },
        { deliverAs: "nextTurn" },
      );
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

  readonly leave = (notice: LeftNotice): Promise<void> => {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#toLeave.push({ notice, there: resolve });
    if (this.#run === undefined)
      void this.#renew(() => this.#leaveAll()).catch((error: Error) =>
        this.#warn(`A notice was not left in the chat: ${error.message}`),
      );
    return promise;
  };

  /** What a plugin told a run that was stopped before its next step (a job is done): it waits in pi's queue alone. */
  async #leaveUntaken(): Promise<void> {
    const { agent } = this.#session;
    const untaken = agent.peekQueuedMessages();
    agent.clearSteeringQueue();
    for (const message of untaken) if (message.role === "custom") await this.#tell(message);
  }

  /** Puts in what the app left; `how`: for the next step of the run that is under way. */
  async #leaveAll(how?: { readonly deliverAs: "steer" }): Promise<void> {
    for (const { notice, there } of this.#toLeave.splice(0)) {
      await this.#tell(notice, how);
      there();
    }
    this.#journal.keep();
  }

  readonly methods: HarnessedChat["methods"];

  #answers(): HarnessedChat["methods"] {
    const { hidden, filled } = this.#chat.secrets;
    const { stop: _, ...signIns } = this.#signIns;
    return {
      set_model: async ({ provider, modelId }) => {
        const model = this.#models.getModel(provider, modelId);
        if (model === undefined) throw new Error(`Model not found: ${provider}/${modelId}`);
        await this.#session.setModel(model);
        this.#gone = undefined;
        this.#journal.keep();
        this.#chat.frame.emit({ type: "config_update", model: named(model) });
        return named(model);
      },
      get_model_menu: async () => {
        const available = await this.#models.getAvailable();
        // A sign-in made in pi's own terminal is heard nowhere else.
        if (available.length > 0) this.#takeUp();
        return {
          models: available.map(({ provider, id, name }) => ({ provider, modelId: id, name })),
          recent: [],
        };
      },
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
          await this.#sumUp(signal, customInstructions).catch((error: unknown) => {
            if (!signal.aborted) throw error;
            throw new DOMException("The summary was cancelled.", "AbortError");
          });
          return {};
        }),
      bash: async ({ command, excludeFromContext = false }) => {
        const { output, exitCode, cancelled, truncated } = await this.#session.executeBash(
          command,
          undefined,
          { excludeFromContext, operations: shell(filled) },
        );
        this.#journal.keep();
        return { output: hidden(output), exitCode, cancelled, truncated };
      },
      abort_bash: async () => {
        this.#session.abortBash();
        return {};
      },
      set_thread_tools: ({ tools }) =>
        this.#renew(async () => ({ toolNames: this.#tools.renew(tools) })),
      set_host_tools: ({ tools }) =>
        this.#renew(async () => ({
          toolNames: this.#tools.give(pageTools(tools, this.#chat.frame)),
        })),
      get_jobs: async ({ recentLimit }) => ({
        jobs: hidden(await this.#jobs.list(this.helpers.jobs(), recentLimit)),
      }),
      inspect_job: async ({ jobId }) => ({ job: hidden(await this.#jobs.inspect(jobId)) }),
      cancel_job: async ({ jobId }) => ({ cancelled: await this.#jobs.cancel(jobId) }),
      ...this.helpers.methods,
      ...signIns,
      mcp_reauth: ({ name }) => this.#chat.mcpServers.signIn(name),
      cancel_sign_in: async (none, call) =>
        this.#chat.mcpServers.cancelSignIn()
          ? { cancelled: true }
          : signIns.cancel_sign_in(none, call),
    };
  }

  readonly outsideTheOrder: HarnessedChat["outsideTheOrder"] = [
    "bash",
    "abort_bash",
    "compact",
    "login",
    "cancel_sign_in",
    "mcp_reauth",
    // A Stop would wait behind these: a job may not end at once, and a helper may have servers to wait for.
    "cancel_job",
    "steer_subagent",
    "wake_subagent",
    "cancel_subagent",
  ];

  readonly aside = async (
    { instructions, text }: Parameters<HarnessedChat["aside"]>[0],
    signal: AbortSignal,
  ): Promise<string> => {
    const own = this.#model();
    if (own === undefined) throw new Error(NO_MODEL);
    const costOf = ({ cost }: typeof own): number => cost.input + cost.output;
    // One without a price says nothing of what it costs: where none has one, the chat's own it is.
    const priced = (await this.#models.getAvailable(own.provider)).filter(
      (model) => costOf(model) > 0,
    );
    const cheapest = priced.reduce(
      (best, model) => (costOf(model) < costOf(best) ? model : best),
      priced[0] ?? own,
    );
    const { content, stopReason, errorMessage } = await this.#models.completeSimple(
      cheapest,
      {
        systemPrompt: instructions,
        messages: [{ role: "user", content: text, timestamp: Date.now() }],
      },
      // Nobody asks it again: it is not worth keeping there.
      { signal, maxTokens: 1_024, cacheRetention: "none" },
    );
    if (stopReason === "error" || stopReason === "aborted")
      throw new Error(errorMessage ?? "The model did not answer.");
    return content.map((part) => (part.type === "text" ? part.text : "")).join("");
  };

  readonly beside = async (question: SideQuestion): Promise<string> => {
    const refusal = await this.#refusal();
    if (refusal !== undefined) throw new Error(refusal);
    askedBeside.add(question.signal);
    try {
      return await answerBeside(this.#session, question);
    } finally {
      // What it used.
      this.#journal.keep();
    }
  };

  readonly sumUpUnasked = (): Promise<void> =>
    this.#chat.alone(
      async (signal) => {
        const before = [...this.#file.entries];
        this.#unasked = true;
        try {
          await this.#sumUp(signal);
        } catch (error) {
          // Something was said meanwhile.
          if (signal.aborted) return;
          throw error;
        } finally {
          this.#unasked = false;
        }
        const said = lastMessagesAfter(before, keptFrom(this.#file));
        if (said !== null) await this.#tell(said);
        this.#journal.keep();
      },
      { unasked: true },
    );

  async #sumUp(signal: AbortSignal, instructions?: string): Promise<void> {
    const stop = (): void => this.#session.abortCompaction();
    signal.addEventListener("abort", stop, { once: true });
    await this.#session.compact(instructions);
  }

  readonly close = async (): Promise<void> => {
    this.#heard.dispose();
    this.#signIns.stop();
    await this.helpers.leave();
    await this.#renewing;
    await this.#end("quit");
    // A token that is being renewed is saved first: the old one is spent.
    await this.#models.dispose();
  };

  /** Ends pi's session; `reload`: another of the same chat follows. */
  async #end(reason: "quit" | "new" | "reload"): Promise<void> {
    this.#session.abortBash();
    await this.#session.abort();
    await this.#session.extensionRunner.emit({ type: "session_shutdown", reason });
    this.#session.dispose();
  }

  /** Where the chat's program takes part in pi's work. */
  #hook(pi: ExtensionAPI): void {
    this.#tools.register(pi);
    this.#mcpTools.register(pi);
    registerHelperTools(pi, this.helpers, this.#chat.kinds);
    this.#jobs = new Jobs(pi.events, this.#chat.settle);
    pi.on("tool_call", async ({ toolName, input }) => {
      await this.#run?.step();
      return this.#ready(toolName, input, this.#chat.instructions.skills);
    });
    hideResults(pi, this.#chat.secrets.hidden);
    pi.on("turn_end", async ({ message }) => {
      const run = this.#run;
      if (run === undefined || message.role !== "assistant") return;
      if (message.stopReason === "error" || message.stopReason === "aborted") return;
      const said = await run.step().catch((error: unknown) => {
        // Stopped during a tool: no step comes any more, and pi would say that this failed.
        if (run.signal.aborted) return [];
        throw error;
      });
      this.#asked.push(...lastSaid(this.#file, said.length));
      for (const { text, images = [] } of said)
        await this.#say([{ type: "text", text }, ...images], { deliverAs: "steer" });
      await this.#leaveAll({ deliverAs: "steer" });
      if (this.helpers.untold && !this.#reporting && !run.signal.aborted)
        await this.#tell(this.helpers.take(), { triggerTurn: true, deliverAs: "steer" });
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

  /** Makes a call of the model's ready to run: a skill's address becomes its path. Or says why it may not. */
  #ready(tool: string, args: unknown, skills: readonly Skill[]): Refused | undefined {
    const { secrets } = this.#chat;
    const refusal = secrets.refusal(tool, args, COMMANDS);
    if (refusal !== null) return { block: true, reason: refusal };
    const given = args as { path?: unknown };
    if (typeof given.path !== "string") return undefined;
    try {
      given.path = withSkillPath(given.path, skills);
    } catch (error) {
      return { block: true, reason: (error as Error).message };
    }
    return undefined;
  }

  /** Why the chat's model cannot be asked, in the app's words: pi would name commands of its terminal. */
  async #refusal(): Promise<string | undefined> {
    if (this.#gone !== undefined) return modelGoneWords(this.#gone);
    const model = this.#model();
    if (model === undefined) return NO_MODEL;
    const signedIn = await this.#models.checkAuth(model.provider);
    return signedIn === undefined ? signedOutOf(this.#models, model.provider) : undefined;
  }

  /** The chat's model; none where pi's session has one that stands for none, or that nobody chose. */
  #model(): AgentSession["model"] {
    const { model } = this.#session;
    return this.#gone !== undefined || model?.provider === "unknown" ? undefined : model;
  }

  /** A run of the chat, while pi does `work`. */
  async #during(run: Run, work: () => Promise<unknown>): Promise<void> {
    const stop = (): void => void this.#session.abort();
    this.#run = run;
    run.signal.addEventListener("abort", stop, { once: true });
    try {
      await this.#mcpTools.take(run.signal);
      run.signal.throwIfAborted();
      await work();
    } finally {
      run.signal.removeEventListener("abort", stop);
      this.#cards.clear();
      this.#run = undefined;
      await this.#leaveUntaken();
      await this.#leaveAll();
      // One ended as the run did, after its last step. After a stop no run begins by it.
      if (this.helpers.untold) {
        if (run.signal.aborted) this.tellOfHelpers();
        else this.#reportHelpers();
      }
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
    if (event.type === "message_start" && event.message.role === "custom")
      this.#journal.told(event.message);
    this.#journal.keep();
    const emit = (told: RunEvent): void => this.#run?.emit(told);
    switch (event.type) {
      case "message_start":
        if (event.message.role === "assistant" || event.message.role === "toolResult")
          emit({ type: "message_start", message: this.#cards.shown(event.message) } as RunEvent);
        return;
      case "message_update":
        emit({ ...event, message: this.#cards.shown(event.message) } as RunEvent);
        return;
      case "message_end":
        this.#ended(event.message);
        return;
      case "tool_execution_start":
      case "tool_execution_update": {
        const { name, args } = this.#cards.call(event.toolName, event.args);
        emit({ ...event, toolName: name, args });
        return;
      }
      case "tool_execution_end": {
        const { name } = this.#cards.call(event.toolName, {});
        emit({ ...event, toolName: name, result: this.#cards.resultOf(event) });
        return;
      }
      case "compaction_start":
        this.#beside({
          type: "auto_compaction_start",
          reason: this.#unasked ? "idle" : event.reason === "overflow" ? "overflow" : "threshold",
        });
        return;
      case "compaction_end":
        this.#beside({
          type: "auto_compaction_end",
          aborted: event.aborted,
          ...(event.result === undefined ? {} : { result: event.result }),
        });
        // One the person asked for says by itself why it failed.
        if (event.errorMessage !== undefined && event.reason !== "manual")
          this.#warn(
            event.errorMessage.startsWith("Context overflow recovery failed")
              ? STILL_TOO_LONG
              : event.errorMessage,
          );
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

  /** pi has made a message's large pictures smaller: the chat does not wait for that again when it goes on. */
  #keepPictures(id: string, given: string | readonly { readonly type: string }[]): void {
    const entry = this.#file.entries.findLast((each) => each.id === id);
    if (entry?.type !== "message" || entry.message.role !== "user") return;
    const { content } = entry.message;
    if (typeof content === "string" || typeof given === "string") return;
    const pictures = content.filter((part) => part.type === "image");
    if (pictures.length > 0) void picturesOf(this.#file).wereMade(pictures, given);
  }

  #ended(message: PiMessage): void {
    switch (message.role) {
      case "user": {
        const id = this.#asked.shift();
        if (id !== undefined) {
          this.#journal.wrote(message, id);
          this.#keepPictures(id, message.content);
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
        this.#run?.emit({ type: "message_end", message: this.#cards.shown(message) } as RunEvent);
        this.#journal.wrote(message);
        return;
      case "custom":
        // Its entry is the journal's: here it only shows.
        if (message.display) {
          const { harness: _, ...told } = noticeOf(message);
          this.#chat.frame.emit({
            type: "message_end",
            message: told as ChatMessage,
            messageId: crypto.randomUUID(),
          });
        }
        return;
    }
  }
}

const STILL_TOO_LONG =
  "This chat is too long for its model, even with a summary. Select a model with a larger context window, or continue in a new chat.";
const NO_MODEL = noModelWords("Sign-in for pi");

/** The last messages a person said in a chat, by their entries. */
function lastSaid(file: ChatFile, count: number): string[] {
  if (count === 0) return [];
  return file.entries
    .filter((entry) => entry.type === "message" && entry.message.role === "user")
    .slice(-count)
    .map(({ id }) => id);
}

const named = ({ provider, id, name }: ChatModel): ChatModel => ({ provider, id, name });
