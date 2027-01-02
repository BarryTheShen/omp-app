/**
 * The chat host's loop (SDK plan H5.1, H5.2a): reads the server's requests, answers each with exactly one response, and
 * writes the session's events, all in order through the stdout writer. It starts with `hello`.
 *
 * Ordering follows omp's own protocol loop (18.12.6 `modes/rpc/rpc-mode.ts:416-566`):
 * - a prompt runs in the background, so a later abort or state read is answered while it is still being admitted;
 * - prompts are admitted in the order they were read, and an abort invalidates every prompt read before it that has
 *   not started;
 * - `bash` and `python` run in the background too, so the reply can be stopped while a command runs;
 * - other requests are answered one at a time, in the order they were read.
 *
 * A prompt is, in omp's order (`rpc-mode.ts:1764-1878`): an extension's `input` hook, then `/skill:<name>`, then a
 * built-in slash command (omp's own executor, shared with its ACP host), then `session.prompt`.
 */
import { AgentBusyError, type AgentMessage, agentPauseGate } from "@oh-my-pi/pi-agent-core";
import { ThinkingLevel } from "@oh-my-pi/pi-agent-core/thinking";
import { getOAuthProviders } from "@oh-my-pi/pi-ai/oauth";
import { PASTE_CODE_LOGIN_PROVIDERS } from "@oh-my-pi/pi-ai/registry";
import { toolWireSchema } from "@oh-my-pi/pi-ai/utils/schema";
import { cfgCycleOrder } from "@oh-my-pi/pi-coding-agent/config/model-settings";
import {
  buildSkillPromptMessage,
  parseSkillInvocation,
} from "@oh-my-pi/pi-coding-agent/extensibility/skills";
import {
  findMcpServerForAuth,
  reauthorizeMcpServer,
  reconnectMcpManagerServer,
} from "@oh-my-pi/pi-coding-agent/mcp/oauth-reauth";
import { cfgMcpEnableProjectConfig } from "@oh-my-pi/pi-coding-agent/mcp/settings";
import {
  formatPersistenceFailure,
  formatPersistenceNotice,
} from "@oh-my-pi/pi-coding-agent/modes/persistence-failure";
import { initializeExtensions } from "@oh-my-pi/pi-coding-agent/modes/runtime-init";
import {
  type AgentSession,
  SessionBusyError,
} from "@oh-my-pi/pi-coding-agent/session/agent-session";
import {
  SKILL_PROMPT_MESSAGE_TYPE,
  USER_INTERRUPT_LABEL,
} from "@oh-my-pi/pi-coding-agent/session/messages";
import {
  isUserAuthoredQueuedMessage,
  toRestoredQueuedMessage,
} from "@oh-my-pi/pi-coding-agent/session/queued-messages";
import { isSessionSettled } from "@oh-my-pi/pi-coding-agent/session/session-settle";
import { executeAcpBuiltinSlashCommand } from "@oh-my-pi/pi-coding-agent/slash-commands/acp-builtins";
import { buildAvailableSlashCommands } from "@oh-my-pi/pi-coding-agent/slash-commands/available-commands";
import {
  listLogoutAccounts,
  logoutCredential,
} from "@oh-my-pi/pi-coding-agent/slash-commands/helpers/logout";
import type {
  SlashCommandHostFeature,
  SlashCommandRuntime,
} from "@oh-my-pi/pi-coding-agent/slash-commands/types";
import { parseConfiguredThinkingLevel } from "@oh-my-pi/pi-coding-agent/thinking/levels";
import { USER_TODO_EDIT_CUSTOM_TYPE } from "@oh-my-pi/pi-coding-agent/tools/todo";
import { calculateTokensPerSecond } from "@oh-my-pi/pi-coding-agent/utils/token-rate";
import { withAppNotice } from "@omp-app/contracts/app-notice";
import {
  CHAT_HOST_FEATURES,
  CHAT_HOST_METHODS,
  CHAT_HOST_PROTOCOL_VERSION,
  type ChatEvent,
  type ChatHostCommand,
  type ChatHostErrorCode,
  type ChatHostHello,
  type ChatHostMethod,
  type ChatHostMethodMap,
  type ChatHostState,
  type ConfigUpdateEvent,
  isChatHostMethod,
  type PromptAnswer,
  type PromptParams,
  type ProviderAccounts,
  parseChatHostParams,
  parseServerLine,
  type QueuedImages,
  type QueuedInputParams,
  type QueuedMessage,
  type RoleModel,
  type SessionDump,
  type ShellRunResult,
  SIGN_IN_ADDRESS_PROMPT,
} from "@omp-app/contracts/chat-host";
import { withSecretPlaceholders } from "../omp-host/user-text";
import { BtwController } from "./btw";
import { extensionCompletions, stackProviders } from "./completions";
import { SessionEventStream } from "./events";
import { GoalController } from "./goal";
import { pageMessages, selectEntries } from "./history";
import { checkHostTools, HostTools, HostUriSchemes } from "./host-tools";
import { InputGate } from "./input";
import { cancelJob, inspectJob, listJobs } from "./jobs";
import { LeftNotices } from "./left-notices";
import { LiveVoice } from "./live";
import { localFolder } from "./local-folder";
import { settledConnection } from "./mcp-standing";
import { HostMethodError } from "./method-error";
import {
  applyModelPreset,
  assignModelRole,
  clearModelRole,
  deleteModelPreset,
  findModel,
  previewCompactionPoint,
  readModelHub,
  saveModelPreset,
  setCompactionPoint,
  setRoleFallbacks,
} from "./model-hub";
import { readModelMenu } from "./model-menu";
import { NO_MODEL_HINT } from "./no-model";
import type { LineWriter } from "./output";
import { ownBrowserDoor } from "./own-browser";
import { PlanMode } from "./plan";
import {
  ExtensionMessageTracker,
  PromptResults,
  type PromptTicket,
  startPrompt,
} from "./prompt-results";
import { QuietSummary } from "./quiet-summary";
import { readSearchEngines, removeSearchKey, setSearchKey, testSearch } from "./search-engines";
import { type HostAnswer, SendOnce, sendIdOf } from "./send-once";
import type { ChatSession } from "./session-factory";
import { SettleWatcher } from "./settle";
import { SignIn } from "./sign-in";
import { SignedOut, signedOutHint } from "./signed-out";
import {
  cancelSubagent,
  readSubagentTranscript,
  SubagentRoster,
  steerSubagent,
  wakeSubagent,
} from "./subagents";
import { LastingName, nameUntitledChat } from "./title";
import { HostRequests, HostUIContext } from "./ui-context";
import { Waiting } from "./waiting";

export interface ChatLoopOptions {
  readonly chat: ChatSession;
  /** The server's lines, in order; the loop ends when they end. */
  readonly lines: AsyncIterable<string>;
  readonly writer: LineWriter;
  readonly ompVersion: string;
  /** Diagnostics for the server's stderr tail. */
  readonly log: (message: string) => void;
  /** Ends the server's lines: an extension asked the chat to shut down. */
  readonly stopInput: () => void;
  /** Takes the way to ask whether messages wait in the paused chat (`waiting.ts`): they are in this process only. */
  readonly askWaiting?: (waits: () => boolean) => void;
  /**
   * Tells the loop each time another server attaches to the running chat (D2, a host on a socket): the loop sends its
   * hello again, then what is live. Returns the function that stops telling.
   */
  readonly onServerAttached?: (listener: () => void) => () => void;
}

/**
 * Methods answered as soon as they finish, outside the one-at-a-time order: a long run must not hold up an abort, a
 * sign-in that waits for the browser must not hold up the chat, and a host tool's progress must reach its call while
 * other work runs.
 */
/** The text-mode features omp's builtins may need that this host runs (`buildAvailableSlashCommands`). */
const HOST_COMMAND_FEATURES: Readonly<Record<SlashCommandHostFeature, boolean>> = {
  plan: true,
  goal: true,
  loop: false,
};

const BACKGROUND_METHODS: ReadonlySet<ChatHostMethod> = new Set([
  "bash",
  "python",
  "login",
  "mcp_reauth",
  // Signing out reads the provider's models again from its servers.
  "logout_account",
  "host_tool_update",
  // A subagent's answer to a message can take a step; omp answers it outside the command order too.
  "steer_subagent",
  "wake_subagent",
  // A live session connects before it answers; omp starts it outside the command order too.
  "live_start",
  // omp's cancel of a side question is synchronous and must overtake a `btw` still starting or a long command.
  "btw_cancel",
  // A server that attached is shown what is live at once, not after a long command (D2).
  "replay_live",
  // A page that opened during a long reply asks for it so far while the reply runs, not after it.
  "live_events",
  // The Jobs tab reads the jobs while long commands run, and a cancel must not wait behind one.
  "get_jobs",
  "inspect_job",
  "cancel_job",
  // A saved key is checked by its provider (omp's API-key login), and a test search waits for one: neither may hold up
  // the chat's other requests.
  "set_search_key",
  "test_search",
  // Both wait for omp's look at each provider's models, 10 to 15 s where one does not answer: Stop came after it.
  "get_model_menu",
  "get_available_models",
  // Answered once the turn that runs has read it.
  "leave_notice",
  // Told as the server starts the chat, whatever command runs then.
  "summarise_when_quiet",
]);

/** How often a host asked to hand its chat back checks that the turn it runs has finished. */
const HAND_BACK_CHECK_MS = 500;

/**
 * A provider's stored accounts as omp's `/logout` lists them (`slash-commands/helpers/logout.ts`: the store read again,
 * the one this session uses first), and where its sign-in comes from when no stored account gives it.
 */
async function readProviderAccounts(
  session: AgentSession,
  providerId: string,
): Promise<ProviderAccounts> {
  const provider = getOAuthProviders().find((candidate) => candidate.id === providerId);
  if (!provider) throw new Error(`Unknown OAuth provider: ${providerId}`);
  const { authStorage } = session.modelRegistry;
  const accounts = await listLogoutAccounts(authStorage, providerId, session.sessionId);
  const source = authStorage.keys.source(provider.storeCredentialsAs ?? provider.id);
  return {
    providerId,
    accounts: accounts.map(({ credentialId, label, detail, type, active }) => ({
      credentialId,
      label,
      detail,
      kind: type,
      active,
    })),
    ...(source === undefined || source.kind === "oauth" || source.kind === "api_key"
      ? {}
      : {
          otherSource: {
            kind: source.kind,
            ...(source.envVar === undefined ? {} : { envVar: source.envVar }),
          },
        }),
  };
}

/** Runs the chat until the server's lines end (or an extension shuts the chat down). */
export async function runChatLoop(options: ChatLoopOptions): Promise<void> {
  const { chat, writer, log } = options;
  const { session } = chat;
  let seq = 0;
  let shutdownRequested = false;

  const writeMessage = (message: object): boolean => {
    let text: string;
    try {
      text = JSON.stringify(message);
    } catch (error) {
      log(`chat host: a message could not be written: ${errorMessage(error)}`);
      return false;
    }
    writer.write(text);
    return true;
  };
  const emit = (event: ChatEvent): void => {
    if (writeMessage({ kind: "event", seq: seq + 1, event })) seq++;
    if (event.type === "prompt_result") sends.over(event.requestId);
  };
  const write = (id: string, answer: HostAnswer): void => {
    writeMessage({ kind: "response", id, ...answer });
  };
  const sends = new SendOnce(write);
  const respond = (id: string, result: unknown): void => {
    write(id, { ok: true, result });
    sends.answered(id, { ok: true, result });
  };
  const respondError = (id: string, code: ChatHostErrorCode, message: string): void => {
    write(id, { ok: false, error: { code, message } });
    sends.answered(id, { ok: false, error: { code, message } });
  };

  const events = new SessionEventStream(emit);
  // A decided goal continuation keeps the session unsettled, and its stretch ends with `session_settled` even if it is
  // dropped (omp's `watchedScheduledTurnProbe`).
  const goal = new GoalController(session, log, () => void settle.check());
  const scheduledTurn = (): boolean => {
    const pending = goal.continuationPending;
    if (pending) settle.markActive();
    return pending;
  };
  /** Messages for this chat while it is paused and at rest: they stand with omp's queue until it goes on. */
  const waiting = new Waiting({
    paused: () => agentPauseGate.paused,
    pause: () => void agentPauseGate.pause(),
    streams: () => session.isStreaming,
    queued: ({ text, queue }) => session.getQueuedMessages()[queue].includes(text),
    takeQueued: ({ text, queue }) => session.takeQueuedMessage(text, queue) !== undefined,
    changed: () => {
      const { steering, followUp, liveSteered } = session.getQueuedMessages();
      const images = queuedImages(session);
      events.forward(
        waiting.with({
          type: "queue_update" as const,
          steering: [...steering],
          followUp: [...followUp],
          liveSteered,
          ...(images === undefined ? {} : { images }),
        }),
      );
    },
  });
  options.askWaiting?.(() => waiting.size > 0);
  const turnToCome = (): boolean => scheduledTurn() || waiting.size > 0;
  const results = new PromptResults(session, emit, turnToCome);
  const lastingName = new LastingName(session);
  const settle = new SettleWatcher(
    session,
    (event) => {
      emit(event);
      void lastingName
        .settled()
        .catch((error: unknown) =>
          log(`chat host: the chat did not get its lasting name: ${errorMessage(error)}`),
        );
    },
    log,
    turnToCome,
  );
  // omp's `/btw` (`btw.ts`, a port of omp's own): one side question at a time beside the chat, its turns saved in the
  // session's BTW history, where omp's terminal reads them too; its answers and records go out as chat events, and a
  // history that cannot be saved as omp's `notice`.
  const btw = new BtwController(session, emit, log);
  /** Prompts being admitted and answers outside the command order: drained before the chat ends. */
  const background = new Set<Promise<unknown>>();
  const track = (task: Promise<unknown>): void => {
    background.add(task);
    void task.finally(() => background.delete(task));
  };
  const tracker = new ExtensionMessageTracker();
  const gate = new InputGate();
  /** Dialogs, host tool calls and host URI reads wait here for the server's answers. */
  const requests = new HostRequests(writeMessage);
  // The app's own tools ask the server through the same line.
  chat.sharedTodos.attach(requests);
  chat.workThreads.attach(requests);
  chat.agentNotes?.attach(requests);
  chat.broadcast?.attach(requests);
  chat.persistentAgent?.attach(requests);
  chat.wakeUp?.attach(requests);
  // A subagent the usage pause holds is reported to the main agent while it works (`provider-holds.ts`); an idle main
  // agent is not woken for it.
  chat.providerHolds.attach((subagent, reason) => {
    if (!session.isStreaming) return;
    const text = `Subagent ${subagent} is held at its next tool call: ${reason} It goes on by itself when the hold ends.`;
    session
      .steer(withAppNotice("usage-pause", text))
      .catch((error: unknown) => log(`provider hold notice failed: ${String(error)}`));
  });
  const ui = new HostUIContext(requests, emit, () => session.sessionManager.getCwd());
  const hostTools = new HostTools(requests, emit);
  const hostUris = new HostUriSchemes(requests, emit);
  const subagents = new SubagentRoster(chat.subagentEventBus, emit);
  /** Built-in commands whose work outlives their prompt's answer (`/mcp reauth`'s browser wait): stopped by an abort. */
  const builtinCommands = new Set<AbortController>();
  const abortBuiltinCommands = (): void => {
    for (const controller of builtinCommands) controller.abort(new Error(USER_INTERRUPT_LABEL));
    builtinCommands.clear();
  };
  /** The user's Stop: the run, and built-in commands' waits, end. */
  const interrupt = async (): Promise<void> => {
    // Before the abort, so the stopped run's own `agent_end` schedules no goal turn.
    goal.stopForHostAbort();
    abortBuiltinCommands();
    await session.abort({ reason: USER_INTERRUPT_LABEL });
  };
  const plan = new PlanMode(
    session,
    (message) => emit({ type: "notice", level: "warning", message, source: "plan-mode" }),
    (status) => emit({ type: "plan_mode_changed", ...status }),
    interrupt,
  );
  const live = new LiveVoice(session, emit);
  const leftNotices = new LeftNotices(session);
  const quietSummary = new QuietSummary(session, turnToCome, log);

  // omp lists only commands with a text-mode handler; its `/pause` has the terminal's pause screen only, and the app
  // serves it here (`pause`, `resume`, a typed `/pause` in `admitPrompt`). The host runs plan mode and goals itself
  // but no loop (omp's `/loop` handler needs the host's `runLoopCommand`), so `/loop` is left out (omp 19.8.9).
  const listCommands = async (): Promise<readonly ChatHostCommand[]> => [
    ...(await buildAvailableSlashCommands(session, HOST_COMMAND_FEATURES)),
    PAUSE_COMMAND,
  ];
  const emitAvailableCommands = async (): Promise<void> => {
    emit({ type: "available_commands", commands: await listCommands() });
  };
  /** As omp's RPC mode; a `/reload` starts the extensions anew too (omp 19.8.15), a change of plugins does not. */
  const reloadPlugins: SlashCommandRuntime["reloadPlugins"] = (restartExtensions) =>
    session.reloadSources(restartExtensions, {
      beforeExtensionStart: () => ui.clearExtensions(),
      refreshCommands: emitAvailableCommands,
    });

  /** The hello, as the session is now: a later server must learn the chat's current id and file. */
  const helloNow = (): ChatHostHello => ({
    kind: "hello",
    protocol: CHAT_HOST_PROTOCOL_VERSION,
    ompVersion: options.ompVersion,
    methods: [...CHAT_HOST_METHODS],
    features: [...CHAT_HOST_FEATURES],
    session: {
      id: session.sessionId,
      file: session.sessionFile ?? null,
      cwd: session.sessionManager.getCwd(),
    },
    pid: process.pid,
  });
  writeMessage(helloNow());
  if (chat.hint !== undefined) ui.notify(chat.hint, "warning");
  // A server that attaches later learns the chat from a new hello. What is live it asks for when its chat is opened
  // (`replay_live`): until then it reads nothing, so what is sent before would reach nobody.
  const stopAttached =
    options.onServerAttached?.(() => writeMessage(helloNow())) ?? (() => undefined);

  // omp's persistence surface (`registerRpcPersistenceSurface`): a store failure and a session move, mirrored on
  // stderr. Kept through the session's dispose, when a failure latched in its close still needs reporting.
  session.sessionManager.onPersistenceError((error) => {
    const message = formatPersistenceFailure(error.message);
    emit({ type: "notice", level: "error", message, source: "session-persistence" });
    log(message);
  });
  session.sessionManager.onPersistenceNotice((notice) => {
    const message = formatPersistenceNotice(notice);
    emit({ type: "notice", level: "warning", message, source: "session-persistence" });
    log(message);
  });

  chat.setToolUIContext(ui, true);
  await initializeExtensions(session, {
    mode: "rpc",
    reportSendError: (action, error) =>
      emit({
        type: "notice",
        level: "error",
        message: `${action}: ${error.message}`,
        source: "extension",
      }),
    // As omp's RPC reports it, so the app names the extension that failed.
    reportRuntimeError: (error) =>
      emit({
        type: "extension_error",
        extensionPath: error.extensionPath,
        event: error.event,
        error: error.error,
      }),
    onShutdown: () => {
      shutdownRequested = true;
      options.stopInput();
    },
    trackAgentInvokingMessage: (task) => tracker.track(task),
    wrapSessionChange: async (change, { detachesRun }) => {
      // A running side question is cancelled and saved before the session goes, as omp's RPC mode does.
      await btw.close();
      // An extension's session change gets the same goal hold and reattach as the host's.
      await goal.beginSessionChange();
      // Unknown until the change returns: one that throws counts as detached, as in omp.
      let cancelled: boolean | undefined;
      try {
        const result = await change();
        cancelled = result.cancelled;
        return result;
      } finally {
        await goal.endSessionChange({ detachedRun: detachesRun && cancelled !== true });
        if (cancelled === false) {
          if (detachesRun) results.abortOpen();
          // A detached run sends no terminal `agent_end` to settle on.
          void settle.check();
        }
      }
    },
    uiContext: ui,
  });
  // Extensions' widgets belong to one conversation (omp 19.4.10): `/new` and a switch take them off, as on omp's
  // terminal, and the incoming conversation's `session_switch` hooks set their own.
  session.onBeforeSessionSwitchHooks(() => ui.stageSessionSwitchTeardown());
  const atOwnBrowser = ownBrowserDoor(session.settings, process.env);
  atOwnBrowser(session.sessionId);
  session.subscribe((event) => {
    // A fork or a new chat has another id by now.
    if (event.type === "agent_start") atOwnBrowser(session.sessionId);
    // omp's queue report names its messages by text only: the pictures they carry go with it (`QueuedImages`).
    if (event.type === "queue_update") {
      const images = queuedImages(session);
      events.forward(
        waiting.with(images === undefined ? event : Object.assign({}, event, { images })),
      );
    } else events.forward(event);
    waiting.observe(event);
    // Before the prompt results and the settle report, so a continuation decided at this `agent_end` counts as pending.
    goal.observe(event);
    results.observe(event);
    settle.observe(event);
    plan.observe(event);
    // omp writes a new chat's file only once its first reply ends: the person's message makes it a chat, so it goes to
    // disk now and the chat, with that message, survives a restart in the middle of the reply. A failed write is
    // omp's to report (its persistence notices), as for any other entry.
    if (event.type === "message_end" && event.message.role === "user")
      void session.sessionManager.ensureOnDisk().catch(() => undefined);
  });
  // A pause, whoever engaged it, reaches every viewer. The gate is the process's, and this process serves one chat.
  const stopPauseEvents = agentPauseGate.onChange(() => {
    emit({ type: "pause_changed", pausedAt: agentPauseGate.pausedAt ?? null });
    if (!agentPauseGate.paused && waiting.size > 0) track(gate.enqueue(() => waiting.goOn()));
  });
  // Every name omp gives the chat (from its first message, a replan's refresh, an old chat named below, a /rename)
  // reaches the chat list as it is given (#2798): the list read it from the chat's file only when something else changed.
  const stopTitleEvents = session.sessionManager.onSessionNameChanged(() =>
    emit({
      type: "session_info_update",
      sessionId: session.sessionId,
      title: session.sessionName ?? null,
    }),
  );
  // A goal journaled in the session comes back (paused if it was active, as omp's terminal does at start).
  await goal.reconcile();
  await goal.settled();
  // Plan mode as in omp's terminal: the session reconciles it after a new chat, a switch and a branch; at start a chat
  // left in plan mode comes back in it, and omp's "Start in Plan Mode" opens a fresh chat in it.
  session.setSessionSwitchReconciler(() => plan.reconcile());
  await plan.reconcile();
  await plan.applyStartupDefault();
  session.subscribeCommandMetadataChanged(() => {
    void emitAvailableCommands().catch((error: unknown) =>
      log(`chat host: the command list could not be read: ${errorMessage(error)}`),
    );
  });
  await emitAvailableCommands();
  // An old chat, from before omp named the app's chats, gets a title from its conversation (#2798).
  void nameUntitledChat(session).catch((error: unknown) =>
    log(`chat host: the chat could not be named: ${errorMessage(error)}`),
  );

  /**
   * A session change (`new_session`, `branch`, `fork`), in omp's order (`rpc-mode.ts:1994-2032`). Once made, input read
   * before it does not reach the new session, and a new chat ends the open prompts (a branch or fork keeps a live run,
   * which streams to its own end). The command list is sent again for the new session.
   */
  const changeSession = async <Result extends { readonly cancelled: boolean }>(
    sequence: number,
    change: () => Promise<Result>,
    options: { readonly endsOpenPrompts: boolean },
  ): Promise<Result> => {
    let result: Result | undefined;
    await btw.close();
    await goal.beginSessionChange();
    try {
      result = await change();
    } catch (error) {
      // omp's fork refuses when work started while it waited.
      if (error instanceof SessionBusyError)
        throw new HostMethodError("session_busy", error.message);
      throw error;
    } finally {
      // A branch or fork leaves its run streaming; a new chat detaches it.
      await goal.endSessionChange({
        detachedRun: options.endsOpenPrompts && result?.cancelled !== true,
      });
      await goal.settled();
    }
    if (!result.cancelled) {
      gate.commitSessionChange(sequence);
      if (options.endsOpenPrompts) results.abortOpen();
      // The old session's subagents are not this one's (omp clears its registry the same way).
      subagents.clear();
      // A detached run sends no terminal `agent_end` to settle on.
      void settle.check();
      await emitAvailableCommands();
    }
    return result;
  };
  /** Refuses while a turn, a user command, a compaction or a retry could still write into the transcript. */
  const refuseWhileBusy = (action: string): void => {
    if (session.isBusyForSnapshot) {
      throw new HostMethodError("session_busy", new SessionBusyError(action).message);
    }
  };

  /** The sign-in running in this chat, a provider's or an MCP server's; a new one stops it (#2784). */
  let signingIn: SignIn | null = null;
  const startSignIn = (name: string): SignIn => {
    signingIn?.cancel();
    const started = new SignIn(ui, name);
    signingIn = started;
    return started;
  };
  const endSignIn = (ended: SignIn): void => {
    if (signingIn === ended) signingIn = null;
  };

  const handlers: {
    readonly [M in Exclude<ChatHostMethod, "prompt" | "steer" | "follow_up">]: (
      params: ChatHostMethodMap[M]["params"],
      sequence: number,
    ) => Promise<ChatHostMethodMap[M]["result"]>;
  } = {
    abort: async () => {
      await interrupt();
      return {};
    },
    pause: async () => {
      agentPauseGate.pause();
      return { pausedAt: agentPauseGate.pausedAt ?? null };
    },
    resume: async () => {
      agentPauseGate.resume();
      return { pausedAt: agentPauseGate.pausedAt ?? null };
    },
    get_state: async () => {
      // A goal exit the last turn started restores the tools first.
      await goal.settled();
      const state = readState(session);
      if (waiting.size === 0) return state;
      return {
        ...state,
        queuedMessages: waiting.with(state.queuedMessages),
        queuedMessageCount: state.queuedMessageCount + waiting.size,
        isSettled: false,
      };
    },
    set_event_options: async (params) => events.setOptions(params),
    remove_queued_message: async ({ message, queue }) => {
      const taken = waiting.take(message, queue) ?? session.takeQueuedMessage(message, queue);
      return taken ? { removed: true, ...queuedMessage(taken) } : { removed: false };
    },
    promote_queued_message: async ({ message }) => ({
      promoted: session.promoteQueuedMessage(message),
    }),
    abort_and_restore_queue: async () => {
      // As omp's Escape: the queue is taken back before the abort, so neither the stopped run nor the abort's own drain
      // of the queue can send it (`rpc-mode.ts:1963-1972`).
      const waited = waiting.clear();
      const restored = session.clearQueue({ forInterrupt: true });
      await interrupt();
      return {
        steering: [...waiting.stopped(), ...waited.steering, ...restored.steering].map(
          queuedMessage,
        ),
        followUp: [...waited.followUp, ...restored.followUp].map(queuedMessage),
      };
    },
    local_folder: async () => localFolder(session),
    extension_completions: async ({ text, caret }) => ({
      items: await extensionCompletions(stackProviders(ui.completionProviders), text, caret),
    }),
    get_available_commands: async () => ({ commands: await listCommands() }),
    bash: async ({ command, excludeFromContext }) =>
      shellRun(await session.executeBash(command, undefined, { excludeFromContext })),
    python: async ({ code, excludeFromContext }) =>
      shellRun(await session.executePython(code, undefined, { excludeFromContext })),
    set_model: async ({ provider, modelId }) => {
      const model = await findModel(session, provider, modelId);
      if (!model) throw new Error(`Model not found: ${provider}/${modelId}`);
      await session.setModel(model);
      return model;
    },
    get_available_models: async () => {
      await session.modelRegistry.awaitBackgroundRefresh();
      return { models: session.getAvailableModels() };
    },
    // Both read the catalog as it is, as omp's Ctrl+P does: they run in the command order, and waiting there for omp's
    // background model refresh (seconds, or a network timeout) held up every request behind them.
    get_role_models: async () => {
      const order = cfgCycleOrder.get(session.settings);
      const cycle = session.getRoleModelCycle(order);
      // omp falls back to the first role when the live model is none of them; the app shows no role then.
      const at = cycle?.models[cycle.currentIndex];
      const live = session.model;
      return {
        order: [...order],
        roles: cycle?.models.map(roleModel) ?? [],
        current:
          at !== undefined && live !== undefined && modelsMatch(at.model, live) ? at.role : null,
      };
    },
    cycle_role_models: async ({ direction }) => {
      const order = cfgCycleOrder.get(session.settings);
      const result = await session.cycleRoleModels(order, direction);
      if (result === undefined) return null;
      const entry = session
        .getRoleModelCycle(order)
        ?.models.find((each) => each.role === result.role);
      return roleModel(
        entry ?? { role: result.role, model: result.model, explicitThinkingLevel: false },
      );
    },
    // omp's own switch to a role (`applyRoleModel`), which records the role: picked from the model menu (#2838).
    use_role_model: async ({ role }) => {
      const entry = session.getRoleModelCycle([role])?.models.find((each) => each.role === role);
      if (entry === undefined) return null;
      await session.applyRoleModel(entry);
      return roleModel(entry);
    },
    btw: async ({ question, recordId }) => ({ record: await btw.ask(question, recordId) }),
    btw_cancel: async ({ recordId }) => ({ cancelled: btw.cancel(recordId) }),
    get_btw_history: async () => ({ records: await btw.history() }),
    get_model_hub: async () => readModelHub(session),
    get_model_menu: async () => readModelMenu(session),
    assign_model_role: (params) => assignModelRole(session, params),
    clear_model_role: (params) => clearModelRole(session, params),
    set_role_fallbacks: async (params) => setRoleFallbacks(session, params),
    save_model_preset: async (params) => saveModelPreset(session, params),
    apply_model_preset: (params) => applyModelPreset(session, params),
    delete_model_preset: async (params) => deleteModelPreset(session, params),
    preview_compaction_point: (params) => previewCompactionPoint(session, params),
    set_compaction_point: (params) => setCompactionPoint(session, params),
    set_thinking_level: async ({ level }) => {
      // omp's own parser turns the name into its level (an `Effort` member, `off`, `inherit` or `auto`).
      const parsed = parseConfiguredThinkingLevel(level);
      if (parsed === undefined) throw new Error(`Unknown thinking level: ${level}`);
      session.setThinkingLevel(parsed);
      return {};
    },
    cycle_thinking_level: async () => {
      const level = session.cycleThinkingLevel();
      return level ? { level } : null;
    },
    get_available_thinking_levels: async () => ({
      levels: [ThinkingLevel.Off, ...session.getAvailableThinkingLevels()],
    }),
    set_fast_mode: async ({ enabled }) => {
      if (!session.setFastMode(enabled) && enabled) {
        throw new Error("Fast mode is not available for the current model.");
      }
      return { enabled: session.isFastModeEnabled(), active: session.isFastModeActive() };
    },
    set_slow_mode: async ({ enabled }) => {
      if (!session.setSlowMode(enabled) && enabled) {
        throw new Error("Slow mode is not available for the current model.");
      }
      return { enabled: session.isSlowModeEnabled() };
    },
    compact: async ({ customInstructions }) => session.compact(customInstructions),
    set_auto_compaction: async ({ enabled }) => {
      session.setAutoCompactionEnabled(enabled);
      return {};
    },
    set_session_name: async ({ name }) => {
      const trimmed = name.trim();
      if (!trimmed || !(await session.setSessionName(trimmed, "user"))) {
        throw new Error("Enter a name for the chat.");
      }
      return {};
    },
    get_session_stats: async () => session.getSessionStats(),
    get_session_dump: async () => sessionDump(session),
    export_html: async ({ outputPath }) => ({ path: await session.exportToHtml(outputPath) }),
    handoff: async ({ customInstructions }) => {
      // omp 19's handoff (`rpc-mode.ts`): a compaction of this session, in the background while a reply goes on.
      await session.compact(customInstructions, { mode: "handoff" });
      return {};
    },
    set_todos: async ({ phases }) => {
      session.setTodoPhases(phases);
      const todoPhases = session.getTodoPhases();
      // Recorded as the user's edit, so a reload and the model see the list the user set.
      session.sessionManager.appendCustomEntry(USER_TODO_EDIT_CUSTOM_TYPE, { phases: todoPhases });
      return { todoPhases };
    },
    get_entries: async ({ since }) => ({
      entries: selectEntries(session.sessionManager.getEntries(), since),
      leafId: session.sessionManager.getLeafId(),
    }),
    get_tree: async () => ({
      tree: session.sessionManager.getTree(),
      leafId: session.sessionManager.getLeafId(),
    }),
    get_messages_page: async ({ cursor, limit }) => {
      if (session.isStreaming || session.isCompacting) {
        throw new HostMethodError(
          "session_busy",
          "Could not load the messages because the chat is changing. Try again.",
        );
      }
      const messages = session.messages;
      const snapshot = {
        sessionId: session.sessionId,
        leafId: session.sessionManager.getLeafId(),
        messageCount: messages.length,
      };
      return pageMessages(messages.map(withSecretPlaceholders), snapshot, { cursor, limit });
    },
    get_branch_messages: async () => ({ messages: session.getUserMessagesForBranching() }),
    new_session: async ({ parentSession }, sequence) => {
      const result = await changeSession(
        sequence,
        async () => ({
          cancelled: !(await session.newSession(parentSession ? { parentSession } : undefined)),
        }),
        { endsOpenPrompts: true },
      );
      // omp's "Start in Plan Mode" holds for a new chat the user asked for, as for `/new` in the terminal.
      if (!result.cancelled) await plan.applyStartupDefault();
      return result;
    },
    branch: async ({ entryId }, sequence) =>
      changeSession(
        sequence,
        async () => {
          const { selectedText, cancelled } = await session.branch(entryId);
          return { text: selectedText, cancelled };
        },
        { endsOpenPrompts: false },
      ),
    fork: async ({ entryId }, sequence) => {
      refuseWhileBusy("fork the session");
      return changeSession(
        sequence,
        // A fork is a snapshot: omp checks again after each of its own waits.
        async () => ({ cancelled: !(await session.fork(entryId, { requireIdle: true })) }),
        { endsOpenPrompts: false },
      );
    },
    navigate_tree: async ({ entryId }) => {
      // omp's rewind (`selector-controller.ts:1393-1442`): the leaf moves in the same session file, the later turns
      // stay as a branch, and a picked prompt rewinds past itself and comes back for the composer.
      refuseWhileBusy("rewind the session");
      // A tree move is a session change for the goal: held during it, and the running goal stays.
      await goal.beginSessionChange();
      let moved: Awaited<ReturnType<typeof session.navigateTree>>;
      try {
        moved = await session.navigateTree(entryId, { summarize: false });
      } finally {
        await goal.endSessionChange();
        await goal.settled();
      }
      const { cancelled, editorText, editorImages } = moved;
      // Every window shows the chat from where omp now continues, not only the one that asked.
      if (!cancelled) {
        const { leafId, leafAtEnd } = leafState(session);
        emit({ type: "leaf_changed", leafId, atEnd: leafAtEnd });
      }
      return {
        cancelled,
        ...(editorText !== undefined ? { editorText } : {}),
        ...(editorImages !== undefined ? { editorImages } : {}),
        leafId: session.sessionManager.getLeafId(),
      };
    },
    set_ask_dialog: async ({ enabled }) => {
      ui.askDialogEnabled = enabled;
      return { enabled };
    },
    set_form_dialog: async ({ enabled }) => {
      ui.formDialogEnabled = enabled;
      return { enabled };
    },
    get_login_providers: async () => {
      // A sign-in another omp finished since (another chat, a terminal) is in the store, not in this one's memory yet.
      await session.modelRegistry.authStorage.credentials.poll();
      return {
        providers: getOAuthProviders().map((provider) => ({
          id: provider.id,
          name: provider.name,
          available: provider.available,
          authenticated:
            session.modelRegistry.authStorage.keys.source(
              provider.storeCredentialsAs ?? provider.id,
            ) !== undefined,
        })),
      };
    },
    login: async ({ providerId }) => {
      // omp's RPC sign-in (`rpc-mode.ts:2533-2590`): the page opens without an answer, progress is a notice, and a
      // pasted code is an input. A secret, or a question before any page, needs omp's terminal. Its questions carry
      // the page, and a cancelled one, or `cancel_sign_in`, stops it (#2784).
      const provider = getOAuthProviders().find((candidate) => candidate.id === providerId);
      if (!provider) throw new Error(`Unknown OAuth provider: ${providerId}`);
      const signIn = startSignIn(provider.name);
      try {
        const { cancelled } = await signIn.run(
          session.modelRegistry.authStorage.oauth.login(providerId, {
            signal: signIn.signal,
            onAuth: ({ url, launchUrl, instructions }) => {
              signIn.opened(url);
              emit({
                type: "ui_open_url",
                url,
                ...(launchUrl !== undefined ? { launchUrl } : {}),
                ...(instructions !== undefined ? { instructions } : {}),
              });
            },
            onProgress: (message) => ui.notify(message, "info"),
            onPrompt: async (prompt) => {
              if (prompt.secret) {
                throw new Error(
                  `${providerId} requires a secret value that the app cannot hide. Sign in from omp's terminal.`,
                );
              }
              if (!signIn.pageOpened) {
                throw new Error(
                  `${providerId} asks questions before its sign-in page, which the app does not support. Sign in from omp's terminal.`,
                );
              }
              return await signIn.ask(prompt.message, prompt.placeholder);
            },
            // A provider that returns to `localhost` returns to omp's computer, which another device's browser cannot
            // reach: the address that browser ends on is pasted instead, and omp ends the question when its own browser
            // answered first. A paste-code provider keeps omp's own question, for the code its page shows.
            ...(PASTE_CODE_LOGIN_PROVIDERS.has(providerId)
              ? {}
              : {
                  onManualCodeInput: (signal?: AbortSignal) =>
                    signIn.ask(SIGN_IN_ADDRESS_PROMPT, "http://localhost:…", signal),
                }),
          }),
        );
        if (cancelled) return { providerId, cancelled: true };
      } finally {
        endSignIn(signIn);
      }
      // The stored sign-in runs the provider's model discovery again instead of reusing the cached list (omp #5780).
      await session.modelRegistry.refreshProvider(
        provider.storeCredentialsAs ?? provider.id,
        "online",
      );
      return { providerId, cancelled: false };
    },
    cancel_sign_in: async () => {
      const running = signingIn;
      if (running === null) return { cancelled: false };
      running.cancel();
      return { cancelled: true };
    },
    mcp_reauth: async ({ name }) => {
      // omp's `/mcp reauth <name>` (`mcp-command-controller.ts`, `#handleReauth`), from the device in use (#2779 D6.2):
      // the sign-in page opens there, and as omp listens for the provider's callback on this computer, which that
      // device's browser cannot reach, the address the browser ends on is pasted back (omp takes a code or an address).
      const manager = chat.mcpManager;
      const cwd = session.sessionManager.getCwd();
      const found = await findMcpServerForAuth(name, cwd, manager, {
        preferManager: true,
        enableProjectConfig: cfgMcpEnableProjectConfig.get(session.settings),
      });
      if (!found) throw new Error(`Server "${name}" not found.`);
      if (found.config.enabled === false) {
        throw new Error(`Server "${name}" is disabled. Run /mcp enable ${name} first.`);
      }
      const signIn = startSignIn(name);
      let outcome: Awaited<ReturnType<typeof reauthorizeMcpServer>>;
      try {
        const reauth = reauthorizeMcpServer(name, found, {
          authStorage: session.modelRegistry.authStorage,
          ...(manager === undefined ? {} : { mcpManager: manager }),
          cwd,
          signal: signIn.signal,
          onAuth: ({ url, launchUrl, instructions }) => {
            signIn.opened(url);
            emit({
              type: "ui_open_url",
              url,
              ...(launchUrl !== undefined ? { launchUrl } : {}),
              ...(instructions !== undefined ? { instructions } : {}),
            });
          },
          onProgress: (message) => ui.notify(message, "info"),
          // A browser on omp's own computer answers by itself; then omp ends the question (`signal`).
          onManualCodeInput: (signal) =>
            signIn.ask(SIGN_IN_ADDRESS_PROMPT, "http://localhost:…", signal),
        });
        const { cancelled } = await signIn.run(reauth);
        if (cancelled) return { name, status: null, cancelled: true };
        outcome = await reauth;
      } finally {
        endSignIn(signIn);
      }
      // The server connects again with its new sign-in, and later prompts see its tools. One this chat's omp does not run
      // (set up after the chat started, or never found) is connected alone, as omp's `/mcp enable` does.
      let status = await reconnectMcpManagerServer(manager, name, outcome.config);
      if (
        status === undefined &&
        manager !== undefined &&
        manager.getConnectionStatus(name) === "disconnected"
      ) {
        await manager.connectServers({ [name]: outcome.config }, {});
        status = manager.getConnectionStatus(name);
      }
      if (status !== undefined && manager !== undefined) {
        status = await settledConnection(manager, name);
        await session.refreshMCPTools(manager.getTools());
      }
      return { name, status: status ?? null, cancelled: false };
    },
    get_provider_accounts: async ({ providerId }) => readProviderAccounts(session, providerId),
    logout_account: async ({ providerId, credentialId }) => {
      if (!getOAuthProviders().some((candidate) => candidate.id === providerId))
        throw new Error(`Unknown OAuth provider: ${providerId}`);
      // omp 18.18.2: the session, so omp refreshes that provider's models and the chat's own list after the removal.
      const { removed } = await logoutCredential(session, providerId, credentialId);
      return { removed, ...(await readProviderAccounts(session, providerId)) };
    },
    get_search_engines: async () => readSearchEngines(session),
    set_search_key: async (params) => setSearchKey(session, params),
    remove_search_key: async (params) => removeSearchKey(session, params),
    test_search: async (params) => testSearch(session, params),
    set_host_tools: async ({ tools }) => {
      const definitions = checkHostTools(tools);
      // The session's own method for host-provided tools; the name is omp's.
      await session.refreshRpcHostTools(hostTools.tools(definitions));
      return { toolNames: definitions.map((tool) => tool.name) };
    },
    set_thread_tools: async ({ tools }) => {
      const toolNames = chat.workThreads.apply(tools);
      // omp 19.7+ pins the tool specs its requests send (`Agent.commitWireTools`): a changed spec reaches the model once
      // the session folds it in, at once on a cold prompt cache, else at its next allowed fold.
      if (toolNames.length > 0) await session.proposeHeadRefresh();
      return { toolNames };
    },
    set_host_uri_schemes: async ({ schemes }) => ({ schemes: hostUris.set(schemes) }),
    host_tool_update: async ({ callId, partialResult }) => ({
      delivered: hostTools.update(callId, partialResult),
    }),
    set_subagent_subscription: async ({ level }) => {
      subagents.setLevel(level);
      return { level: subagents.level };
    },
    get_subagents: async () => ({ subagents: subagents.list() }),
    hand_back: async () => {
      // The answer goes first. A turn that runs is finished first, as when the host hands back on its own
      // (`handback.ts`); then the link closes and the chat ends as when the server's input ends.
      setImmediate(() => {
        void (async () => {
          while (!isSessionSettled(session)) await Bun.sleep(HAND_BACK_CHECK_MS);
          await writer.flush().catch(() => undefined);
          options.stopInput();
        })();
      });
      return { handedBack: true as const };
    },
    replay_live: async () => {
      // Busy as the server before saw it: from a turn's start until the session settles, so also between turns while
      // background work that will wake it runs (async subagents, jobs). Its `session_settled` still comes when that ends.
      if (!isSessionSettled(session, scheduledTurn)) emit({ type: "agent_start" });
      // A pause outlives the server that saw it start (D2): the server that takes the chat over hears it too.
      if (agentPauseGate.pausedAt !== undefined) {
        emit({ type: "pause_changed", pausedAt: agentPauseGate.pausedAt });
      }
      // So does a summary that is being written.
      if (session.isBackgroundCompacting)
        emit({ type: "auto_compaction_start", reason: "threshold", action: "context-full" });
      for (const event of events.live()) emit(event);
      for (const event of ui.shown()) emit(event);
      subagents.replayHelpers();
      requests.resend();
      return {};
    },
    live_events: async () => ({ events: events.live() }),
    get_subagent_messages: async (selector) =>
      readSubagentTranscript(subagents.transcriptFile(selector), selector.fromByte),
    cancel_subagent: async ({ subagentId }) => ({
      cancelled: await cancelSubagent(subagents, subagentId),
    }),
    steer_subagent: async ({ subagentId, message }) => {
      await steerSubagent(subagents, subagentId, message, log);
      return {};
    },
    wake_subagent: async ({ subagentId, message }) => {
      await wakeSubagent(subagents, session.sessionFile, subagentId, message, log);
      return {};
    },
    set_provider_holds: async ({ holds }) => {
      chat.providerHolds.set(holds);
      return {};
    },
    leave_notice: async (notice) => {
      await leftNotices.leave(notice);
      return {};
    },
    summarise_when_quiet: async (when) => {
      quietSummary.set(when);
      return {};
    },
    get_jobs: async ({ recentLimit }) => ({ jobs: listJobs(session, recentLimit) }),
    inspect_job: async ({ jobId }) => ({ job: inspectJob(session, jobId) }),
    cancel_job: async ({ jobId }) => ({ cancelled: cancelJob(session, jobId) }),
    goal: async (params) => goal.handle(params),
    get_plan_mode: async () => plan.status(),
    set_plan_mode: async ({ enabled }) => {
      // A goal still being restored or left for the previous session must not decide the answer.
      await goal.settled();
      return plan.set(enabled);
    },
    get_plan: async ({ planFilePath }) => plan.read(planFilePath),
    approve_plan: async ({ planFilePath, title }) => plan.approve(planFilePath, title ?? ""),
    live_start: async (params) => live.start(params),
    live_stop: async () => {
      await live.stop();
      return {};
    },
    live_mute: async ({ muted }) => live.setMuted(muted),
    abort_bash: async () => {
      session.abortBash();
      return {};
    },
    // For this chat only (`persist: false`), as omp's RPC (#11555): omp's settings and later chats keep theirs.
    set_steering_mode: async ({ mode }) => {
      session.setSteeringMode(mode, false);
      return {};
    },
    set_follow_up_mode: async ({ mode }) => {
      session.setFollowUpMode(mode, false);
      return {};
    },
    set_interrupt_mode: async ({ mode }) => {
      session.setInterruptMode(mode, false);
      return {};
    },
  };

  /** Whether input read as `sequence` still counts: no abort or session change since, and the chat is not closing. */
  const stillCurrent = (sequence: number): (() => boolean) => {
    const sessionId = session.sessionId;
    return () => gate.isCurrent(sequence) && !shutdownRequested && session.sessionId === sessionId;
  };

  /**
   * omp's first steps for every message (`rpc-mode.ts:1772-1784`): the extensions' `input` hooks may take it or change
   * it, and an empty message goes nowhere.
   */
  const readMessage = async (
    params: QueuedInputParams,
    isCurrent: () => boolean,
  ): Promise<
    | { readonly kind: "cancelled" | "local" }
    | {
        readonly kind: "message";
        readonly text: string;
        readonly images: QueuedInputParams["images"];
      }
  > => {
    if (!isCurrent()) return { kind: "cancelled" };
    quietSummary.giveWay();
    let { text, images } = params;
    const runner = session.extensionRunner;
    if (runner?.hasHandlers("input")) {
      // The hooks may ask which app sent the message (`ctx.ui.messageHost`), only while they read it.
      ui.messageHost = params.host ?? null;
      let input: Awaited<ReturnType<typeof runner.emitInput>>;
      try {
        input = await runner.emitInput(text, images, "rpc");
      } finally {
        ui.messageHost = null;
      }
      if (!isCurrent()) return { kind: "cancelled" };
      if (input.handled) return { kind: "local" };
      if (input.text !== undefined) text = input.text;
      if (input.images !== undefined) images = input.images;
    }
    if (!isCurrent()) return { kind: "cancelled" };
    if (!text.trim() && !images?.length) return { kind: "local" };
    return { kind: "message", text, images };
  };

  /**
   * `steer` and `follow_up`, as omp's (`rpc-mode.ts:1768-1792`): in order with prompts through the input gate, past the
   * extensions' input hooks, then into omp's queue. The answer is `{}` whatever became of the message, and no prompt
   * result follows.
   */
  const runQueuedInput = async (
    id: string,
    queue: "steer" | "follow_up",
    params: QueuedInputParams,
    sequence: number,
  ): Promise<void> => {
    const isCurrent = stillCurrent(sequence);
    await answer(id, () =>
      gate.enqueue(async () => {
        const message = await readMessage(params, isCurrent);
        if (message.kind !== "message") return {};
        // A `/pause` sent while omp works (a steer or a follow-up) pauses, as when it starts a prompt.
        if (PAUSE_TEXT.test(message.text.trim()) && (message.images?.length ?? 0) === 0) {
          agentPauseGate.pause();
          return {};
        }
        if (queue === "steer") await session.steer(message.text, message.images);
        else await session.followUp(message.text, message.images);
        return {};
      }),
    );
  };

  const runPrompt = async (id: string, params: PromptParams, sequence: number): Promise<void> => {
    const ticket = results.begin(id);
    const isCurrent = stillCurrent(sequence);
    try {
      const outcome = await gate.enqueue(() => admitPrompt(params, ticket, isCurrent));
      switch (outcome.kind) {
        case "local":
          results.discard(ticket);
          respond(id, { resultFollows: false } satisfies PromptAnswer);
          return;
        case "cancelled":
          // Reported as aborted: nothing ran for it.
          results.settle(ticket);
          respond(id, { resultFollows: true } satisfies PromptAnswer);
          return;
        case "admitted":
          // A new chat has no file before its first message is shown. omp prepares that turn first, for seconds at times, or
          // the message waits in a paused chat: with no file, the chat and the message were gone if the computer went down.
          await session.sessionManager.ensureOnDisk().catch(() => undefined);
          respond(id, { resultFollows: true } satisfies PromptAnswer);
          return;
        case "failed":
          results.discard(ticket);
          // omp refuses a prompt that came while a turn runs and named no delivery; the app tells it apart.
          respondError(
            id,
            outcome.error instanceof AgentBusyError ? "agent_busy" : "failed",
            outcome.error.message,
          );
          return;
      }
    } catch (error) {
      results.discard(ticket);
      respondError(id, "failed", errorMessage(error));
    }
  };

  /**
   * The runtime omp's built-in commands run with: their output and changes become events. `queued`: the typed prompt
   * came with a streamingBehavior, so a goal's first turn may wait behind a running one.
   */
  const builtinRuntime = (
    signal: AbortSignal,
    onBackground: (task: () => Promise<void>) => void,
    queued: boolean,
  ): SlashCommandRuntime => ({
    session,
    sessionManager: session.sessionManager,
    settings: session.settings,
    cwd: session.sessionManager.getCwd(),
    signal,
    output: (text) => emit({ type: "command_output", text }),
    refreshCommands: emitAvailableCommands,
    reloadPlugins,
    mcpManager: chat.mcpManager,
    reconnectMcpServer: chat.mcpManager
      ? async (name, selected) => {
          const manager = chat.mcpManager;
          if (!manager) return undefined;
          const state = await reconnectMcpManagerServer(manager, name, selected);
          // No tools-changed callback is wired here: refresh the session's tools so later prompts see the server.
          if (state) await session.refreshMCPTools(manager.getTools());
          return state;
        }
      : undefined,
    runCommandInBackground: onBackground,
    // Typed `/plan`, `/goal` and `/guided-goal` run on the host's own plan and goal controllers, as the app's requests
    // do (`HOST_COMMAND_FEATURES` lists them); without these omp answered "… is not available in this mode".
    setPlanMode: async (enabled) => {
      // A goal still being restored or left for the previous session must not decide the answer.
      await goal.settled();
      await plan.set(enabled);
    },
    runGoalCommand: (args) => goal.runCommand(args, { queued }),
    startGuidedGoal: (initial) => goal.startGuided(initial, { queued }),
    notifyTitleChanged: () =>
      emit({
        type: "session_info_update",
        sessionId: session.sessionId,
        title: session.sessionName ?? null,
      }),
    notifyConfigChanged: () => emit(configUpdate(session)),
  });

  /**
   * A prompt that fails while the chat has no model, or for want of a sign-in to its model's provider, gets what to do in
   * the app instead of omp's words, which name its terminal commands and its data files (`no-model.ts`,
   * `signed-out.ts`); before or after admission alike. A missing sign-in is a notice in the chat too, with Sign in.
   */
  const withModelHint = <T>(prompt: Promise<T>): Promise<T> =>
    prompt.catch((error: unknown) => {
      if (!session.model) throw new Error(NO_MODEL_HINT);
      if (!(error instanceof Error && error.message.startsWith("No API key found for ")))
        throw error;
      const hint = signedOutHint(session.model.provider);
      ui.notify(hint, "warning");
      throw new SignedOut(hint);
    });

  /** Starts a message's turn, or lets it wait in a chat that is paused and at rest (`waiting.ts`). */
  const startOrWait = async (
    ticket: PromptTicket,
    message: QueuedMessage,
    asked: PromptParams["streamingBehavior"],
    run: (
      onPromptAdmitted: () => void,
      behavior: PromptParams["streamingBehavior"],
    ) => Promise<boolean>,
  ): Promise<PromptOutcome> => {
    if (!agentPauseGate.paused || session.isStreaming) {
      const start = await startPrompt({
        ticket,
        results,
        tracker,
        run: (onPromptAdmitted) => run(onPromptAdmitted, asked),
      });
      return start.admitted ? { kind: "admitted" } : { kind: "failed", error: start.error };
    }
    let owed = ticket;
    // A result goes by the runs since its prompt was taken.
    const oweAnew = (): PromptTicket => {
      results.discard(owed);
      owed = results.begin(ticket.requestId);
      return owed;
    };
    waiting.add({
      ...queuedMessage(message),
      queue: asked === "followUp" ? "followUp" : "steering",
      start: async (done) => {
        const now = oweAnew();
        const start = await startPrompt({
          ticket: now,
          results,
          tracker,
          run: async (onPromptAdmitted) => {
            try {
              const invoked = await run(onPromptAdmitted, asked ?? "steer");
              if (done(invoked ? "done" : "answered")) oweAnew();
              return invoked;
            } catch (error) {
              if (done("refused")) {
                oweAnew();
                // Nobody else hears why. (A missing sign-in is told in the chat already, `withModelHint`.)
                if (!(error instanceof SignedOut)) ui.notify(errorMessage(error), "error");
              }
              throw error;
            }
          },
        });
        if (!start.admitted) results.fail(now, start.error.message);
      },
      taken: () => results.settle(owed),
    });
    return { kind: "admitted" };
  };

  const admitPrompt = async (
    params: PromptParams,
    ticket: PromptTicket,
    isCurrent: () => boolean,
  ): Promise<PromptOutcome> => {
    const message = await readMessage(params, isCurrent);
    if (message.kind !== "message") return message;
    let text = message.text;
    const images = message.images;

    const skill = resolveSkillInvocation(session, text);
    if (skill) {
      // Reading the skill file can fail (a removed SKILL.md): that is the prompt's failure, before admission.
      const built = await buildSkillPromptMessage(skill.skill, skill, "user");
      if (!isCurrent()) return { kind: "cancelled" };
      return startOrWait(ticket, message, params.streamingBehavior, (onPromptAdmitted, behavior) =>
        withModelHint(
          session.promptCustomMessage(
            {
              customType: SKILL_PROMPT_MESSAGE_TYPE,
              content: images?.length
                ? [{ type: "text", text: built.message }, ...images]
                : built.message,
              display: true,
              details: built.details,
              attribution: "user",
            },
            {
              streamingBehavior: behavior ?? "steer",
              queueChipText: text,
              onPromptAdmitted,
            },
          ),
        ),
      );
    }

    // omp's `/pause` has only the terminal's pause screen, so omp's text paths would hand it to the model as a message.
    if (PAUSE_TEXT.test(text.trim())) {
      agentPauseGate.pause();
      return { kind: "local" };
    }
    const command = new AbortController();
    builtinCommands.add(command);
    let backgrounded = false;
    const builtin = await executeAcpBuiltinSlashCommand(
      text,
      builtinRuntime(
        command.signal,
        (task) => {
          backgrounded = true;
          void task()
            .catch((error: unknown) => emit({ type: "command_output", text: errorMessage(error) }))
            .finally(() => builtinCommands.delete(command));
        },
        params.streamingBehavior !== undefined,
      ),
    );
    if (!backgrounded) builtinCommands.delete(command);
    if (!isCurrent()) return { kind: "cancelled" };
    if (builtin !== false) {
      if (!("prompt" in builtin)) {
        if (builtin.agentInvoked === true) {
          // The command started the agent itself (`/retry`): its result is the run's.
          void session.waitForIdle().then(
            () => results.settle(ticket),
            (error: unknown) => results.fail(ticket, errorMessage(error)),
          );
          return { kind: "admitted" };
        }
        return { kind: "local" };
      }
      text = builtin.prompt;
    }
    return startOrWait(ticket, message, params.streamingBehavior, (onPromptAdmitted, behavior) =>
      withModelHint(
        session.prompt(text, {
          images,
          ...(behavior ? { streamingBehavior: behavior } : {}),
          onPromptAdmitted,
        }),
      ),
    );
  };

  const answer = async (id: string, run: () => Promise<unknown>): Promise<void> => {
    try {
      respond(id, await run());
    } catch (error) {
      respondError(
        id,
        error instanceof HostMethodError ? error.code : "failed",
        errorMessage(error),
      );
    }
  };

  let serial: Promise<void> = Promise.resolve();
  for await (const line of options.lines) {
    if (shutdownRequested) break;
    if (line.trim() === "") continue;
    const parsed = parseServerLine(line);
    if (!parsed.ok) {
      log(`chat host: skipped a line from the server: ${parsed.error.message}`);
      continue;
    }
    if (parsed.value.kind === "response") {
      if (!requests.settle(parsed.value)) {
        log(`chat host: an answer to no waiting dialog: ${parsed.value.id}`);
      }
      continue;
    }
    const { id, method } = parsed.value;
    if (!isChatHostMethod(method)) {
      respondError(id, "unknown_method", `Unknown method: ${method}`);
      continue;
    }
    const sendId = sendIdOf(parsed.value.params);
    // Numbered as read: an abort invalidates the prompts read before it, and so does a session change once made. A Stop
    // asked again ended what there was at its first time: what was sent since stays.
    const stops = method === "abort" || method === "abort_and_restore_queue";
    const sequence = gate.accept(stops && !sends.isRepeat(sendId) ? "abort" : "input");
    if (method === "prompt") {
      const params = parseChatHostParams("prompt", parsed.value.params);
      if (!params.ok) {
        respondError(id, "invalid_params", params.error.message);
        continue;
      }
      track(sends.take(id, params.value.sendId, () => runPrompt(id, params.value, sequence)));
      continue;
    }
    if (method === "steer" || method === "follow_up") {
      const params = parseChatHostParams(method, parsed.value.params);
      if (!params.ok) {
        respondError(id, "invalid_params", params.error.message);
        continue;
      }
      track(
        sends.take(id, params.value.sendId, () =>
          runQueuedInput(id, method, params.value, sequence),
        ),
      );
      continue;
    }
    const params = parseChatHostParams(method, parsed.value.params);
    if (!params.ok) {
      respondError(id, "invalid_params", params.error.message);
      continue;
    }
    // The handler table is typed per method; the request's method and its checked params belong together.
    const handler = handlers[method] as (params: unknown, sequence: number) => Promise<unknown>;
    if (BACKGROUND_METHODS.has(method)) {
      track(answer(id, () => handler(params.value, sequence)));
      continue;
    }
    const run = () => answer(id, () => handler(params.value, sequence));
    const once = method === "abort_and_restore_queue" || method === "remove_queued_message";
    serial = serial.then(() => (once ? sends.take(id, sendId, run) : run()));
  }
  // omp's order when its client goes (`rpc-mode.ts:2727-2745`). Nobody is left to answer: waiting dialogs and tool
  // calls fail instead of holding omp, and the app's schemes leave omp's process-wide router. Then accepted work drains,
  // built-in work that outlives its prompt stops, and the answers outside the command order drain; the session itself
  // is disposed by the entry.
  stopAttached();
  stopPauseEvents();
  stopTitleEvents();
  requests.closeAll("The app closed the chat");
  hostUris.clear();
  // The live call (microphone, socket) ends before the session it hands work to, as in omp.
  await live.stop();
  // A running side question ends as cancelled and every answer is saved before the session goes.
  await btw
    .close()
    .catch((error: unknown) =>
      log(`chat host: a side question was not saved: ${errorMessage(error)}`),
    );
  await serial;
  abortBuiltinCommands();
  leftNotices.end();
  quietSummary.end();
  while (background.size > 0) await Promise.allSettled([...background]);
  subagents.dispose();
}

type PromptOutcome =
  | { readonly kind: "local" | "cancelled" | "admitted" }
  | { readonly kind: "failed"; readonly error: Error };

/** A `/skill:<name>` the session can run, as omp resolves it (`rpc-mode.ts:263-270`); otherwise null. */
function resolveSkillInvocation(session: AgentSession, text: string) {
  if (!session.skillsSettings?.enableSkillCommands) return null;
  const parsed = parseSkillInvocation(text);
  if (!parsed) return null;
  const skill = session.skills.find((candidate) => candidate.name === parsed.name);
  if (!skill) return null;
  return { skill, args: parsed.args, prompt: parsed.prompt };
}

/** omp's `RestoredQueuedMessage`, as the protocol sends it: the images only when there are some. */
function queuedMessage(message: QueuedMessage): QueuedMessage {
  return message.images?.length
    ? { text: message.text, images: message.images }
    : { text: message.text };
}

/**
 * The pictures of the messages in omp's queue, in the order `getQueuedMessages` lists their texts (its own filter and
 * order: steers taken into the reply first, then the steering queue; the follow-ups); none while no queued message has
 * one.
 */
function queuedImages(session: AgentSession): QueuedImages | undefined {
  const of = (messages: readonly AgentMessage[]) =>
    messages
      .filter(isUserAuthoredQueuedMessage)
      .map((message) => toRestoredQueuedMessage(message).images ?? []);
  const steering = of([
    ...session.agent.peekLiveSteeredMessages(),
    ...session.agent.peekSteeringQueue(),
  ]);
  const followUp = of(session.agent.peekFollowUpQueue());
  return [...steering, ...followUp].some((images) => images.length > 0)
    ? { steering, followUp }
    : undefined;
}

/** The fields of omp's `BashResult` and `PythonResult` the app reads. */
function shellRun(result: ShellRunResult): ShellRunResult {
  return {
    output: result.output,
    exitCode: result.exitCode,
    cancelled: result.cancelled,
    truncated: result.truncated,
    ...(result.artifactId ? { artifactId: result.artifactId } : {}),
  };
}

function configUpdate(session: AgentSession): ConfigUpdateEvent {
  const { model, thinkingLevel } = readState(session);
  return {
    type: "config_update",
    ...(model ? { model } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
  };
}

/** A role of omp's Ctrl+P cycle (`getRoleModelCycle`), as resolved now. */
type ResolvedRoleModel = NonNullable<
  ReturnType<AgentSession["getRoleModelCycle"]>
>["models"][number];

/** A role's model as the app shows it: the thinking level only when the role names one, as omp applies it then. */
function roleModel(entry: ResolvedRoleModel): RoleModel {
  return {
    role: entry.role,
    provider: entry.model.provider,
    modelId: entry.model.id,
    name: entry.model.name,
    thinkingLevel:
      entry.explicitThinkingLevel && entry.thinkingLevel !== undefined
        ? `${entry.thinkingLevel}`
        : null,
  };
}

function modelsMatch(
  a: { readonly provider: string; readonly id: string },
  b: { readonly provider: string; readonly id: string },
): boolean {
  return a.provider === b.provider && a.id === b.id;
}

/**
 * Where omp continues: its leaf, and whether the file's end says the same. An Edit moves the leaf back in omp's memory
 * only (the file gets nothing until the next turn writes on from it), so a window reads the file at the leaf. An entry
 * written beside the branch (`activeLeafId`: a title's cost after the reply) names the leaf itself, and a window from
 * the file's end reads on from there (`sessions/window.ts`).
 */
function leafState(session: AgentSession): {
  readonly leafId: string | null;
  readonly leafAtEnd: boolean;
} {
  const leafId = session.sessionManager.getLeafId();
  const last = session.sessionManager.getEntriesView().at(-1);
  const end = last?.activeLeafId === undefined ? last?.id : last.activeLeafId;
  return { leafId, leafAtEnd: leafId === (end ?? null) };
}

/** The chat's state, as omp's session reports it (the fields of omp's own `get_state`, `rpc-mode.ts:2064-2107`). */
function readState(session: AgentSession): ChatHostState {
  const { model, thinkingLevel, sessionFile, sessionName } = session;
  const configuredThinkingLevel = session.configuredThinkingLevel();
  const slowModeScope = session.getSlowModeScope();
  const usageLimit = session.getUsageLimitState();
  const contextUsage = session.getContextUsage();
  const queue = session.getQueuedMessages();
  const queuePictures = queuedImages(session);
  return {
    ...(model ? { model } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
    ...(configuredThinkingLevel === undefined || configuredThinkingLevel === thinkingLevel
      ? {}
      : { configuredThinkingLevel }),
    isStreaming: session.isStreaming,
    isCompacting: session.isCompacting,
    steeringMode: session.steeringMode,
    followUpMode: session.followUpMode,
    interruptMode: session.interruptMode,
    sessionId: session.sessionId,
    ...(sessionFile ? { sessionFile } : {}),
    ...(sessionName ? { sessionName } : {}),
    autoCompactionEnabled: session.autoCompactionEnabled,
    messageCount: session.messages.length,
    queuedMessageCount: session.queuedMessageCount,
    // Background jobs, child agents or deliveries can still wake the run (omp 18.22 `rpc-mode.ts`).
    hasPendingAsyncWork: session.wakeSources !== undefined,
    // omp calls a session settled while it writes a summary somebody asked for: a chat taken for one at rest is closed when
    // nobody looks at it, or moved to an update's omp, and the summary never came.
    isSettled: isSessionSettled(session) && !session.isBackgroundCompacting,
    queuedMessages: queuePictures === undefined ? queue : { ...queue, images: queuePictures },
    todoPhases: session.getTodoPhases(),
    fastModeEnabled: session.isFastModeEnabled(),
    fastModeActive: session.isFastModeActive(),
    tokensPerSecond: calculateTokensPerSecond(session.messages, session.isStreaming),
    slowModeSupported: session.isSlowModeSupported(),
    slowModeEnabled: session.isSlowModeEnabled(),
    ...(slowModeScope ? { slowModeScope } : {}),
    ...(usageLimit ? { usageLimit } : {}),
    ...(contextUsage ? { contextUsage } : {}),
    goal: session.getGoalModeState() ?? null,
    ...(agentPauseGate.pausedAt !== undefined ? { pausedAt: agentPauseGate.pausedAt } : {}),
    ...leafState(session),
  };
}

/** What the model is given beside the messages: the system prompt and the tools, as omp's session dump lists them. */
function sessionDump(session: AgentSession): SessionDump {
  return {
    systemPrompt: session.systemPrompt,
    tools: session.agent.state.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: toolWireSchema(tool),
      ...(tool.examples !== undefined ? { examples: tool.examples } : {}),
    })),
  };
}

/** omp's `/pause` (`slash-commands/builtin-control.ts`), its words as omp lists it. */
const PAUSE_COMMAND: ChatHostCommand = {
  name: "pause",
  description: "Freeze all agents (main, subagents, advisor) until resumed",
  source: "builtin",
};
/** A typed `/pause`; omp's takes no arguments and ignores any. */
const PAUSE_TEXT = /^\/pause(?:\s|$)/;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
