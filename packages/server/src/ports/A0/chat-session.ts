/**
 * A0's runtime for chats on the chat host (SDK plan H5.3, `reassessment/SDK-CHAT-HOST-PLAN.md`, "H5.3 design"): one chat
 * host process per chat, the protocol's requests and events, and the duties A0's RPC runtime had until H5.6b removed it.
 * H5.3a has the core:
 * - opening a chat: new, resumed from its file, the folder's newest (`--continue`), with a picked model;
 * - requests;
 * - the chat's stream;
 * - viewers per connection;
 * - the registry's busy and settled marks;
 * - restart, and the repair before a request.
 * H5.3b adds the host's requests (dialogs, approvals, tools, URIs) and the host registrations; H5.3c the arbitration,
 * `!` and `$` runs, and session switches; H5.3d rename and the reopen after a refused delete.
 */
import { statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import {
  type AbortSignalLike,
  type AnswerHostRequestArgs,
  type AppError,
  AppFailure,
  asSentence,
  type ChatHostsResult,
  type ChatOpenResult,
  type ChatRequestArgs,
  type ChatSessionEvent,
  ChatSessionPort,
  type CloseNoticeArgs,
  chatSessionEventStream,
  type FirstPromptsArgs,
  type FirstPromptsResult,
  FolderPath,
  firstLetters,
  firstPromptTextOf,
  isUiStateEvent,
  lightEntry,
  type OpenHostRequests,
  type OpenThreadArgs,
  type PauseAllArgs,
  type PauseAllResult,
  type PauseProviderArgs,
  type PrepareNewChatArgs,
  type RemoveUsageRuleArgs,
  RequestId,
  type RunningModelsResult,
  SessionFilePath,
  type SessionRenameArgs,
  type SetEventOptionsArgs,
  type SetEventOptionsResult,
  type SetSubagentSubscriptionArgs,
  type SetSubagentSubscriptionResult,
  type SetUpdateHoldArgs,
  type SetUsageBudgetArgs,
  type SetUsagePauseArgs,
  type SetUsageRuleScopeArgs,
  type StreamKey,
  type SubscribeArgs,
  splitAppNotice,
  type TaskTarget,
  ThreadId,
  type UiState,
  type UiStateEvent,
  type UpdateHoldState,
  type UsageActivityResult,
  type UsageBudgetsResult,
  type UsagePauseHold,
  type UsageQueueResult,
  type UsageRule,
  type UsageRuleScopesResult,
  type UsageRulesResult,
  type UsageSharesArgs,
  type UsageSharesResult,
  withAppNotice,
} from "@omp-app/contracts";
import {
  type ApproveAnswer,
  type ApproveDialog,
  type ChatEvent,
  type ChatHostHello,
  type ChatHostHostMethod,
  type ChatHostImage,
  type ChatHostMethod,
  type ChatHostMethodMap,
  type GoalAnswer,
  HOST_METHOD_ANSWERS,
  type HostRequest,
  type HostToolDefinition,
  type HostUriSchemeDefinition,
  isHostDialogRequest,
  isHostToolCall,
  isHostUriCall,
  isOmpQuestion,
  type OmpQuestionRequest,
  type PlanModeStatus,
  type PromptAnswer,
  type PromptParams,
  type PromptResultEvent,
  parseChatHostParams,
  type QueuedImages,
  type QueuedMessage,
  QueueName,
  type RemoveQueuedMessageResult,
  type RestoredQueue,
  type ShellRunResult,
  type SummedUpForAnother,
} from "@omp-app/contracts/chat-host";
import { z } from "zod";
import { ChatHostClient, ChatHostRequestError } from "../../chat-program/client";
import { lightEvent } from "../../chat-program/light-event";
import { threadToolWire, WORK_THREAD_TOOL_SPECS } from "../../chat-program/work-threads";
import type { ChatStart, Harness } from "../../harness/harness";
import { NewerChat } from "../../harness/newer-chat";
import { chatLog, type Logger } from "../../logging";
import {
  type CommandPromptFuture,
  type CommandPromptOutcome,
  type CommandSession,
  type CommandSessionEvent,
  withAdmission,
} from "../../modules/A1/gateway/command-session";
import { localFolderOf } from "../../modules/A1/paste-files/paste-file-store";
import { textOfContent } from "../../modules/A1/sessions/summary";
import type { OmpProcess, ProcessTimer } from "../../process";
import { lastWords } from "../../process/omp-process";
import { programMemory } from "../../process/program-memory";
import type { PortHandler, PortHandlerContext } from "../../registry/ports";
import type { ReplayPart } from "../../replay";
import { ChatMemory } from "./chat-memory";
import type { A0PortContext, OwnToolAnswers, ThreadBootstrap } from "./context";
import { modelUnavailableFailure, savedModelFromOmpText } from "./model-restore";
import { SignInResume, signInResumeFile } from "./sign-in-resume";
import { startupReason } from "./startup-reason";
import { sentAt, TakenSends } from "./taken-sends";
import type { TaskDelivery } from "./tasks";
import { UpdateHold, updateHoldFile } from "./update-hold";
import {
  providerHoldSentence,
  UsagePause,
  usagePauseExtrasFile,
  usagePauseFile,
} from "./usage-pause";
import { type ResumeOutcome, UsageResume, usageResumeFile } from "./usage-resume";
import {
  CUTS_TAKEN_UP,
  type KeptWaiting,
  type LeftWaiting,
  WaitingMessages,
  type WaitingQueue,
} from "./waiting-messages";

/** A message on its way to omp, by its request's id. */
interface Given {
  readonly id: string;
  readonly message: PromptParams;
  took: boolean;
  /** Nobody else sends it again: one that waited, given to a new process (`#giveLeft`). */
  readonly owed: boolean;
  /** A Stop is ending it, whose answer gives it back. */
  stopped?: boolean;
  /** omp began its turn: it stands in the chat. */
  begun?: true;
}

interface ChatEntry {
  bootstrap: ThreadBootstrap;
  process: OmpProcess;
  client: ChatHostClient;
  stream: StreamKey;
  unsubscribe: () => void;
  /** Views per connection: what its opens took, less what its closes let go. */
  readonly viewers: Map<string, number>;
  /** The app's own, for a sign-in from Settings (`OpenThreadArgs.apart`): in no list, and gone with its last view. */
  apart?: boolean;
  /** Sign-ins under way in it: the person may be on the provider's page, with the app behind, its link gone. */
  signingIn: number;
  /** Events before the chat's own id is known (`#rekey`); published once it is. */
  readonly startupEvents: ChatSessionEvent[];
  rekeyed: boolean;
  /**
   * A prompt went to the host while the chat was idle and its run has not started yet (omp's `agent_start`): the chat
   * is marked busy from the prompt, so the list shows it and its spinner while omp prepares the turn (its memory recall
   * took up to 30 s, 2026-11-26). Cleared by `agent_start`, or by the mark being taken back when no run follows.
   */
  promptPending?: boolean;
  /**
   * The messages given to omp that stand nowhere else yet (`#give`), in their order. One omp `took` begins a turn, which it
   * may prepare for minutes: the message is in no file until then, and the page let go of it. It goes to the next process
   * should this one end first. The others are in omp's queue as soon as it says so.
   */
  preparing: readonly Given[];
  /** What waited in the chat and its process was not given yet, or refused: behind what waits in omp's queue. */
  left: readonly PromptParams[];
  /** The methods the chat's host answers (`hello.methods`). */
  methods: readonly string[];
  /**
   * The omp release the chat's host was built from (`hello.ompVersion`); undefined until its host has said hello, and for
   * another harness's.
   */
  ompVersion?: string;
  /** The provider holds last sent to the chat's host (`set_provider_holds`, #108), as JSON; undefined: none yet. */
  providerHolds?: string;
  /**
   * When the chat's host last said it paused (`pause_changed`, epoch ms), null once it resumed. Unlike the registry's,
   * it is kept through the process's exit, so the process that replaces it, after a crash too, is paused again.
   */
  pausedAt?: number | null;
  /** When the chat's current process started: an entry written before it belongs to an earlier process. */
  startedAt: number;
  /** When the last came that was heard of its omp (epoch ms): what stands in the chat's file from then on was not. */
  heardAt?: number;
  /**
   * Set while the chat is started for those who open it (`#startOpened`): it is through, or has failed, for all of them
   * at once. `opens` are the signals of their opens, aborted once given up.
   */
  starting?: { readonly through: Promise<void>; readonly opens: { readonly aborted: boolean }[] };
  /** Set while the chat's process is being started again; everyone who needs it waits on it. */
  respawning?: Promise<void>;
  /** The host's requests waiting for the browser's answer: omp reports none of them once answered. */
  readonly openRequests: Map<string, OpenRequest>;
  /** The calls of the person's MCP servers under way, by their requests (`app.mcp_call`): what ends each. */
  readonly mcpCalls: Map<string, AbortController>;
  /** The UI state omp sends once (statuses, widgets, the title), by key, with the sequence that set it. */
  readonly uiState: Map<string, { readonly seq: number; readonly event: UiStateEvent }>;
  /** The app's tools and URI schemes, per connection and owner; the host gets them merged into one set. */
  hostTools: Registrations<HostToolDefinition>;
  hostUriSchemes: Registrations<HostUriSchemeDefinition>;
  /** Registrations are written one after another. */
  hostRegistrations: Promise<void>;
  /** The app turned omp's ask dialog on; a replaced process is told again. */
  askDialogOptedIn: boolean;
  /** The app turned omp's form card on (`set_form_dialog`); a replaced process that answers the method is told again. */
  formDialogOptedIn: boolean;
  /** Each connection's subagent level and message updates; the chat's host gets them as one (`#arbitrate`). */
  readonly preferences: Map<string, Preference>;
  /** What the chat's host was told; undefined until it is, and again once its process is replaced. */
  appliedLevel?: SubagentLevel;
  appliedMessageUpdates?: MessageUpdates;
  /** Arbitrations run one after another. */
  arbitration: Promise<void>;
  /**
   * Settles once the agent's last call of the app's own tools (Workbench, the to-do list) is answered: they run one after
   * another, in the order it made them. A text and its question, posted to a thread in one go, were answered side by side,
   * and the question, less work, stood above the text it belongs to: 64 times in the owner's threads (2026-12-24).
   */
  ownCalls: Promise<unknown>;
  /** What the server itself watches on the chat's stream (the A1 gateway's commands): told every payload published. */
  readonly payloadListeners: Set<(payload: ChatSessionEvent) => void>;
  /** The gateway's commands running now: a panel asked for them, and what they print is the panel's (`#publish`). */
  panelCommands: number;
  /**
   * Restarted once the chat settles: a host an earlier server left running on another omp (D2), or a program that has
   * grown (`ChatMemory`).
   */
  restartWhenSettled?: boolean;
  /** Set when the chat was taken over from an earlier server (D2): listed for an omp update before its takeover ends. */
  takeover?: { readonly restartWhenSettled: boolean };
  /** That takeover, until it is through. It never fails: a chat that could not be taken over is held no more. */
  takingOver?: Promise<void>;
  /** The first message sent to the chat through this server, cut short: other pages name the chat by it (#2825). */
  firstPrompt?: string;
  /** What waits in omp's queue, as it last said: omp keeps it in memory only, so the next process gets it (`#takeUp`). */
  queue?: WaitingQueue;
  /** The pages show what waited in the queue of the process before; this one has not said a word of its own yet. */
  queueOfBefore?: boolean;
  /** The process is being given what waited: until then its queue holds a part of it only (`#keepWaiting`). */
  takingUp?: boolean;
  /** How often what waited was ended before its turn since one last began (`#gotNoTurn`). */
  noTurn?: number;
  /** What omp handed back of its queue since it last came to rest, and when (`#give`). */
  readonly handedBack: Map<string, number>;
  /**
   * Its omp is started anew and gets what waits: since when that waits. Should this server end before it has it all, the
   * next one gives it the rest (`KeptWaiting.giving`).
   */
  givenFrom?: number | undefined;
  /** A reply is under way (from omp's `agent_start` until it settles). */
  working?: boolean;
  /** The tool call that began last, in the agent's own words: what it is for. */
  doing?: string | null;
  /** Stop was asked of that reply, which has not come to rest yet: nothing goes on with it by itself. */
  stopping?: boolean;
  /** The process ended by itself in the middle of a reply, for this reason: the next one is told (`#takeUp`). */
  cutOff?: string;
  /** omp's goal mode is on; `goalCut`: it was, as such a process ended. omp pauses the goal in the next one. */
  goalOn?: boolean;
  goalCut?: boolean;
  /** When a reply that was cut off was last told to go on. */
  wentOnAt?: number;
  /** How often in a row the chat's process ended by itself soon after its start. */
  endedSoon?: number;
  /** How often the reply under way was cut off with the app itself (`#noteCut`). */
  cuts?: number;
  /** From how many tokens its program summarises itself in a quiet hour, as it was told; null: not at all. */
  quietAbove?: number | null;
  /** The summary under way is one of a quiet hour. */
  quietSummary?: boolean;
  /** Notices on their way into the chat (`#leaveNotices`), by their ids, until it has read them. */
  readonly leaving: Map<string, Promise<void>>;
}

type SubagentLevel = SetSubagentSubscriptionArgs["level"];
type MessageUpdates = SetEventOptionsArgs["messageUpdates"];

interface Preference {
  readonly level: SubagentLevel;
  readonly messageUpdates?: MessageUpdates;
}

const LEVEL_RANK: Readonly<Record<SubagentLevel, number>> = { off: 0, progress: 1, events: 2 };

/** How many folders keep a new chat ready (#2760): the ones new chats were opened in last. */
const SPARE_FOLDERS = 2;
/**
 * A ready new chat older than this is started again when taken: omp reads its settings and extensions as it starts. One
 * older than the last change its harness knows of (`setUpAt`) is too: after a first sign-in it said that no model was
 * set up.
 */
const SPARE_MAX_AGE_MS = 10 * 60_000;
/** A ready new chat is replaced by a fresh one this long after it started, so one within its age always waits (#2768). */
const SPARE_REFRESH_MS = 9 * 60_000;
/** An open at least this long logs when each of its steps ended (`chat_session.open_steps`, #2768). */
const SLOW_OPEN_MS = 1_000;
/** How much of a chat's first message other pages get to name it by (#2825): a row shows one line of it. */
const FIRST_PROMPT_CHARS = 200;

/**
 * As a saved chat's first prompt is listed: what was typed, never a pasted text's wrapper, a notice's, or the paragraph
 * that names attached files (#2830), on one line.
 */
function noteFirstPrompt(entry: ChatEntry, sent: string): void {
  if (entry.firstPrompt !== undefined) return;
  const text = firstPromptTextOf(sent).replace(/\s+/g, " ").trim();
  if (text !== "") entry.firstPrompt = firstLetters(text, FIRST_PROMPT_CHARS);
}
/** The connection a queued task opens a chat for (#14): no page has it, so the task lets its view go once it has sent. */
const TASK_CONNECTION = "app:tasks";

/** What no page asks of a chat, and what one hears that does. */
const APPS_OWN: Partial<Record<ChatHostMethod, string>> = {
  leave_notice: "Only the app itself leaves a notice in a chat.",
  summarise_when_quiet: "Only the app itself says when a chat is summarized.",
  sum_up_for_another: "Only the app itself has a chat summed up for another (A0.goOn).",
};
/** A call the app makes itself, for no page. */
const ownCall = (): PortHandlerContext => ({
  signal: new AbortController().signal,
  connectionId: TASK_CONNECTION,
  requestId: `task-${crypto.randomUUID()}` as RequestId,
  portContext: undefined,
});
/** The longest a timer waits: asked for more, as until a monthly limit's end, it would run at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;
/**
 * The global timer, which does not keep the server running by itself: a spare's refresh, a continue after a limit. One
 * further away than `LONGEST_TIMER_MS` runs then, and is set anew by what it finds.
 */
const SPARE_TIMER: ProcessTimer = {
  setTimeout: (handler, delayMs) => {
    const handle = globalThis.setTimeout(handler, Math.min(delayMs, LONGEST_TIMER_MS));
    handle.unref?.();
    return handle;
  },
  clearTimeout: (handle) => globalThis.clearTimeout(handle as number | Timer),
};

/**
 * Whether a request must have the host of a chat to be paused paused before it reaches it, and so fails when the pause
 * cannot be sent: every request but reading the chat (`get_…`) and stopping it, which never start agent work and go on,
 * the failure logged. A method added later is held back this way too.
 */
function pauseFirst(method: string): boolean {
  return !(method.startsWith("get_") || method === "abort" || method === "abort_and_restore_queue");
}

/** How long a usage rule waits for a chat to pause or resume (a restart under way included) before it judges again. */
const USAGE_HOLD_MS = 60_000;

/** How long one chat's host may take to answer an omp update's question (its state, a pause) before it counts as silent. */
const HOST_ANSWER_MS = 5_000;
/** How long a stopped chat's omp may take to start before the next stopped chat's is started. */
const OPEN_TO_CONTINUE_MS = 60_000;

/** What waits in a queue, each as it is given to omp. */
function messagesOf(queue: WaitingQueue | undefined): PromptParams[] {
  const of = (kind: "steering" | "followUp", streamingBehavior: "steer" | "followUp") =>
    (queue?.[kind] ?? []).map((text, at): PromptParams => {
      const images = queue?.images?.[kind][at] ?? [];
      return { text, ...(images.length === 0 ? {} : { images: [...images] }), streamingBehavior };
    });
  return [...of("steering", "steer"), ...of("followUp", "followUp")];
}

type QueueUpdate = Extract<ChatEvent, { readonly type: "queue_update" }> & {
  readonly images?: QueuedImages;
};

/** omp's queue as the pages are told it: what omp is still to be given waits behind it, and was gone and back otherwise. */
function withLeft(event: QueueUpdate, left: readonly PromptParams[]): QueueUpdate {
  const his = left.filter((message) => !isAppsWord(message));
  const of = (kind: "steering" | "followUp") =>
    his.filter((each) => (each.streamingBehavior === "followUp") === (kind === "followUp"));
  const texts = (kind: "steering" | "followUp") => [
    ...event[kind],
    ...of(kind).map(({ text }) => text),
  ];
  const pictures = (kind: "steering" | "followUp") => [
    ...event[kind].map((_text, at) => event.images?.[kind][at] ?? []),
    ...of(kind).map(({ images = [] }) => images),
  ];
  return {
    ...event,
    steering: texts("steering"),
    followUp: texts("followUp"),
    ...(event.images === undefined && his.every(({ images = [] }) => images.length === 0)
      ? {}
      : { images: { steering: pictures("steering"), followUp: pictures("followUp") } }),
  };
}

/** What `promise` gives within `ms` on `timer`; undefined when it takes longer (it goes on, unheard). */
function within<T>(promise: Promise<T>, ms: number, timer: ProcessTimer): Promise<T | undefined> {
  let handle: unknown;
  const late = new Promise<undefined>((resolve) => {
    handle = timer.setTimeout(() => resolve(undefined), ms);
  });
  return Promise.race([promise, late]).finally(() => timer.clearTimeout(handle));
}

/**
 * A new chat started ahead, for the next "New chat" in its folder (#2760): its process and host are up and its id is
 * known (`ready`, undefined when it failed), but it is in no listing and no browser holds it; its own registry view keeps
 * it from the idle rule until it is taken or let go. `refresh` starts its replacement, until it is taken or let go.
 */
interface Spare {
  readonly entry: ChatEntry;
  readonly startedAt: number;
  readonly ready: Promise<{ threadId: ThreadId; sessionFile: SessionFilePath } | undefined>;
  /** The timer's handle for the replacement, while it is due. */
  refresh: unknown;
}

/** This run of the server, before each of its requests' numbers (`ChatHostClient`'s `ids`). */
const REQUEST_IDS = `${crypto.randomUUID().slice(0, 8)}-`;

/**
 * A chat whose omp ended by itself (killed for memory, a crash) is started again after this long, then once more after
 * longer, then no more by itself: a chat that worked on was found dead 80 minutes later (2026-12-23).
 */
const RESTART_AFTER_MS = [2_000, 60_000, 5 * 60_000];
/** What waited and got no turn this often in a row is given again only once another turn has run. */
const NO_TURN_TRIES = 3;
/** One that started and ended again within this waits longer each time too: what ended it may well be in the chat. */
const RAN_WELL_MS = 10 * 60_000;
/** A reply cut off by that is told to go on at most this often: what ended it may well end it again. */
const GO_ON_EVERY_MS = 30 * 60_000;
/** Where that word comes from (an app notice's source). */
const RESTART_NOTICE_SOURCE = "restart";
/** The app's own tools, by the request their calls come as: what answers them, and what a chat hears where nothing does. */
const OWN_TOOLS: Partial<
  Record<
    ChatHostHostMethod,
    readonly [
      keeper: "todos" | "threads" | "agentNotes" | "broadcasts" | "persistent" | "wakeUps",
      none: string,
    ]
  >
> = {
  "app.todos": ["todos", "The to-do list is not available on this server."],
  "app.threads": ["threads", "The Workbench is not available on this server."],
  "app.agent_notes": ["agentNotes", "Agents are not available on this server."],
  "app.broadcast": ["broadcasts", "Messages to all are not available on this server."],
  "app.persistent": ["persistent", "Persistent agents are not available on this server."],
  "app.wake_up": ["wakeUps", "Wake-ups are not available on this server."],
};

/** The methods that give the chat a message, which its host takes once (`PromptParams.sendId`). */
const MESSAGE_METHODS: ReadonlySet<ChatHostMethod> = new Set(["prompt", "steer", "follow_up"]);

/** Those a host takes once: a message, and what takes messages out of its queue, as its answer alone has them then. */
const ONCE_METHODS: ReadonlySet<ChatHostMethod> = new Set([
  ...MESSAGE_METHODS,
  "abort_and_restore_queue",
  "remove_queued_message",
]);

/**
 * Those a page asks the next server for as well, when this one ends before its answer (`SENT_ONCE` of the page). It does
 * not for a command and its output, which can be large.
 */
const KEPT_SENDS: ReadonlySet<string> = new Set([...ONCE_METHODS, "navigate_tree"]);

/** How far the clock of a device that sends may be ahead of this computer's. */
const CLOCKS_DIFFER_MS = 10_000;

/** What waits in a chat is kept as each message is given to it: words said this long after are of another server's time. */
const KEPT_WITHIN_MS = 60_000;

/** Those that change what waits in the chat, and go to it once this server knows what that is. */
const QUEUE_METHODS: ReadonlySet<string> = new Set([
  ...ONCE_METHODS,
  "abort",
  "promote_queued_message",
]);

/** The app's own word to a chat, which goes back into nobody's message box. */
const isAppsWord = ({ text }: PromptParams): boolean => splitAppNotice(text) !== null;

type TakeBackParams = ChatHostMethodMap["remove_queued_message"]["params"];

/** The methods that end the chat's turn, and drop what was said before them and has not begun. */
const STOP_METHODS: ReadonlySet<string> = new Set(["abort", "abort_and_restore_queue"]);

/** The methods that move the chat to another session; omp's own id for the chat changes with them. */
const SESSION_SWITCH_METHODS: ReadonlySet<ChatHostMethod> = new Set([
  "new_session",
  "branch",
  "fork",
]);

/** The methods that may give the chat a model of another provider: a usage hold is judged again on that one's window. */
const MODEL_SWITCH_METHODS: ReadonlySet<ChatHostMethod> = new Set([
  "set_model",
  "cycle_role_models",
  "use_role_model",
  "assign_model_role",
  "clear_model_role",
  "apply_model_preset",
]);

/** One kind of host registration: per connection, then per owner. */
type Registrations<T> = ReadonlyMap<string, ReadonlyMap<string, readonly T[]>>;

interface OpenRequest {
  readonly request: HostRequest;
  /** When the host asked it. */
  readonly at: number;
  /** The sequence of the event that asked it, once published. */
  seq?: number;
  readonly resolve: (answer: unknown) => void;
  readonly reject: (error: Error) => void;
}

/** A chat's questions from omp that stop it until you answer, for the dashboard (`waiting.asks`). */
export interface WaitingAsks {
  readonly threadId: ThreadId;
  readonly folder: FolderPath;
  /** Oldest first. */
  readonly requests: readonly OmpQuestionRequest[];
  /** When the newest of them was asked. */
  readonly at: number;
}

/** The registrations with one owner's set replaced. */
function withOwner<T>(
  registrations: Registrations<T>,
  connectionId: string,
  owner: string,
  items: readonly T[],
): Registrations<T> {
  const next = new Map(registrations);
  const owners = new Map(next.get(connectionId) ?? []);
  owners.set(owner, items);
  next.set(connectionId, owners);
  return next;
}

/** Every owner's items in one set: a later owner's item replaces an earlier one's of the same key. */
function merged<T>(registrations: Registrations<T>, key: (item: T) => string): T[] {
  const all = new Map<string, T>();
  for (const owners of registrations.values()) {
    for (const items of owners.values()) {
      for (const item of items) all.set(key(item), item);
    }
  }
  return [...all.values()];
}

/** The connection whose item named `name` the host has: the last one, as in `merged`; none when no one registered it. */
function registeredBy<T>(
  registrations: Registrations<T>,
  key: (item: T) => string,
  name: string,
): string | undefined {
  let found: string | undefined;
  for (const [connectionId, owners] of registrations) {
    for (const items of owners.values()) {
      if (items.some((item) => key(item) === name)) found = connectionId;
    }
  }
  return found;
}

/**
 * The connection that alone may answer a host request: the one that gave the tool or the URI scheme it calls (a host
 * page's tools act in that page, for that chat only). `null` for a dialog, which any page that shows the chat answers;
 * `undefined` when the tool or scheme is no one's any more.
 */
function answererOf(entry: ChatEntry, request: HostRequest): string | null | undefined {
  if (isHostToolCall(request)) {
    return registeredBy(entry.hostTools, toolName, request.params.toolName);
  }
  if (isHostUriCall(request)) {
    const scheme = request.params.url.split(":", 1)[0]?.toLowerCase() ?? "";
    return registeredBy(entry.hostUriSchemes, schemeName, scheme);
  }
  return null;
}

const toolName = (tool: HostToolDefinition): string => tool.name;
/** The host names schemes in lower case. */
const schemeName = (scheme: HostUriSchemeDefinition): string => scheme.scheme.toLowerCase();

/** The key a UI state event replaces: a status or a widget by its key, the title alone. */
function uiStateKey(event: UiStateEvent): string {
  switch (event.type) {
    case "ui_status":
      return `status:${event.statusKey}`;
    case "ui_widget":
      return `widget:${event.widgetKey}`;
    case "ui_title":
      return "title";
  }
}

/** omp clears a status or a widget by sending it with no text or lines. */
function clearsUiState(event: UiStateEvent): boolean {
  if (event.type === "ui_status") return !event.statusText;
  if (event.type === "ui_widget") return !event.widgetLines?.length;
  return false;
}

/** What its harness is told of a chat to start its program. */
const chatStart = ({
  threadId,
  folderPath: folder,
  goesOn,
  model,
  harness,
}: ThreadBootstrap): ChatStart => ({ threadId, folder, goesOn, model, harness });

/** How long ago a chat was used, by its file's last change; 0 without a file (no reply yet). */
function unusedMs(sessionFile: string): number {
  const file = statSync(sessionFile, { throwIfNoEntry: false });
  return file === undefined ? 0 : Math.max(0, Date.now() - file.mtimeMs);
}

function notFound(message: string): AppFailure {
  return new AppFailure({ code: "not_found", message, retryable: false });
}

/**
 * The chat asked for by its id is not here at all: no chat of the server runs under it and no session file holds it. A page
 * may then start a new chat in its place; any other `not_found` (omp stopped as it opened a chat that exists) is not that.
 */
function chatGone(message: string): AppFailure {
  return new AppFailure({
    code: "not_found",
    message,
    retryable: false,
    notFoundReason: "chat_gone",
  });
}

/**
 * A host's request by a name of its own: the same when the host, which lives through the server's update, asks the next server
 * what this one could not answer any more. Its number counts from 1 in each host, so the host's process and what is asked
 * tell it from another's.
 */
function callName(entry: ChatEntry, request: HostRequest): string {
  const asked = Bun.hash(JSON.stringify(request.params)).toString(36);
  return `${entry.process.pid ?? 0}:${request.id}:${asked}`;
}

/**
 * A task or a notice whose chat could not be opened. Only a chat that is nowhere, or a folder that takes none, never takes it;
 * anything else passes: its omp did not start just now, still ends its last stop, or was left behind by an update. All of it
 * read as gone, and the answers given in a thread were marked sent and never told (found in review, 2026-12-23).
 */
function notOpened(target: TaskTarget, failure: unknown): TaskDelivery {
  if (failure instanceof NewerChat) return { outcome: "newer", problem: failure.message };
  const problem = `Could not open the chat. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`;
  const never =
    failure instanceof AppFailure &&
    (target.kind === "new"
      ? !failure.appError.retryable
      : failure.appError.notFoundReason === "chat_gone");
  return { outcome: never ? "gone" : "shut", problem };
}

function cancelled(message: string): AppFailure {
  return new AppFailure({ code: "cancelled", message, retryable: false });
}

function unavailable(message: string): AppFailure {
  return new AppFailure({ code: "unavailable", message, retryable: true });
}

/** A chat event the A1 gateway reads, as plain data; undefined for any other event. */
function commandEvent(event: ChatEvent): CommandSessionEvent | undefined {
  switch (event.type) {
    case "command_output":
      return { type: "command_output", text: event.text };
    case "session_info_update":
      return {
        type: "session_info_update",
        sessionId: event.sessionId,
        ...(event.title === null ? {} : { title: event.title }),
      };
    case "config_update":
      return {
        type: "config_update",
        ...(event.model === undefined ? {} : { model: event.model }),
        ...(event.thinkingLevel === undefined ? {} : { thinkingLevel: event.thinkingLevel }),
      };
    case "session_settled":
      return { type: "session_settled" };
    default:
      return undefined;
  }
}

/** A chat whose process ended before its host's hello: a failed start; `words`: what its program said last. */
function failedStart(words: string | null = null): AppError {
  return {
    code: "omp_exited",
    message: `The chat's program stopped while it was starting${words === null ? ". Try again." : `. ${asSentence(words)}`}`,
    retryable: true,
  };
}

/** A chat another tab or window of this app holds open: said in plain words, not in the registry's own text. */
function chatOpenElsewhere(cause?: unknown): AppFailure {
  return new AppFailure(
    {
      code: "conflict",
      message:
        "This chat is already open in another tab or window. Close it there, then try again.",
      retryable: true,
    },
    cause === undefined ? undefined : { cause },
  );
}

/** What goes by how full a limit is, for a chat of a harness that does not read the limits of its accounts. */
const notByUsage = (instead: string): AppFailure =>
  new AppFailure({
    code: "permission",
    message: `The app does not read the usage of this chat's accounts${instead}`,
    retryable: false,
  });

/**
 * What a chat answers for a method its program lacks. What an app asks at each opening gets that there is none: a refusal
 * would show as a warning each time, and one is not always avoided, as the first asks go out beside the open that says
 * whose chat it is. The rest is refused, with a code of which no app says that the server or omp is too old for it, as
 * `invalid_args` would.
 */
function withoutMethod(method: ChatHostMethod, params: unknown): unknown {
  if (method === "get_subagents") return { subagents: [] };
  if (method === "get_plan_mode")
    return { enabled: false, available: false } satisfies PlanModeStatus;
  if (method === "goal" && (params as ChatHostMethodMap["goal"]["params"]).op === "get")
    return { goal: null, state: null } satisfies GoalAnswer;
  if (method === "set_ask_dialog" || method === "set_form_dialog") return { enabled: false };
  throw new AppFailure({
    code: "permission",
    message: "This chat cannot do that.",
    retryable: false,
  });
}

/** A rename refused because another omp (a terminal's, say) has the chat: what was not done, and what to do. */
function renameRefusedForAnotherOmp(): AppFailure {
  return new AppFailure({
    code: "conflict",
    message:
      "Could not rename the chat. It is in use outside the app, for example in a terminal. Close it there, then try again.",
    retryable: true,
  });
}

/**
 * The port's failure for a host's refusal. The host's own code stays in `omp.code`, so a page can tell plan mode's
 * refusals and the busy session apart; a host that ended reads as omp's exit, which a retry can mend.
 */
function requestFailure(method: string, error: unknown): AppFailure {
  if (error instanceof AppFailure) return error;
  if (!(error instanceof ChatHostRequestError)) {
    return new AppFailure({
      code: "internal",
      message: error instanceof Error ? error.message : String(error),
      retryable: false,
    });
  }
  const omp = { command: method, error: error.message, code: error.code };
  switch (error.code) {
    case "closed":
      return new AppFailure({
        code: "omp_exited",
        message: "The chat's program stopped before it answered. Try again.",
        retryable: true,
        omp,
      });
    case "invalid_params":
    case "unknown_method":
      return new AppFailure({
        code: "invalid_args",
        message: error.message,
        retryable: false,
        omp,
      });
    case "agent_busy":
      // The words A0's RPC port used for omp's refusal: plain words, never omp's own text.
      return new AppFailure({
        code: "agent_busy",
        message: "The chat is still busy.",
        retryable: true,
        omp,
      });
    case "session_busy":
    case "stale_cursor":
    case "unknown_since":
      return new AppFailure({ code: "conflict", message: error.message, retryable: true, omp });
    default:
      return new AppFailure({ code: "omp_error", message: error.message, retryable: false, omp });
  }
}

/**
 * How a chat event stands in a replay (`ReplayPart`). omp writes a chat's file from its first reply's end on, and each
 * message as it ends: at a reply's end the file holds all of the turn up to it, as nothing that runs then began before
 * it. A tool's updates belong to no turn: a background job reports on its call after the turn. The commands (94 KB) are
 * asked for by the `/` menu and the palette; pushed at each open they were 1.5 s of a new chat's 2 s over a
 * cross-border link (2026-12-23). omp counts its messages from 1 at each start: `run`, when it was started, tells the half
 * reply of one that ended from the reply of the next with the same number, which took its words out of the replay.
 */
function replayPart(payload: ChatSessionEvent, run: number): ReplayPart {
  if (payload.kind !== "event") return {};
  const { event } = payload;
  switch (event.type) {
    case "agent_start":
      return { turn: "start" };
    case "agent_end":
      return { turn: "end" };
    case "leaf_changed":
      return { turn: "back" };
    case "message_start":
      // One that holds words already is a running reply told again, as this server took its chat over: pieces that came
      // just before are in it, and a page that opened the chat then read them twice.
      if (
        "messageId" in event &&
        event.message.role === "assistant" &&
        event.message.content.length > 0
      )
        return { key: `${run}:${event.messageId}`, whole: true, turn: "in" };
      return { turn: "in" };
    case "turn_start":
    case "turn_end":
    case "tool_execution_start":
      return { turn: "in" };
    case "message_update":
      return "messageId" in event ? { key: `${run}:${event.messageId}`, turn: "in" } : {};
    case "message_end":
      return {
        ...("messageId" in event ? { key: `${run}:${event.messageId}`, whole: true } : {}),
        turn: event.message.role === "assistant" ? "filed" : "in",
      };
    case "tool_execution_update":
      return { key: `tool:${event.toolCallId}`, latest: true };
    case "tool_execution_end":
      return { key: `tool:${event.toolCallId}`, whole: true, turn: "in" };
    case "subagent_progress":
      return { key: `agent:${event.payload.progress.id}`, latest: true };
    case "available_commands":
      return { key: event.type, latest: true, asked: true };
    case "command_output":
      return { passing: true };
    default:
      return {};
  }
}

/** Whether it tells what was said or done in a turn. */
function isOfATurn(payload: ChatSessionEvent): boolean {
  const { turn, key = "" } = replayPart(payload, 0);
  return (turn !== undefined && turn !== "end") || key.startsWith("tool:");
}

/** What shows as a notice in the chat, with its × to close it. */
const NOTICES: ReadonlySet<string> = new Set(["command_output", "notice", "ui_notify"]);
const isNotice = (payload: ChatSessionEvent): boolean =>
  payload.kind === "event" && NOTICES.has(payload.event.type);

/** The delta forms already made, one per whole `message_update`: every connection that asked for deltas shares it. */
const deltaForms = new WeakMap<object, ChatSessionEvent>();

/**
 * A `message_update` in the whole form (the message so far, and omp's `partial` beside the increment) cut to the delta
 * form, as the chat host itself sends it when every viewer asked for deltas (`chat-program/events.ts`); undefined for any
 * other payload.
 */
function deltaForm(payload: ChatSessionEvent): ChatSessionEvent | undefined {
  if (payload.kind !== "event") return undefined;
  const { event } = payload;
  if (event.type !== "message_update" || !("messageId" in event) || !("content" in event.message))
    return undefined;
  const known = deltaForms.get(payload);
  if (known !== undefined) return known;
  const { partial: _partial, ...increment } =
    event.assistantMessageEvent as typeof event.assistantMessageEvent & {
      readonly partial?: unknown;
    };
  const slim = {
    ...payload,
    event: {
      type: "message_update",
      messageId: event.messageId,
      message: { role: event.message.role },
      assistantMessageEvent: increment,
    },
  } as ChatSessionEvent;
  deltaForms.set(payload, slim);
  return slim;
}

/** The light forms already made, one per finished tool result: every connection that asked for them shares it. */
const lightResults = new WeakMap<object, ChatSessionEvent>();

/**
 * A finished tool result as its closed row shows it (`lightEntry`, as a chat's windows bring it), without its output: one
 * of 20 KB went whole to each open app, though no closed row shows any of it. An opened one is read by its call
 * (`readEntryOutput`). Undefined for any other payload.
 */
function lightResultForm(payload: ChatSessionEvent): ChatSessionEvent | undefined {
  if (payload.kind !== "event" || payload.event.type !== "message_end") return undefined;
  const { event } = payload;
  if (event.message.role !== "toolResult") return undefined;
  const known = lightResults.get(payload);
  if (known !== undefined) return known;
  const light = {
    ...payload,
    event: { ...event, message: lightEntry({ type: "message", message: event.message }).message },
  } as unknown as ChatSessionEvent;
  lightResults.set(payload, light);
  return light;
}

/** A0's stateful bridge between the chat session port and one chat host process per chat. */
export class ChatSessionPortRuntime {
  readonly #context: A0PortContext;
  readonly #entries = new Map<ThreadId, ChatEntry>();
  /** Each send with a `sendId` and its answer, for its repeats (`request`). */
  readonly #sends: TakenSends;
  /**
   * The opens of chats by their id still under way: a page sends its chat's requests (the subscription's setup, omp's
   * state) beside the open, one round trip instead of two (`host.open-early`), and each waits here until the chat is
   * held. Ends, ok or failed, with its open.
   */
  readonly #opening = new Map<ThreadId, Promise<void>>();
  /** A chat's earlier ids, after a session switch moved it: each names the id it moved to. */
  readonly #aliases = new Map<ThreadId, ThreadId>();
  /** The connections a refused delete's chat is opening again for, until that open ends: `closed` once they close. */
  readonly #pendingReopens = new Map<string, { closed: boolean }>();
  /** Each chat's last message or Stop that omp does not have yet (`#inOrder`). */
  readonly #onTheWay = new Map<ThreadId, Promise<void>>();
  /** The renames of each chat, one after another: a second rename waits for the first to finish. */
  readonly #renames = new Map<ThreadId, Promise<void>>();
  /** Chats whose process is starting and whose host has not said hello yet: an exit now is a failed start. */
  readonly #awaitingHello = new Set<ChatEntry>();
  /** Chats whose host, on another protocol, was asked to hand them back as this server started (D2, `handingBack`). */
  readonly #handingBack = new Set<ThreadId>();
  /** The new chats kept ready, by folder; the folder used last comes last (`#prepareSpare`). */
  readonly #spares = new Map<FolderPath, Spare>();
  readonly #begunAt = Date.now();
  #closed = false;
  /** The app's own continue after a usage limit (#2781); absent without its file. */
  readonly #usageResume: UsageResume | undefined;
  /** The going on of chats a provider's ended sign-in stopped; absent without its file. */
  readonly #signInResume: SignInResume | undefined;
  /** The usage pause of the chats marked for it (#2781 part 3); absent without its file. */
  readonly #usagePause: UsagePause | undefined;
  /** An omp update's hold on queued tasks and the app's continues; absent without its file. */
  readonly #updateHold: UpdateHold | undefined;
  /** Settles once the kept hold is back: nothing the hold stops goes before it is known. */
  readonly #updateHoldRestored: Promise<void>;
  /** What waits in the chats' queues, kept for the server after this one; absent without its folder. */
  readonly #waiting: WaitingMessages | undefined;
  /** Starts a chat's program again that has grown. */
  readonly #memory: ChatMemory;
  /** Stops following the usage watch. */
  readonly #stopUsageWatch: () => void;

  constructor(context: A0PortContext) {
    this.#context = context;
    this.#usageResume =
      context.usageResumeFile === undefined
        ? undefined
        : new UsageResume({
            now: context.usageResumeClock?.now ?? Date.now,
            timer: context.usageResumeClock?.timer ?? SPARE_TIMER,
            ...usageResumeFile(context.usageResumeFile),
            folderOf: (threadId) => context.processRegistry.folderOf(threadId),
            resume: (threadId, paused) => this.#continueStopped(threadId, paused),
            ...(context.logger === undefined ? {} : { logger: context.logger }),
          });
    void this.#usageResume?.restore();
    this.#signInResume =
      context.signInResumeFile === undefined
        ? undefined
        : new SignInResume({
            now: context.usageResumeClock?.now ?? Date.now,
            timer: context.usageResumeClock?.timer ?? SPARE_TIMER,
            ...signInResumeFile(context.signInResumeFile),
            // A harness this server does not have: nobody can tell, so its chat goes on waiting.
            signedInAt: async ({ provider, harness }) =>
              (await context.harnesses.named(harness)?.signedInAt(provider)) ?? null,
            providerOf: (threadId) => this.#providerOf(threadId),
            resume: (threadId, paused) => this.#continueStopped(threadId, paused),
            ...(context.logger === undefined ? {} : { logger: context.logger }),
          });
    void this.#signInResume?.restore();
    this.#updateHold =
      context.updateHoldFile === undefined
        ? undefined
        : new UpdateHold({
            now: context.usageResumeClock?.now ?? Date.now,
            timer: context.usageResumeClock?.timer ?? SPARE_TIMER,
            ...updateHoldFile(context.updateHoldFile),
            ...(context.logger === undefined ? {} : { logger: context.logger }),
          });
    this.#updateHoldRestored = this.#updateHold?.restore() ?? Promise.resolve();
    this.#waiting =
      context.waitingMessagesDir === undefined
        ? undefined
        : new WaitingMessages(context.waitingMessagesDir, (threadId, error) =>
            context.logger?.warn("chat_session.waiting_messages_failed", {
              threadId,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
    this.#sends = new TakenSends(
      context.takenSendsFile,
      async () => this.#waiting?.written(),
      (error) =>
        context.logger?.warn("chat_session.taken_sends_failed", {
          error: error instanceof Error ? error.message : String(error),
        }),
    );
    this.#usagePause =
      context.usagePauseFile === undefined
        ? undefined
        : new UsagePause({
            now: context.usageResumeClock?.now ?? Date.now,
            timer: context.usageResumeClock?.timer ?? SPARE_TIMER,
            ...usagePauseFile(context.usagePauseFile),
            ...(context.usagePauseExtrasFile === undefined
              ? {}
              : usagePauseExtrasFile(context.usagePauseExtrasFile)),
            chats: () =>
              [...this.#entries]
                .filter(([, entry]) => this.#isRunning(entry))
                .map(([threadId]) => threadId),
            shareOf: (threadId, meter) => context.usageShares?.shareOf(threadId, meter) ?? null,
            providerOf: (threadId) => this.#providerOf(threadId),
            // A chat whose host never answers (one that never says hello) must not stall the rules for every chat.
            pause: (threadId) =>
              within(this.#holdAgents(threadId, "pause"), USAGE_HOLD_MS, this.#timer).then(
                (done) => done === true,
              ),
            resume: (threadId) =>
              within(this.#holdAgents(threadId, "resume"), USAGE_HOLD_MS, this.#timer).then(
                (done) => done === true,
              ),
            // One with no omp since the computer was started is paused as it was before.
            isPaused: (threadId) =>
              this.#pausedOrWished(threadId) ||
              typeof this.#waiting?.left.get(threadId)?.pausedAt === "number",
            folderOf: (threadId) => context.processRegistry.folderOf(threadId),
            isAgents: (threadId) => context.isAgentsChat?.(threadId) === true,
            isMetered: (threadId) =>
              this.#isMetered(this.#entryOrUndefined(threadId)?.bootstrap.harness),
            meterOf: (threadId, providerId) =>
              this.#meterOf(this.#entryOrUndefined(threadId)?.bootstrap.harness, providerId),
            ...(context.usagePace === undefined ? {} : { pace: context.usagePace }),
            ...(context.logger === undefined ? {} : { logger: context.logger }),
          });
    const usagePause = this.#usagePause;
    const restored = usagePause?.restore() ?? Promise.resolve();
    // The usage reads are judged once the kept marks and holds are back. After each judgment, each running chat's
    // host learns the providers its subagents may not use now (#108).
    const stopUsageReads =
      usagePause === undefined || context.usageLimits === undefined
        ? () => undefined
        : context.usageLimits.subscribe((result, harness) => {
            void restored.then(() => usagePause.onUsage(result, harness));
          });
    const stopProviderHolds =
      usagePause?.onJudged(() => {
        for (const entry of new Set(this.#entries.values())) void this.#sendProviderHolds(entry);
      }) ?? (() => undefined);
    // A rule's own pause is none of the reader's, and it counts as the rule's only once its hold is set.
    const stopHolds = usagePause?.onChange((threadId) => this.#tellPaused(threadId));
    this.#stopUsageWatch = () => {
      stopUsageReads();
      stopProviderHolds();
      stopHolds?.();
    };
    this.#memory = new ChatMemory({
      now: Date.now,
      timer: SPARE_TIMER,
      memoryOf: programMemory,
      ...context.chatMemory,
      chats: () =>
        [...new Set(this.#entries.values())].map((entry) => ({
          threadId: entry.bootstrap.threadId,
          pid: entry.process.pid,
          startedAt: entry.startedAt,
          heardAt: entry.heardAt ?? entry.startedAt,
        })),
      restart: (threadId) => {
        const entry = this.#entryOrUndefined(threadId);
        if (entry === undefined) return;
        entry.restartWhenSettled = true;
        void this.#restartIfSettled(entry);
      },
      ...(context.logger === undefined ? {} : { logger: context.logger }),
    });
    context.processRegistry.setIdleHooks({
      // A chat the app continues after a usage limit, or once somebody signed in, keeps its omp until then, watched or
      // not (#2781).
      isSettled: (threadId) => this.#hasNothingLeft(threadId),
      stopped: (threadId, process, refusedDelete) =>
        this.#forgetStopped(threadId, process, refusedDelete),
    });
  }

  readonly handlers: Readonly<Record<string, PortHandler>> = {
    // The dispatcher parses each method's zod args before invoking this boundary.
    open: (args, call) => this.open(args as OpenThreadArgs, call),
    prepareNew: (args) => this.prepareNew(args as PrepareNewChatArgs),
    request: (args, call) => this.request(args as ChatRequestArgs, call),
    subscribe: (args) => this.subscribe(args as SubscribeArgs),
    restart: (args) => this.restart(args as { threadId: ThreadId }),
    close: (args, call) => this.close(args as { threadId: ThreadId }, call),
    rename: (args) => this.rename(args as SessionRenameArgs),
    answer: (args, call) => this.answer(args as AnswerHostRequestArgs, call),
    // A page asks for these beside the chat's open (`host.open-early`): they wait for it, and answer at once otherwise.
    openRequests: (args) =>
      this.#afterOpen(args, () => this.openRequests(args as { threadId: ThreadId })),
    uiState: (args) => this.#afterOpen(args, () => this.uiState(args as { threadId: ThreadId })),
    setSubagentSubscription: (args, call) =>
      this.setSubagentSubscription(args as SetSubagentSubscriptionArgs, call),
    setEventOptions: (args, call) => this.setEventOptions(args as SetEventOptionsArgs, call),
    pauseAll: (args) => this.pauseAll(args as PauseAllArgs),
    updateHold: () => this.updateHold(),
    setUpdateHold: (args) => this.setUpdateHold(args as SetUpdateHoldArgs),
    chatHosts: () => this.chatHosts(),
    cancelContinue: (args) => this.cancelContinue(args as { threadId: ThreadId }),
    closeNotice: (args) => this.closeNotice(args as CloseNoticeArgs),
    setUsagePause: (args) => this.setUsagePause(args as SetUsagePauseArgs),
    usageRules: () => this.usageRules(),
    setUsageRule: (args) => this.setUsageRule(args as UsageRule),
    removeUsageRule: (args) => this.removeUsageRule(args as RemoveUsageRuleArgs),
    usageQueue: () => this.usageQueue(),
    // Apps from before the held chats went on together still offer an order: there is none to keep.
    orderUsageQueue: async () => null,
    continueHeld: (args) => this.continueHeld(args as { threadId: ThreadId }),
    skipHeld: (args) => this.skipHeld(args as { threadId: ThreadId }),
    usageActivity: () => this.usageActivity(),
    usageShares: (args) => this.usageShares(args as UsageSharesArgs),
    usageBudgets: () => this.usageBudgets(),
    setUsageBudget: (args) => this.setUsageBudget(args as SetUsageBudgetArgs),
    usageRuleScopes: () => this.usageRuleScopes(),
    setUsageRuleScope: (args) => this.setUsageRuleScope(args as SetUsageRuleScopeArgs),
    pauseProvider: (args) => this.pauseProvider(args as PauseProviderArgs),
    runningModels: () => this.runningModels(),
    firstPrompts: (args) => this.firstPrompts(args as FirstPromptsArgs),
  };

  /** A page shows the folder: a new chat is kept ready there, if this server keeps them (#2760). */
  prepareNew(args: PrepareNewChatArgs): null {
    this.#prepareSpare(args.folderPath);
    return null;
  }

  /**
   * The first message of each chat, as this server sent it to omp: a page that did not send it names the chat by it, as
   * the page that did, until omp writes the chat's file and its title (#2825).
   */
  firstPrompts(args: FirstPromptsArgs): FirstPromptsResult {
    return args.threadIds.flatMap((threadId) => {
      const text = this.firstPromptOf(threadId);
      return text === undefined ? [] : [{ threadId, text }];
    });
  }

  firstPromptOf(threadId: ThreadId): string | undefined {
    return this.#entryOrUndefined(threadId)?.firstPrompt;
  }

  /** "Don't continue": the app does not continue the chat after its usage limit (#2781). */
  cancelContinue(args: { threadId: ThreadId }): null {
    this.#usageResume?.cancel(args.threadId);
    this.#signInResume?.cancel(args.threadId);
    return null;
  }

  /** A notice was closed: the chat's stream keeps it no longer, so it does not come back with the next opening. */
  closeNotice({ threadId, seqs }: CloseNoticeArgs): null {
    const entry = this.#entryOrUndefined(threadId);
    if (entry !== undefined)
      this.#context.replay.forget(
        entry.stream,
        ({ seq, payload }) => seqs.includes(seq) && isNotice(payload as ChatSessionEvent),
      );
    return null;
  }

  /** Marks the chat to pause at its share of its provider's 5-hour limit, or unmarks it (#2781 part 3). */
  async setUsagePause(args: SetUsagePauseArgs): Promise<null> {
    const usagePause = this.#usagePause;
    if (usagePause === undefined) {
      throw new AppFailure({
        code: "unavailable",
        message: "This server cannot pause chats at a usage limit.",
        retryable: false,
      });
    }
    const threadId = this.#aliases.get(args.threadId) ?? args.threadId;
    const folder = this.#context.processRegistry.folderOf(threadId);
    if (folder === undefined) throw notFound("Open the chat before you set its usage pause.");
    if (
      args.percent !== null &&
      !this.#isMetered(this.#context.processRegistry.harnessOf(threadId))
    )
      throw notByUsage(", so it cannot pause this chat at a limit. A rule by the clock can.");
    await usagePause.setMark(threadId, folder, args.percent);
    return null;
  }

  /** The usage pause, or the reason this server has none. */
  #usagePauseOrFail(): UsagePause {
    if (this.#usagePause !== undefined) return this.#usagePause;
    throw new AppFailure({
      code: "unavailable",
      message: "This server cannot pause chats at a usage limit.",
      retryable: false,
    });
  }

  /** The usage rules, each with the chats it holds, and the time zone of their hours (#2836). */
  usageRules(): UsageRulesResult {
    const usagePause = this.#usagePauseOrFail();
    return {
      rules: usagePause.rules().map(({ rule, held }) => ({ rule, held: [...held] })),
      timeZone: usagePause.timeZone,
    };
  }

  /** Adds a usage rule or replaces the one with its id; chats are named by the ids the pages know (#2836). */
  async setUsageRule(rule: UsageRule): Promise<null> {
    const usagePause = this.#usagePauseOrFail();
    const chats = [...new Set(rule.chats.map((id) => this.#aliases.get(id) ?? id))];
    if ((rule.fiveHourAt ?? rule.weeklyAt ?? rule.paceAt) !== null)
      for (const harness of await Promise.all(chats.map((id) => this.#harnessIdOf(id))))
        if (!this.#isMetered(harness))
          throw notByUsage(
            `: a rule with a limit cannot list a chat of ${this.#context.harnesses.named(harness)?.name ?? harness}. One by the clock can.`,
          );
    await usagePause.setRule({ ...rule, chats });
    return null;
  }

  /** The log for a chat's lines (`chatLog`). */
  #log({ bootstrap }: ChatEntry): Logger | undefined {
    const { logger } = this.#context;
    return logger === undefined ? undefined : chatLog(logger, bootstrap.harness);
  }

  /** Whether the limits of the accounts a harness's chats spend are read. */
  #isMetered(harness: string | undefined): boolean {
    return harness === undefined || this.#context.usageLimits?.reads(harness) === true;
  }

  /** What the windows of a provider are counted under for a harness's chats (`LimitsByHarness.meter`). */
  #meterOf(harness: string | undefined, providerId: string): string {
    return this.#context.usageLimits?.meter(harness, providerId) ?? providerId;
  }

  /** Whose a chat is (`ChatStart.harness`), open here or not. */
  async #harnessIdOf(threadId: ThreadId): Promise<string | undefined> {
    const { harnesses, resolveThread } = this.#context;
    const entry = this.#entryOrUndefined(threadId);
    if (entry !== undefined) return entry.bootstrap.harness;
    if (harnesses.others.length === 0) return undefined;
    const chat = await resolveThread(threadId, new AbortController().signal);
    return chat === undefined ? undefined : harnesses.idOf(chat.sessionFile);
  }

  /** Removes a usage rule; the chats it held continue unless another rule holds them (#2836). */
  async removeUsageRule(args: RemoveUsageRuleArgs): Promise<null> {
    await this.#usagePauseOrFail().removeRule(args.id);
    return null;
  }

  /** The held chats (#2836). They go on together, so none has a time of its own. */
  usageQueue(): UsageQueueResult {
    const held = this.#usagePauseOrFail().held();
    return { chats: held.map((chat) => ({ ...chat, continuesAt: null })) };
  }

  /** Continues a held chat now (#2836). */
  async continueHeld(args: { threadId: ThreadId }): Promise<null> {
    await this.#usagePauseOrFail().continueNow(this.#aliases.get(args.threadId) ?? args.threadId);
    return null;
  }

  /** Skips a held chat's continuing: it stays paused, and the rules let it be (#2836). */
  async skipHeld(args: { threadId: ThreadId }): Promise<null> {
    await this.#usagePauseOrFail().skip(this.#aliases.get(args.threadId) ?? args.threadId);
    return null;
  }

  /** What the usage pause did, newest first (#2836). */
  usageActivity(): UsageActivityResult {
    return { entries: [...this.#usagePauseOrFail().activity()] };
  }

  /**
   * Each provider's 5-hour window split among the chats that used it, chats named by the ids the pages know (#14): of
   * omp's accounts, or of another harness's.
   */
  usageShares({ harness }: UsageSharesArgs): UsageSharesResult {
    const { providers } = this.#context.usageShares?.snapshot() ?? { providers: [] };
    const known = new Map([...this.#aliases].map(([page, own]) => [own, page]));
    return {
      providers: (this.#context.usageLimits?.of(harness, providers) ?? providers).map(
        (provider) => ({
          ...provider,
          chats: provider.chats.map((chat) => ({
            ...chat,
            threadId: known.get(chat.threadId) ?? chat.threadId,
          })),
        }),
      ),
    };
  }

  /** The chats' own budgets (#14). */
  usageBudgets(): UsageBudgetsResult {
    const known = new Map([...this.#aliases].map(([page, own]) => [own, page]));
    return {
      budgets: [...this.#usagePauseOrFail().budgets()].map(([threadId, { percent }]) => ({
        threadId: known.get(threadId) ?? threadId,
        percent,
      })),
    };
  }

  /** Gives the chat its own budget of its provider's 5-hour window, or removes it (#14). */
  async setUsageBudget(args: SetUsageBudgetArgs): Promise<null> {
    const usagePause = this.#usagePauseOrFail();
    const threadId = this.#aliases.get(args.threadId) ?? args.threadId;
    const folder = this.#context.processRegistry.folderOf(threadId);
    if (folder === undefined) throw notFound("Open the chat before you set its budget.");
    if (
      args.percent !== null &&
      !this.#isMetered(this.#context.processRegistry.harnessOf(threadId))
    )
      throw notByUsage(", so it cannot give this chat a part of a limit.");
    await usagePause.setBudget(threadId, folder, args.percent);
    return null;
  }

  /** Who each usage rule pauses, when not just the chats it lists (#14). */
  usageRuleScopes(): UsageRuleScopesResult {
    return {
      scopes: [...this.#usagePauseOrFail().scopes()].map(([id, scope]) => ({ id, ...scope })),
    };
  }

  /** Sets who a usage rule pauses: its chats, or every chat, on any provider or one (#14). */
  async setUsageRuleScope(args: SetUsageRuleScopeArgs): Promise<null> {
    await this.#usagePauseOrFail().setRuleScope(args.id, {
      everyChat: args.everyChat,
      provider: args.provider,
    });
    return null;
  }

  /** The chats marked to pause at their usage limit, by folder, and each change with the chat's folder (#2781). */
  readonly usagePauses = {
    usagePausesIn: (folder: string) => this.#usagePause?.marksIn(folder) ?? [],
    onUsagePauseChange: (
      listener: (
        threadId: ThreadId,
        folder: string,
        percent: number | null,
        hold: UsagePauseHold | null,
      ) => void,
    ): (() => void) => this.#usagePause?.onChange(listener) ?? (() => undefined),
    /** Whether a mark or a budget is set for the chat: usage settings only this server holds. */
    isSetFor: (threadId: ThreadId): boolean => this.#usagePause?.hasMarkOrBudget(threadId) ?? false,
  };

  /** The provider of the model a running chat uses now; null when its omp is not running. */
  async #providerOf(threadId: ThreadId): Promise<string | null> {
    const entry = this.#entryOrUndefined(threadId);
    if (entry === undefined || entry.bootstrap.threadId !== threadId || !this.#isRunning(entry)) {
      return null;
    }
    // One that does not answer must not hold up the rules of every other.
    const state = await within(entry.client.request("get_state", {}), HOST_ANSWER_MS, this.#timer);
    return state?.model?.provider ?? null;
  }

  /** Pauses or resumes a chat's agents as omp's `/pause` does (`#setPause`); false when the server does not hold the chat. */
  async #holdAgents(threadId: ThreadId, method: "pause" | "resume"): Promise<boolean> {
    const entry = this.#entryOrUndefined(threadId);
    if (entry !== undefined && entry.bootstrap.threadId === threadId) {
      await this.#setPause(entry, method);
      return true;
    }
    const left = this.#waiting?.left.get(threadId);
    if (method === "pause" || left === undefined) return false;
    this.#waiting?.leave(threadId, { ...left, pausedAt: null });
    void this.goOnWithWaiting();
    return true;
  }

  /** The chats the app continues after a usage limit, by folder, and each change with the chat's folder (#2781). */
  readonly continuing = {
    continuingIn: (
      folder: string,
    ): readonly { readonly id: ThreadId; readonly continuesAt: number }[] => {
      const registry = this.#context.processRegistry;
      return [...(this.#usageResume?.due() ?? [])]
        .filter(([id, due]) => (registry.folderOf(id) ?? due.folder) === folder)
        .map(([id, { at }]) => ({ id, continuesAt: at }));
    },
    onContinueChange: (
      listener: (
        threadId: ThreadId,
        folder: string | undefined,
        continuesAt: number | null,
      ) => void,
    ): (() => void) =>
      this.#usageResume?.onChange((threadId, continuesAt, folder) =>
        listener(
          threadId,
          this.#context.processRegistry.folderOf(threadId) ?? folder ?? undefined,
          continuesAt,
        ),
      ) ?? (() => undefined),
  };

  readonly #waitingListeners = new Set<() => void>();
  /** Hear each chat that settles after a turn: a queued task's chat is free again (#14). */
  readonly #turnEndListeners = new Set<(threadId: ThreadId) => void>();

  /**
   * Whether a chat waits for an answer from you (an approval or a question), and each change: the running list (D1);
   * and omp's questions that wait in each chat, for the dashboard's questions (D7).
   */
  readonly waiting = {
    // A call of a page's tool waits for that page, not for you.
    waitingFor: (threadId: ThreadId): boolean => {
      const entry = this.#entryOrUndefined(threadId);
      if (entry === undefined || entry.apart === true) return false;
      return [...entry.openRequests.values()].some(({ request }) => isHostDialogRequest(request));
    },
    /** Each chat with omp's questions that stop it until you answer (`isOmpQuestion`), oldest first. */
    asks: (): readonly WaitingAsks[] => {
      const chats: WaitingAsks[] = [];
      for (const entry of this.#entries.values()) {
        if (entry.apart === true) continue;
        const requests: OmpQuestionRequest[] = [];
        let at = 0;
        for (const open of [...entry.openRequests.values()].sort(
          (left, right) => left.at - right.at,
        )) {
          if (!isOmpQuestion(open.request)) continue;
          requests.push(open.request);
          at = open.at;
        }
        if (requests.length === 0) continue;
        chats.push({
          threadId: entry.bootstrap.threadId,
          folder: entry.bootstrap.folderPath,
          requests,
          at,
        });
      }
      return chats;
    },
    onWaitingChange: (listener: () => void): (() => void) => {
      this.#waitingListeners.add(listener);
      return () => {
        this.#waitingListeners.delete(listener);
      };
    },
  };

  /** Questions of the app's own about a chat, for the person in that chat. */
  readonly own = {
    /**
     * Asks the person in the chat, as the chat's own approvals are asked and answered: on every device, in the list of
     * waiting chats and in notifications. Undefined for a chat that runs nowhere here. Its answer is null once the question
     * is gone unanswered: taken back, or the chat's process ended.
     */
    ask: (
      threadId: ThreadId,
      dialog: ApproveDialog,
    ): { readonly answer: Promise<ApproveAnswer | null>; withdraw(): void } | undefined => {
      const entry = this.#entryOrUndefined(threadId);
      if (entry === undefined) return undefined;
      const request = {
        id: `app-${crypto.randomUUID()}`,
        method: "ui.approve",
        params: dialog,
      } as const;
      const answer = new Promise<ApproveAnswer | null>((resolve) => {
        entry.openRequests.set(request.id, {
          request,
          at: Date.now(),
          resolve: (given) => resolve(given as ApproveAnswer),
          reject: () => resolve(null),
        });
        this.#waitingChanged();
        this.#receive(entry, { kind: "host_request", request });
      });
      const withdraw = () => {
        if (entry.openRequests.has(request.id))
          this.#receive(entry, {
            kind: "event",
            event: { type: "ui_cancel", requestId: request.id },
          });
      };
      return { answer, withdraw };
    },
    /** Whether a chat still runs in the program of a version before: it is started anew once its turn is over. */
    olderPrograms: (): boolean =>
      [...this.#entries.values()].some(
        ({ restartWhenSettled, takeover }) =>
          restartWhenSettled === true || takeover?.restartWhenSettled === true,
      ),
    /** What the chat's agent does now, in its own words. */
    doing: (threadId: ThreadId): string | null => this.#entryOrUndefined(threadId)?.doing ?? null,
  };

  #waitingChanged(): void {
    for (const listener of this.#waitingListeners) {
      try {
        listener();
      } catch {
        // A running-list observer must not break a chat's requests or other observers.
      }
    }
  }

  /** The session file an open chat runs, known before omp writes it (a new chat writes its file after its first reply). */
  sessionFileOf(threadId: ThreadId): SessionFilePath | undefined {
    return this.#entryOrUndefined(threadId)?.bootstrap.sessionFile;
  }

  /**
   * The chat as a command session for the A1 gateway; undefined for a chat no host here serves. Its events follow the
   * chat across a restart and a session switch.
   */
  commandSessionFor(threadId: ThreadId): CommandSession | undefined {
    const entry = this.#entryOrUndefined(threadId);
    if (entry === undefined || this.#context.processRegistry.isStopping(entry.bootstrap.threadId)) {
      return undefined;
    }
    return {
      availableCommands: async () => {
        await this.#ensureRunning(entry);
        if (!this.#answers(entry, "get_available_commands")) return [];
        return (await this.#send(entry, "get_available_commands", {})).commands;
      },
      prompt: (text, signal) => this.#commandPrompt(entry, text, signal),
      onEvent: (listener) =>
        this.#watchPayloads(entry, (payload) => {
          const event = payload.kind === "event" ? commandEvent(payload.event) : undefined;
          if (event !== undefined) listener(event);
        }),
    };
  }

  /**
   * Opens a chat. An open by the chat's id is known at once (before its first wait), so the requests a page sends beside
   * it in the same connection find it under way and wait for it (`#whenOpened`).
   */
  open(args: OpenThreadArgs, call: PortHandlerContext): Promise<ChatOpenResult> {
    const opening = this.#openNow(args, call);
    if (!("threadId" in args)) return opening;
    const { threadId } = args;
    // With one already under way, that and this: a page that went while its chat started takes the start with it, and the
    // next page's open waits for its end. That page's requests were refused as those of a chat the server does not have.
    const settled = Promise.allSettled([this.#opening.get(threadId), opening]).then(
      () => undefined,
    );
    this.#opening.set(threadId, settled);
    void settled.then(() => {
      if (this.#opening.get(threadId) === settled) this.#opening.delete(threadId);
    });
    return opening;
  }

  /** Whether the chat can be asked: held, and its host has said hello and is not being stopped. */
  #canBeAsked(threadId: ThreadId): boolean {
    const entry = this.#entryOrUndefined(threadId);
    return (
      entry !== undefined &&
      !this.#awaitingHello.has(entry) &&
      !this.#context.processRegistry.isStopping(entry.bootstrap.threadId)
    );
  }

  /**
   * A request for a chat whose open is still under way waits until its host can be asked (or the open failed). One that
   * came while the host was starting was refused ("omp has not been started"), and a message queued for the chat was lost
   * with it (Dec 22: an access notice, in one run of ten).
   */
  async #whenOpened(threadId: ThreadId): Promise<void> {
    // Another may have begun while one was waited for: the chat was stopped in its start, and opened again.
    for (
      let pending = this.#opening.get(threadId);
      pending !== undefined && !this.#canBeAsked(threadId);
      pending = this.#opening.get(threadId)
    )
      await pending;
  }

  /**
   * Until the chat's start, or its takeover, is through. What a message leaves to do is kept from then on, and a start that
   * fails, or that its program's end cuts off, takes the chat from this server with all it was given meanwhile.
   */
  async #whenThere(threadId: ThreadId): Promise<void> {
    const pending = () =>
      this.#opening.get(threadId) ?? this.#entryOrUndefined(threadId)?.takingOver;
    for (let start = pending(); start !== undefined; start = pending()) await start;
  }

  /** `answer()` once the open of the chat `args` names is through; at once when none is under way. */
  #afterOpen<T>(args: unknown, answer: () => T): T | Promise<T> {
    const { threadId } = args as { threadId: ThreadId };
    const pending = this.#opening.get(threadId);
    return pending === undefined || this.#canBeAsked(threadId) ? answer() : pending.then(answer);
  }

  async #openNow(args: OpenThreadArgs, call: PortHandlerContext): Promise<ChatOpenResult> {
    const registry = this.#context.processRegistry;
    // A slow open says where its time went (#2768): when each step ended, from the open's start.
    const began = Date.now();
    const steps: Record<string, number> = {};
    const step = (name: string): void => {
      steps[`${name}_ms`] = Date.now() - began;
    };
    /** A count a slow open logs beside its steps' times. */
    const count = (name: string, value: number): void => {
      steps[name] = value;
    };
    const slow = (how: "spare" | "joined" | "started", threadId: ThreadId): void => {
      const total = Date.now() - began;
      if (total >= SLOW_OPEN_MS)
        this.#context.logger?.info("chat_session.open_steps", {
          threadId,
          how,
          total_ms: total,
          ...steps,
        });
    };
    // A new chat in a folder with one ready takes it: no omp to start, no wait (#2760). Only omp's are kept ready.
    const harness = "start" in args ? this.#context.harnesses.asked(args.harness) : undefined;
    const apart = "start" in args && args.apart === true;
    if ("start" in args && args.start === "new" && harness === undefined && !apart) {
      await this.#refuseWhenUnable({});
      const taken = await this.#takeSpare(args.folderPath, call, step, count);
      if (taken !== undefined) {
        slow("spare", taken.threadId);
        return taken;
      }
      step("spare");
    }
    // A chat whose process is stopping keeps its entry with the bootstrap of its first start: the stop is waited for
    // first, so the open resumes the chat's file (issue 2212).
    if ("threadId" in args) await registry.whenGone(args.threadId, "opened");
    step("stopped");
    const bootstrap = await this.#resolveBootstrap(args, call.signal);
    await this.#refuseWhenUnable(bootstrap);
    step("resolved");
    // Before the look for one that has it open already: two opens of a chat at once would both find none, and each event
    // would then reach the pages twice. A program that was starting for a page that left can begin to stop during the look
    // at omp's lease: it is waited for as well, or two ran on the chat's file, and what was asked of the new one was
    // refused until the old one was gone.
    for (;;) {
      await registry.whenGone(bootstrap.threadId, "opened");
      step("gone");
      const held = this.#entries.get(bootstrap.threadId);
      if (held !== undefined && !registry.has(bootstrap.threadId)) {
        // Stopped while it was started again: its restart ends with that, and a new omp beside it had nobody to use it.
        await held.respawning?.catch(() => undefined);
        if (!registry.has(bootstrap.threadId)) this.#forget(held);
        continue;
      }
      if (held !== undefined) break;
      const refused = await this.#refuseChatHeldElsewhere(bootstrap).then(
        () => undefined,
        (failure: unknown) => ({ failure }),
      );
      step("lease");
      // The lease such a program holds is no other omp's.
      if (registry.isStopping(bootstrap.threadId)) continue;
      if (refused !== undefined) throw refused.failure;
      break;
    }
    // A connection that closed while this open waited released its views before this one was added; nothing awaits
    // between this check and the view, so an open that passes it is released by its connection's close.
    if (call.signal.aborted) throw cancelled("Opening the chat was canceled.");
    const existing = this.#entries.get(bootstrap.threadId);
    if (existing !== undefined && existing.bootstrap.folderPath !== bootstrap.folderPath) {
      throw new AppFailure({
        code: "conflict",
        message: "This chat is already open in another folder",
        retryable: false,
      });
    }
    // Deleted by another page since it was looked up: a delete is refused only once a view is there. omp started on
    // nothing, and what was said to it went into a file that no list can read.
    if (
      existing === undefined &&
      "threadId" in args &&
      this.#context.sessionFileGone?.(bootstrap.sessionFile) === true
    )
      throw chatGone(`The chat's file ${bootstrap.sessionFile} does not exist`);
    // The next server has the chats from here on: a second omp ran beside its own, and what waits was kept as it was before.
    if (this.#closed) throw unavailable("The server is stopping.");
    const process = registry.acquire(chatStart(bootstrap));
    const entry = existing ?? this.#newEntry(bootstrap, process);
    this.#addViewer(entry, call.connectionId);
    if (existing === undefined) {
      entry.apart = apart;
      entry.unsubscribe = this.#listen(entry);
      this.#entries.set(bootstrap.threadId, entry);
      const opens: { readonly aborted: boolean }[] = [];
      entry.starting = {
        opens,
        through: this.#startOpened(entry, args, opens, step).finally(() => {
          entry.starting = undefined;
        }),
      };
    }
    // Whichever open began it: until the start is through, what the chat can do is not known, and it may fail.
    if (entry.starting !== undefined) {
      entry.starting.opens.push(call.signal);
      await entry.starting.through.catch(async (error: unknown) => {
        throw await this.#startFailure(entry, "threadId" in args, error);
      });
      // Given up, while others wanted the chat: only this open's view goes.
      if (call.signal.aborted) {
        this.#releaseView(entry, call.connectionId);
        throw cancelled("Opening the chat was canceled.");
      }
    }
    // The next new chat in this folder is made ready now.
    if ("start" in args && args.start === "new" && harness === undefined)
      this.#prepareSpare(entry.bootstrap.folderPath);
    slow(existing === undefined ? "started" : "joined", entry.bootstrap.threadId);
    return this.#openResult(entry, args.harnesses);
  }

  /**
   * Starts a chat for whoever opens it, up to where its events go out under its own id (`#rekey`; they are held until
   * then). The start belongs to no single open. When the one that began it was given up, the start ended with it: the
   * others had a chat whose events were held for good (what was said there went, and nothing of its answer was seen), or
   * one whose program was dead.
   */
  async #startOpened(
    entry: ChatEntry,
    args: OpenThreadArgs,
    opens: readonly { readonly aborted: boolean }[],
    step: (name: string) => void,
  ): Promise<void> {
    /** A start every open of which was given up ends here, and its program with it. */
    const stillWanted = (): void => {
      // (Not one whose turn has begun by itself: it runs on unwatched, and the next open found a program that says who it
      // is no second time, and waited for that for good.)
      const works = this.#context.processRegistry.busyOf(entry.bootstrap.threadId) === true;
      if (!works && opens.every((signal) => signal.aborted))
        throw cancelled("Opening the chat was canceled.");
    };
    try {
      const first =
        "threadId" in args ? this.#waiting?.starts(entry.bootstrap.threadId) : undefined;
      await this.#start(entry, { first });
      step("started");
      stillWanted();
      let identity = await this.#identity(entry);
      if ("start" in args && args.start === "new" && identity.messageCount > 0) {
        // A new chat starts without --continue, but omp's auto-resume can still restore the folder's newest one. Its
        // startup events are dropped before the new session, so New chat never shows the old transcript.
        entry.startupEvents.length = 0;
        const result = await entry.client.request("new_session", {});
        if (result.cancelled) throw cancelled("Starting the chat was canceled.");
        identity = await this.#identity(entry);
      }
      await this.#waiting?.read;
      // Nothing awaits from here on: what waits in the chat is given to it only when someone has it open.
      stillWanted();
      const waits = this.#waiting?.left.has(identity.threadId) === true;
      // What this omp says of its own empty queue is not what waits in the chat.
      entry.takingUp = waits;
      // A chat opened by its id opens as the bootstrap says: its newest copy, when omp moved it (`#resolveBootstrap`).
      this.#rekey(entry, "threadId" in args ? entry.bootstrap.threadId : undefined, identity);
      step("identified");
      if (waits) this.#giveWaiting(entry);
    } catch (error) {
      // This server ends: its chats run on for the next one (`dispose`).
      if (this.#closed) throw error;
      entry.client.dispose();
      this.#dropEntry(entry);
      const { threadId } = entry.bootstrap;
      // The failed process is stopped and forgotten: the next open starts the chat again. A stop that fails is logged
      // where it happens; the start's own failure is what the callers hear.
      await this.#context.processRegistry
        .stopIfUnwatched(threadId, "opened")
        .catch(() => undefined);
      // Passed over as this server began, for the page that was opening it: with that page gone, nobody went on with it.
      const left = this.#waiting?.left.get(threadId);
      if (left !== undefined && left.closed !== true && opens.every((signal) => signal.aborted))
        void this.goOnWithWaiting(0, threadId);
      throw error;
    }
  }

  /** What an open is told of a start that failed; `byId`: it named the chat, rather than ask for a new one. */
  async #startFailure(entry: ChatEntry, byId: boolean, error: unknown): Promise<AppFailure> {
    const failure = requestFailure("open", error);
    if (failure.appError.code !== "omp_exited") return failure;
    // The chat stopped before it was ready, and its last words say why: a saved model it could not restore offers
    // another model; any other reason reaches the browser as a typed reason.
    const { process } = entry;
    await process.stderrSettled?.();
    // Those reasons are omp's, and mended where omp is set up: any other program's words are said as they are.
    if (entry.bootstrap.harness !== undefined)
      return new AppFailure(failedStart(lastWords(process.stderrTail)));
    const savedModel = savedModelFromOmpText(process.stderrTail);
    if (savedModel !== undefined) return modelUnavailableFailure(savedModel);
    if (byId) return notFound(failure.appError.message);
    return new AppFailure({ ...failure.appError, startup: startupReason(process.stderrTail) });
  }

  /** Opens a new chat from the spare ready in the folder, or undefined when none is usable (#2760). */
  async #takeSpare(
    folderPath: FolderPath,
    call: PortHandlerContext,
    step: (name: string) => void,
    count: (name: string, value: number) => void,
  ): Promise<ChatOpenResult | undefined> {
    const spare = this.#spares.get(folderPath);
    if (spare === undefined) return undefined;
    this.#spares.delete(folderPath);
    const identity = await spare.ready;
    const { entry } = spare;
    const setUp = this.#harnessOf(entry.bootstrap).setUpAt?.(folderPath);
    const changedAt = Math.max(
      (await setUp?.catch(() => 0)) ?? 0,
      this.#context.startsChangedAt?.() ?? 0,
    );
    step("spare_ready");
    if (call.signal.aborted && identity !== undefined && entry.process.status === "running") {
      // Another "New chat" may have made one ready meanwhile: put over it, this one would leave it running, known to nobody.
      if (this.#spares.has(folderPath)) void this.#discardSpare(spare);
      else this.#spares.set(folderPath, spare);
      throw cancelled("Opening the chat was canceled.");
    }
    if (
      identity === undefined ||
      entry.process.status !== "running" ||
      Date.now() - spare.startedAt > SPARE_MAX_AGE_MS ||
      changedAt >= spare.startedAt
    ) {
      await this.#discardSpare(spare);
      return undefined;
    }
    // The spare's own registry view becomes this open's; its events, held since it started, go out with its id.
    this.#stopRefresh(spare);
    this.#entries.set(entry.bootstrap.threadId, entry);
    this.#addViewer(entry, call.connectionId);
    count("spare_held_events", entry.startupEvents.length);
    this.#rekey(entry, undefined, identity);
    step("spare_rekey");
    this.#prepareSpare(folderPath);
    step("spare_next");
    return this.#openResult(entry);
  }

  /**
   * Starts a new chat in the folder and keeps it ready for the next "New chat" there (#2760), unless one is; the
   * folders used least recently, past `SPARE_FOLDERS`, lose theirs.
   */
  #prepareSpare(folderPath: FolderPath): void {
    if (this.#closed || this.#context.newChatsReady !== true) return;
    if (this.#context.noChatAhead?.(folderPath) === true) return;
    const kept = this.#spares.get(folderPath);
    this.#spares.delete(folderPath);
    if (kept !== undefined) {
      this.#spares.set(folderPath, kept);
      return;
    }
    this.#spares.set(folderPath, this.#newSpare(folderPath));
    for (const [folder, spare] of this.#spares) {
      if (this.#spares.size <= SPARE_FOLDERS) break;
      this.#spares.delete(folder);
      void this.#discardSpare(spare);
    }
  }

  /** Starts a new chat in the folder to keep ready, with its replacement due before it ages out. */
  #newSpare(folderPath: FolderPath): Spare {
    const bootstrap = this.#provisionalBootstrap(folderPath);
    const process = this.#context.processRegistry.acquire(chatStart(bootstrap));
    const entry = this.#newEntry(bootstrap, process);
    entry.unsubscribe = this.#listen(entry);
    const spare: Spare = {
      entry,
      startedAt: Date.now(),
      ready: this.#startSpare(entry),
      refresh: undefined,
    };
    spare.refresh = (this.#context.spareTimer ?? SPARE_TIMER).setTimeout(
      () => void this.#refreshSpare(folderPath, spare),
      SPARE_REFRESH_MS,
    );
    return spare;
  }

  /**
   * Replaces the folder's ready new chat with a fresh one before it ages out (#2768): the fresh one takes its place once
   * it is up, and the old one goes, so a "New chat" never waits for an omp to start. One taken or let go meanwhile is
   * left alone, and so is the folder's place among the folders used last.
   */
  async #refreshSpare(folderPath: FolderPath, old: Spare): Promise<void> {
    old.refresh = undefined;
    if (this.#closed || this.#spares.get(folderPath) !== old) return;
    const fresh = this.#newSpare(folderPath);
    const identity = await fresh.ready;
    if (identity === undefined || this.#closed || this.#spares.get(folderPath) !== old) {
      await this.#discardSpare(fresh);
      return;
    }
    this.#spares.set(folderPath, fresh);
    await this.#discardSpare(old);
  }

  /** Starts a spare as an open starts a new chat: its host's hello, then its id, on a new session of its own. */
  async #startSpare(
    entry: ChatEntry,
  ): Promise<{ threadId: ThreadId; sessionFile: SessionFilePath } | undefined> {
    try {
      await this.#start(entry);
      let identity = await this.#identity(entry);
      if (identity.messageCount > 0) {
        // omp's auto-resume restored the folder's newest chat: a new chat never shows it (see `open`).
        entry.startupEvents.length = 0;
        const result = await entry.client.request("new_session", {});
        if (result.cancelled) return undefined;
        identity = await this.#identity(entry);
      }
      return identity;
    } catch (error) {
      this.#context.logger?.warn("chat_session.spare_failed", {
        folder: entry.bootstrap.folderPath,
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  }

  /** The spare's replacement is no longer due: it is taken or let go. */
  #stopRefresh(spare: Spare): void {
    if (spare.refresh !== undefined)
      (this.#context.spareTimer ?? SPARE_TIMER).clearTimeout(spare.refresh);
    spare.refresh = undefined;
  }

  /**
   * Lets a spare go: its host is stopped through the spare's own view (nobody else holds it, and it has no turn). It is
   * never let go into the idle rule first: counted among the unwatched chats, it pushed the chat unwatched longest past
   * the cap (`maxIdle`), and that chat's host stopped for nothing.
   */
  async #discardSpare(spare: Spare): Promise<void> {
    this.#stopRefresh(spare);
    const { entry } = spare;
    entry.unsubscribe();
    entry.client.dispose();
    await this.#context.processRegistry.stop(entry.bootstrap.threadId, 1).catch(() => undefined);
  }

  /**
   * Takes over a chat whose host an earlier server left running (D2), as this server starts: the chat is served here
   * before any browser opens it again, so a turn under way runs on, the idle rule asks its host whether it has settled,
   * and a browser that opens it adds a view. The chat is registered at once; its host is asked for what is live and who
   * it is after (`#takeOver`), so a host busy with a long command holds up only its own chat. A host on another omp is
   * restarted on this server's once the chat settles, between turns, never during one.
   */
  adopt(
    process: OmpProcess,
    hello: ChatHostHello,
    options: { readonly restartWhenSettled: boolean },
  ): void {
    const threadId = ThreadId.parse(hello.session.id);
    const registry = this.#context.processRegistry;
    if (hello.session.file === null || this.#entries.has(threadId) || registry.has(threadId)) {
      void process.release?.();
      return;
    }
    const sessionFile = SessionFilePath.parse(hello.session.file);
    const bootstrap: ThreadBootstrap = {
      threadId,
      folderPath: FolderPath.parse(hello.session.cwd),
      sessionFile,
      goesOn: sessionFile,
      harness: hello.harness,
    };
    registry.adopt(chatStart(bootstrap), process, unusedMs(sessionFile));
    const entry = this.#newEntry(bootstrap, process);
    // Known from its hello now: an omp update reads its version, and a page that opens it what it answers, while the
    // takeover is still under way.
    entry.ompVersion = hello.ompVersion;
    entry.methods = hello.methods;
    entry.takeover = { restartWhenSettled: options.restartWhenSettled };
    entry.unsubscribe = this.#listen(entry);
    this.#entries.set(threadId, entry);
    entry.takingOver = this.#takeOver(entry, options).finally(() => {
      entry.takingOver = undefined;
    });
  }

  async #takeOver(
    entry: ChatEntry,
    options: { readonly restartWhenSettled: boolean },
  ): Promise<void> {
    const { threadId } = entry.bootstrap;
    try {
      await this.#start(entry, { replayLive: true });
      const identity = await this.#identity(entry);
      await this.#waiting?.read;
      const left = this.#waiting?.left.get(threadId);
      // The server before this one ended while it gave the chat what waited: the chat takes the rest, and none twice.
      const partly = left?.giving === true;
      entry.takingUp = partly;
      if (left !== undefined && !partly && entry.working === true)
        await this.#knowPrepared(entry, left);
      // Stopped meanwhile: what waits in it is kept for the omp it is opened in next.
      if (this.#entries.get(threadId) !== entry) return;
      if (!identity.isStreaming) this.#dropStart(entry);
      this.#rekey(entry, threadId, identity);
      if (partly) this.#giveWaiting(entry);
      else this.#keepWaiting(entry);
      // Ended before the chat was taken over, when nobody heard of it (`#receive`).
      if (entry.process.status === "exited") this.#endedByItself(entry, undefined);
    } catch (error) {
      // This server ends: its chats run on for the next one (`dispose`).
      if (this.#closed) return;
      this.#log(entry)?.warn("chat_session.adopt_failed", {
        threadId,
        error: error instanceof Error ? error.message : String(error),
      });
      entry.client.dispose();
      this.#dropEntry(entry);
      await this.#context.processRegistry
        .stopIfUnwatched(threadId, "opened")
        .catch(() => undefined);
      // Passed over while its omp was there: what it had left to do waited until somebody opened it.
      void this.goOnWithWaiting();
      return;
    }
    if (options.restartWhenSettled) {
      entry.restartWhenSettled = true;
      await this.#restartIfSettled(entry);
    }
  }

  /**
   * A chat taken over says that a turn began while it is busy with a background job or a helper alone, for this server to
   * know it is not at rest. No reply is being written: a page that opened the chat since showed it at work, its clock
   * running, for as long as the job ran, which may be days.
   */
  #dropStart({ startupEvents }: ChatEntry): void {
    const at = startupEvents.findIndex(
      (payload) => payload.kind === "event" && payload.event.type === "agent_start",
    );
    if (at !== -1) startupEvents.splice(at, 1);
  }

  /** A message omp had taken for the server before, and still prepares its turn: neither its queue nor its file holds it. */
  async #knowPrepared(entry: ChatEntry, left: LeftWaiting): Promise<void> {
    const waits = messagesOf(entry.queue).map(({ text }) => text);
    const prepared = messagesOf({ ...left, followUp: [] })
      .filter(({ text }) => !waits.includes(text))
      .map((message): Given => ({ id: "", message, took: true, owed: true }));
    if (prepared.length === 0) return;
    // At once: its turn may begin while the chat's file is read.
    entry.preparing = [...prepared, ...entry.preparing];
    const { steering } = await this.#unsaid(entry.bootstrap, left);
    this.#isGiven(
      entry,
      (each) => !prepared.includes(each) || steering.includes(each.message.text),
    );
  }

  /**
   * Notes a chat whose host, on a protocol this server does not speak, was asked to hand it back (D2): it finishes the
   * turn it runs, then ends. Until then the chat is held, and an open says why in those words.
   */
  handingBack(threadId: ThreadId): void {
    this.#handingBack.add(threadId);
  }

  /**
   * A request by a method's name: its params are checked against the method before the host sees them. A host tool or
   * URI scheme registration is merged with every other owner's; only a viewer of the chat may make one.
   *
   * A request with a `sendId` (`host.send-once`) is taken once: a repeat of it (the client's link died before the answer
   * came back, so it sent it again) gets the first one's answer, and omp gets the message once. A first one that failed
   * is forgotten, so its repeat goes through.
   */
  request(args: ChatRequestArgs, call: PortHandlerContext): Promise<unknown> {
    const sendId = args.sendId;
    if (sendId === undefined) return this.#inOrder(args, call);
    // By its id alone: a new chat's own id changes as its first reply starts, and a page loaded again sends the message
    // on under the new one.
    return this.#sends.once(
      sendId,
      // It does not end with its link: a repeat waits for the same answer, and got "cancelled" when the link dropped
      // while the chat's omp was starting.
      () => this.#inOrder(args, { ...call, signal: new AbortController().signal }),
      () =>
        this.#context.logger?.info("chat_session.send_repeated", {
          threadId: args.threadId,
          method: args.method,
          connection: call.connectionId,
        }),
      KEPT_SENDS.has(args.method),
    );
  }

  /**
   * Messages and Stops reach a chat's omp in the order they were asked: what one waits for on its way (the chat's start,
   * a notice left before it) must not let the next pass it. The second of two messages began the turn, and a message
   * stopped before it got there began one after the Stop.
   */
  async #inOrder(args: ChatRequestArgs, call: PortHandlerContext): Promise<unknown> {
    const { threadId, method } = args;
    if (!MESSAGE_METHODS.has(method as ChatHostMethod) && !STOP_METHODS.has(method))
      return this.#requestNow(args, call, () => undefined);
    const before = this.#onTheWay.get(threadId);
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#onTheWay.set(threadId, promise);
    try {
      await before;
      return await this.#requestNow(args, call, resolve);
    } finally {
      resolve();
      if (this.#onTheWay.get(threadId) === promise) this.#onTheWay.delete(threadId);
    }
  }

  /** `given`: called once omp has it, before its answer. */
  async #requestNow(
    args: ChatRequestArgs,
    call: PortHandlerContext,
    given: () => void,
  ): Promise<unknown> {
    // Stop also stops the app's own continue after a usage limit (#2781). Who asked is logged, as for a pause: a chat
    // that stopped for no visible reason is traced to its page (its connection's `connection.open` line names it).
    if (STOP_METHODS.has(args.method)) {
      this.#usageResume?.cancel(args.threadId);
      this.#signInResume?.cancel(args.threadId);
      this.#context.logger?.info("chat_session.stop_asked", {
        threadId: args.threadId,
        method: args.method,
        connection: call.connectionId,
      });
    }
    // A chat that is not held here has nothing to pause; any other takes it as `#setPause` says.
    if (args.method === "pause" || args.method === "resume") {
      const held = this.#entryOrUndefined(args.threadId);
      if (held === undefined) return { pausedAt: null };
      // Who asked: a hold that stops a chat for no visible reason can be traced to its page (`pause_changed` says when).
      this.#log(held)?.info("chat_session.pause_asked", {
        threadId: args.threadId,
        method: args.method,
        connection: call.connectionId,
      });
      return { pausedAt: await this.#setPause(held, args.method) };
    }
    const whenAskable = () =>
      QUEUE_METHODS.has(args.method)
        ? this.#whenThere(args.threadId)
        : this.#whenOpened(args.threadId);
    await whenAskable();
    // A chat no host here serves may still be open in another omp: the request is refused with the sentence that says so.
    if (this.#entryOrUndefined(args.threadId) === undefined) {
      await this.#refuseWhenHeldElsewhere(args.threadId, call.signal);
      // A page whose link comes back asks a moment before it opens the chat: that open may have begun since.
      await whenAskable();
    }
    const entry = this.#entry(args.threadId);
    // An omp started anew for a Stop, or while one waits, is not told to go on with the reply it was cut off in.
    if (STOP_METHODS.has(args.method)) entry.cutOff = undefined;
    await this.#ensureRunning(entry, pauseFirst(args.method));
    // A call the browser gave up while its chat started again reaches no host: the browser was told it was cancelled,
    // as omp's RPC port refused a cancelled command before writing it.
    if (call.signal.aborted) throw cancelled("The command was canceled.");
    const method = args.method as ChatHostMethod;
    const params = parseChatHostParams(method, args.params);
    if (!params.ok) {
      throw new AppFailure({
        code: "invalid_args",
        message: params.error.message,
        retryable: false,
      });
    }
    // Its notice would read as the app's, and which chats are persistent agents says when one is summarised.
    const why = APPS_OWN[method];
    if (why !== undefined)
      throw new AppFailure({ code: "permission", message: why, retryable: false });
    if (method === "prompt") {
      const { text } = params.value as PromptParams;
      const at = args.sendId === undefined ? null : sentAt(args.sendId);
      if (await this.#wasSaid(entry, at, text)) {
        this.#context.logger?.info("chat_session.was_said", {
          threadId: args.threadId,
          connection: call.connectionId,
        });
        return { resultFollows: entry.working === true } satisfies PromptAnswer;
      }
      noteFirstPrompt(entry, text);
    }
    const isAgents = this.#context.isAgentsChat?.(args.threadId) === true;
    // Where a file attached to the chat goes is not asked of a host behind a wall, which may name any folder, nor of
    // another harness's: it goes by the chat's file.
    if (method === "local_folder" && (isAgents || entry.bootstrap.harness !== undefined))
      return { folder: await localFolderOf(entry.bootstrap.sessionFile) };
    const answers = this.#answers(entry, method);
    if (method === "set_host_tools" || method === "set_host_uri_schemes") {
      // The tools of the side panel that shows the chat (files, commands, the page) work outside an agent's wall.
      if (isAgents || !answers)
        return method === "set_host_tools" ? { toolNames: [] } : { schemes: [] };
      const owner = args.registrationOwner;
      if (owner === undefined) {
        throw new AppFailure({
          code: "invalid_args",
          message: "A host registration owner is required.",
          retryable: false,
        });
      }
      this.#requireViewer(entry, call.connectionId);
      return method === "set_host_tools"
        ? this.#registerTools(
            entry,
            call.connectionId,
            owner,
            (params.value as ChatHostMethodMap["set_host_tools"]["params"]).tools,
          )
        : this.#registerUriSchemes(
            entry,
            call.connectionId,
            owner,
            (params.value as ChatHostMethodMap["set_host_uri_schemes"]["params"]).schemes,
          );
    }
    if (!answers) return withoutMethod(method, params.value);
    // omp reports a `!` or `$` run only to its caller: every viewer hears it start and end.
    if (method === "bash" || method === "python") {
      return this.#shellRun(
        entry,
        method,
        params.value as ChatHostMethodMap[typeof method]["params"],
      );
    }
    // Busy from the prompt, not from omp's `agent_start`: omp prepares a turn (its memory recall) before it starts, and
    // the list and the spinner waited out that time with nothing to show for the chat.
    const threadId = entry.bootstrap.threadId;
    const markedFromPrompt =
      method === "prompt" && this.#context.processRegistry.busyOf(threadId) === false;
    if (markedFromPrompt) {
      entry.promptPending = true;
      this.#context.processRegistry.setBusy(threadId, true);
    }
    if (method === "remove_queued_message") {
      const taken = this.#takeLeft(entry, params.value as TakeBackParams);
      if (taken !== null) return taken;
    }
    const stops = STOP_METHODS.has(method);
    // (The app's own stop, of a job say, gives nothing back: what waits then waits on.)
    const givesBack = method === "abort_and_restore_queue";
    // Those the server itself gave the chat's new omp: no page hears that a Stop ended one before its turn.
    let owed: Given[] = [];
    // And those it still has for that omp, which would begin a turn after the Stop.
    const held = givesBack ? entry.left.filter((message) => !isAppsWord(message)) : [];
    if (stops) {
      entry.left = entry.left.filter((message) => !held.includes(message));
      if (held.length > 0) this.#tellLeft(entry);
      entry.stopping = entry.working;
      entry.cutOff = undefined;
      this.#keepWaiting(entry);
    }
    /** No run follows the prompt after all: the mark goes, unless the run started meanwhile. */
    const unmark = (): void => {
      if (!markedFromPrompt || entry.promptPending !== true) return;
      entry.promptPending = false;
      this.#context.processRegistry.setBusy(entry.bootstrap.threadId, false);
    };
    let result: unknown;
    try {
      // What the chat is still to be told stands before the message its turn begins with. Not before a slash command: some
      // start no turn, and `/retry` goes by what the transcript ends with.
      if (markedFromPrompt && !(params.value as PromptParams).text.startsWith("/"))
        await within(this.#leaveNotices(entry), HOST_ANSWER_MS, this.#timer);
      // The chat may have been started again while they were left.
      if (entry.respawning !== undefined) await this.#ensureRunning(entry);
      // Only now: an omp that was being started has been given them anew, and may have begun one. That one is said.
      if (givesBack)
        owed = entry.preparing.filter(({ owed, message }) => owed && !isAppsWord(message));
      for (const given of owed) given.stopped = true;
      // The host takes a message once by this id: it lives through the server's update, `#sends` does not.
      const asked = (
        args.sendId !== undefined && ONCE_METHODS.has(method)
          ? { ...(params.value as object), sendId: args.sendId }
          : params.value
      ) as ChatHostMethodMap[typeof method]["params"];
      const answer =
        method === "prompt"
          ? this.#give(entry, asked as PromptParams)
          : entry.client.request(method, asked);
      given();
      result = await answer;
    } catch (error) {
      unmark();
      for (const given of owed) given.stopped = false;
      entry.left = [...held, ...entry.left];
      if (held.length > 0) this.#tellLeft(entry);
      throw requestFailure(method, error);
    }
    if (markedFromPrompt && (result as { readonly resultFollows?: unknown }).resultFollows !== true)
      unmark();
    this.#tookBack(entry, method, params.value, result);
    const unbegun = [
      ...owed.filter(({ took, begun }) => took && begun !== true).map(({ message }) => message),
      ...held,
    ];
    if (unbegun.length > 0) {
      const { steering, followUp } = result as RestoredQueue;
      const back = unbegun.map(({ text, images }) => ({ text, ...(images && { images }) }));
      result = { steering: [...back, ...steering], followUp } satisfies RestoredQueue;
    }
    if (MESSAGE_METHODS.has(method)) {
      const { text } = params.value as ChatHostMethodMap["prompt"]["params"];
      this.#context.said?.sent(entry.bootstrap.threadId, text, call.connectionId);
    }
    // The opt-in lasts for one process: a replaced one is told again (`#reapply`).
    if (method === "set_ask_dialog") {
      entry.askDialogOptedIn = (
        params.value as ChatHostMethodMap["set_ask_dialog"]["params"]
      ).enabled;
    }
    if (method === "set_form_dialog") {
      entry.formDialogOptedIn = (
        params.value as ChatHostMethodMap["set_form_dialog"]["params"]
      ).enabled;
    }
    if (SESSION_SWITCH_METHODS.has(method)) {
      // Another session: its first message is still to come.
      entry.firstPrompt = undefined;
      // A changed message goes on in the same chat; the others begin one of their own.
      await this.#refreshIdentity(entry, method === "branch");
    }
    // A chat held at a usage limit whose model moved to another provider continues when that one's window is clear.
    if (MODEL_SWITCH_METHODS.has(method)) void this.#usagePause?.onModelChanged(args.threadId);
    return result;
  }

  /**
   * Whether a message stands or waits in the chat that was sent before this server began. Its page did not hear that it
   * was taken, and sends it again. The server that took it may have kept no word of that: it ended in the same moment, or
   * is from before `TakenSends`. The omp that took it knows, but once the chat rests an update puts a new one in its place.
   * A notice of the app's own queue is told again in the same way.
   */
  async #wasSaid(entry: ChatEntry, at: number | null, text: string): Promise<boolean> {
    const { saidSince } = this.#context;
    if (at === null || at >= this.#begunAt || saidSince === undefined) return false;
    if (messagesOf(this.#queueOf(entry)).some((message) => message.text === text)) return true;
    const { sessionFile } = entry.bootstrap;
    return saidSince(sessionFile, at - CLOCKS_DIFFER_MS).then(
      (said) => said.includes(text),
      () => false,
    );
  }

  /** Gives omp a message, which is the chat's to say until it stands in its queue or its file (`ChatEntry.preparing`). */
  async #give(entry: ChatEntry, message: PromptParams, owed = false): Promise<PromptAnswer> {
    const { id, answer } = entry.client.send("prompt", message);
    const given: Given = { id, message, took: false, owed };
    // A slash command is no message: it is not run a second time. One that waited and has not begun yet is the chat's.
    if (owed || !message.text.startsWith("/")) entry.preparing = [...entry.preparing, given];
    try {
      const answered = await answer;
      this.#heard(entry);
      const { steering = [], followUp = [] } = entry.queue ?? {};
      // One sent again that waits in omp's queue already is answered as at first, and no news of the queue follows.
      const waits = steering.includes(message.text) || followUp.includes(message.text);
      // And so is one that was taken back since, on another device: kept, it was said by the omp after this one. (The same
      // words sent anew into this turn stand in the queue.)
      const sent = message.sendId === undefined ? null : sentAt(message.sendId);
      const back = entry.handedBack.get(message.text) ?? 0;
      const isBack = sent !== null && sent <= back + CLOCKS_DIFFER_MS;
      given.took = answered.resultFollows && !waits && !isBack;
      if (given.took && entry.working === true) void this.#letGoOfSaid(entry, given);
      return answered;
    } catch (error) {
      // In one breath with its leaving the list: the chat may be stopped right now, and what waits in it kept.
      if (owed && entry.preparing.includes(given)) entry.left = [message, ...entry.left];
      throw error;
    } finally {
      if (!given.took) this.#isGiven(entry, (each) => each !== given);
      else if (entry.preparing.includes(given)) {
        // The chat may have been stopped in the same moment (`#forget`).
        if (this.#entries.get(entry.bootstrap.threadId) === entry) this.#keepWaiting(entry);
        else this.#leaveWaiting(entry);
      }
    }
  }

  /**
   * A message sent again, by a page or by this server, may be one that the omp that lived through this server's start took
   * from the server before and has said by now, in the turn it still writes. It answers that one as at first, and nothing
   * more is heard of it: kept on, it was said a second time by the next omp once this one had ended in that turn.
   */
  async #letGoOfSaid(entry: ChatEntry, given: Given): Promise<void> {
    const { sendId, text } = given.message;
    const { saidSince } = this.#context;
    if (sendId === undefined || saidSince === undefined) return;
    // The app's own words do not say when they were first told.
    const since = (sentAt(sendId) ?? CLOCKS_DIFFER_MS) - CLOCKS_DIFFER_MS;
    const said = await saidSince(entry.bootstrap.sessionFile, since).catch((): string[] => []);
    if (!said.includes(text) || !entry.preparing.includes(given)) return;
    this.#isGiven(entry, (each) => each !== given);
    this.#keepWaiting(entry);
  }

  /** What omp said so far was heard, unless it is being stopped (`#receive`). */
  #heard(entry: ChatEntry): void {
    if (!this.#context.processRegistry.isStopping(entry.bootstrap.threadId))
      entry.heardAt = entry.client.cameAt;
  }

  /** omp let go of what it had taken and not begun, or handed messages back: the next omp does not get them. */
  #tookBack(entry: ChatEntry, method: ChatHostMethod, params: unknown, result: unknown): void {
    let back: string[] = [];
    if (method === "remove_queued_message") {
      const { message } = params as ChatHostMethodMap["remove_queued_message"]["params"];
      if ((result as RemoveQueuedMessageResult).removed) back = [message];
      this.#isGiven(entry, (each) => !back.includes(each.message.text));
    } else if (STOP_METHODS.has(method)) {
      const { steering = [], followUp = [] } = result as Partial<RestoredQueue>;
      back = [...steering, ...followUp].map(({ text }) => text);
      this.#isGiven(entry, ({ took }) => !took);
    }
    for (const text of back) entry.handedBack.set(text, Date.now());
    // Its queue is told as it changes, but nothing more is heard of an omp that is being stopped (`#receive`).
    if (back.length === 0 || !this.#context.processRegistry.isStopping(entry.bootstrap.threadId))
      return;
    const still = messagesOf(entry.queue).filter(({ text }) => !back.includes(text));
    entry.queue = undefined;
    entry.left = [...still, ...entry.left];
    // Should this server end before that omp has, the next one would say what is in the box again.
    this.#keepWaiting(entry);
  }

  /**
   * A message that waited, and that omp took from the server itself, was ended before its turn and nobody pressed Stop: a
   * summary was asked for in that moment, say. No page has it to give it back, so omp gets it again once it rests
   * (`session_settled`); until then it waits.
   */
  #gotNoTurn(entry: ChatEntry, { message, owed, begun, stopped }: Given): void {
    if (!owed || begun === true || stopped === true || isAppsWord(message)) return;
    entry.noTurn = (entry.noTurn ?? 0) + 1;
    entry.left = [message, ...entry.left];
    entry.queueOfBefore = true;
    this.#tellLeft(entry);
  }

  /** Takes back a message that waits here for omp to rest: omp has none of it, and would say that it is gone. */
  #takeLeft(
    entry: ChatEntry,
    { message, queue }: TakeBackParams,
  ): RemoveQueuedMessageResult | null {
    const taken = entry.left.find(
      ({ text, streamingBehavior }) =>
        text === message && (streamingBehavior === "followUp") === (queue === "followUp"),
    );
    if (taken === undefined) return null;
    entry.left = entry.left.filter((each) => each !== taken);
    this.#tellLeft(entry);
    this.#keepWaiting(entry);
    const { text, images } = taken;
    return { removed: true, text, ...(images === undefined ? {} : { images }) };
  }

  /** Leaves those of the messages given to omp that still stand nowhere else. */
  #isGiven(entry: ChatEntry, still: (given: Given) => boolean): void {
    entry.preparing = entry.preparing.filter(still);
  }

  /**
   * Whether the chat's program has a method. Another harness's said in its hello which it answers, and is not sent the
   * rest. omp's is asked: what it refuses is an older omp's, and the apps say so.
   */
  #answers(entry: ChatEntry, method: ChatHostMethod): boolean {
    return entry.bootstrap.harness === undefined || entry.methods.includes(method);
  }

  /** One connection's subagent level: the chat's host gets the highest of its viewers'. */
  async setSubagentSubscription(
    args: SetSubagentSubscriptionArgs,
    call: PortHandlerContext,
  ): Promise<SetSubagentSubscriptionResult> {
    await this.#whenOpened(args.threadId);
    const entry = this.#entry(args.threadId);
    await this.#ensureRunning(entry);
    entry.preferences.set(call.connectionId, {
      ...this.#preference(entry, call.connectionId),
      level: args.level,
    });
    await this.#arbitrate(entry);
    return { level: entry.appliedLevel ?? "off" };
  }

  /** One connection's message updates: the chat's host gets `full` when any viewer asks for it, else `delta`. */
  async setEventOptions(
    args: SetEventOptionsArgs,
    call: PortHandlerContext,
  ): Promise<SetEventOptionsResult> {
    await this.#whenOpened(args.threadId);
    const entry = this.#entry(args.threadId);
    await this.#ensureRunning(entry);
    entry.preferences.set(call.connectionId, {
      ...this.#preference(entry, call.connectionId),
      messageUpdates: args.messageUpdates,
    });
    await this.#arbitrate(entry);
    return entry.appliedMessageUpdates === undefined
      ? {}
      : { messageUpdates: entry.appliedMessageUpdates };
  }

  /**
   * Renames a chat. An open chat is renamed by its own host. A chat nobody has open, or whose host is stopping, is
   * renamed by a short-lived host: opened, checked for another omp's lease, asked to set the name, and stopped again at
   * once, whatever the outcome.
   */
  async rename(args: SessionRenameArgs): Promise<null> {
    await this.#serializeRename(args.threadId, async () => {
      const entry = this.#entryOrUndefined(args.threadId);
      // A chat whose host is stopping is renamed as a closed one: the rename waits for that host to exit and writes
      // nothing into it. The wait is keyed by the entry's own id, since no stop is keyed by a switched chat's old id. One
      // that is still being opened too: the name then waits for its start, which goes on for it should the page leave.
      if (
        entry === undefined ||
        entry.starting !== undefined ||
        this.#context.processRegistry.isStopping(entry.bootstrap.threadId)
      ) {
        // By a view of its own, not the page's: the page may open the chat, or let go of it, meanwhile. Nor does it end
        // with the page, which shows the new name since the press: reloaded while the chat started, it had the old one.
        await this.#renameClosed(
          { ...args, threadId: entry?.bootstrap.threadId ?? args.threadId },
          ownCall(),
        );
        return;
      }
      await this.#ensureRunning(entry);
      await this.#send(entry, "set_session_name", { name: args.name });
    });
    return null;
  }

  async #renameClosed(args: SessionRenameArgs, call: PortHandlerContext): Promise<void> {
    const resolved = await this.#context.resolveThread(args.threadId, call.signal);
    if (resolved === undefined) throw notFound(`Could not find the chat ${args.threadId}`);
    // A host this server is still stopping holds the chat's file until it exits.
    await this.#context.processRegistry.whenGone(args.threadId, "renamed");
    // The open refuses a chat another omp holds (omp's lease) before it starts a host here; a rename says what it did not
    // do, rather than the open's sentence.
    const opened = await this.open({ threadId: args.threadId }, call).catch((error: unknown) => {
      if (error instanceof AppFailure && error.appError.conflictReason === "held_elsewhere") {
        throw renameRefusedForAnotherOmp();
      }
      throw error;
    });
    try {
      // Checked once this host is up and before it writes. omp takes a chat's lease only when it writes, so another omp
      // that has written the chat shows up here, and a refusal leaves the chat as it was.
      const ownPid = this.#context.processRegistry.get(args.threadId)?.pid;
      const held = await this.#heldElsewhere(args.threadId, opened.sessionFile, ownPid);
      if (held === "yes") throw renameRefusedForAnotherOmp();
      if (held === "unknown") {
        throw unavailable(
          "Could not check if this chat is in use outside the app, for example in a terminal, so it was not renamed.",
        );
      }
      const entry = this.#entry(args.threadId);
      await this.#send(entry, "set_session_name", { name: args.name });
      // Another omp can start writing between the check and this write; omp then moves the chat to a copy.
      const identity = await this.#identity(entry);
      if (identity.threadId !== args.threadId || identity.sessionFile !== opened.sessionFile) {
        throw new AppFailure({
          code: "conflict",
          message:
            "Another program started to use this chat during the rename. The new title was saved in a copy, which is listed as its own chat. The original keeps its old title.",
          retryable: false,
        });
      }
    } finally {
      await this.close({ threadId: args.threadId }, call);
      // A stop that fails is logged where it happens. The rename does not fail for its host's stop, and the next open or
      // delete waits for the host to be gone.
      await this.#context.processRegistry
        .stopIfUnwatched(args.threadId, "renamed")
        .catch(() => undefined);
    }
  }

  /**
   * Until the names being given to the chat are in; undefined when none is. Each may hold a view of its own meanwhile
   * (`rename`), which is no other page's.
   */
  naming(threadId: ThreadId): Promise<void> | undefined {
    return this.#renames.get(threadId);
  }

  #serializeRename(threadId: ThreadId, operation: () => Promise<void>): Promise<void> {
    const previous = this.#renames.get(threadId) ?? Promise.resolve();
    const current = previous.then(operation);
    const settled = current.then(
      () => undefined,
      () => undefined,
    );
    this.#renames.set(threadId, settled);
    void settled.then(() => {
      if (this.#renames.get(threadId) === settled) this.#renames.delete(threadId);
    });
    return current;
  }

  /**
   * The browser's answer to a host request, checked against the request's method before the host gets it. A call of a
   * page's tool or URI scheme is answered only by the connection that gave it.
   */
  answer(args: AnswerHostRequestArgs, call: PortHandlerContext): null {
    const entry = this.#entry(args.threadId);
    const open = entry.openRequests.get(args.id);
    if (open === undefined) {
      throw notFound(
        "The chat no longer waits for this answer, because it was answered, canceled or restarted.",
      );
    }
    const answerer = answererOf(entry, open.request);
    if (answerer !== null && answerer !== call.connectionId) {
      throw new AppFailure({
        code: "permission",
        message: "Only the page that provides this tool can answer its requests.",
        retryable: false,
      });
    }
    const answer = HOST_METHOD_ANSWERS[open.request.method].safeParse(args.answer);
    if (!answer.success) {
      throw new AppFailure({
        code: "invalid_args",
        message: `The answer does not fit ${open.request.method}: ${z.prettifyError(answer.error)}`,
        retryable: false,
      });
    }
    entry.openRequests.delete(args.id);
    this.#waitingChanged();
    open.resolve(answer.data);
    // The other pages that show the chat close it too (#2809). An event a page does not know is passed over, so a page
    // still running an older build keeps working.
    this.#receive(entry, { kind: "event", event: { type: "ui_answered", requestId: args.id } });
    return null;
  }

  /** The host requests still waiting, oldest first: a page that opens the chat again shows them. */
  openRequests(args: { threadId: ThreadId }): OpenHostRequests {
    const open: OpenHostRequests = [];
    for (const { request, seq } of this.#entry(args.threadId).openRequests.values()) {
      if (seq !== undefined) open.push({ seq, request });
    }
    return open.sort((left, right) => left.seq - right.seq);
  }

  /** The UI state the chat holds (statuses, widgets, the title), oldest first. */
  uiState(args: { threadId: ThreadId }): UiState {
    return [...this.#entry(args.threadId).uiState.values()].sort(
      (left, right) => left.seq - right.seq,
    );
  }

  subscribe(args: SubscribeArgs): { stream: StreamKey } {
    return { stream: this.#entry(args.threadId).stream };
  }

  /** Starts the chat's process again, resumed from its file; a running process is stopped first, ending its turn. */
  async restart(args: { threadId: ThreadId }): Promise<null> {
    await this.#whenThere(args.threadId);
    await this.#startRespawn(this.#entry(args.threadId));
    return null;
  }

  /**
   * Pauses or resumes every chat this server holds, or only the chats listed (an omp update resumes the ones it paused,
   * never one paused before it) or those of the harness named. A chat whose omp is down or restarting keeps the wish, and
   * its next process follows it; a host that does not answer within `HOST_ANSWER_MS` is not counted (its answer may still
   * come). A chat whose omp started before pause existed stays as it is.
   */
  async pauseAll(args: PauseAllArgs): Promise<PauseAllResult> {
    const method = args.paused ? "pause" : "resume";
    // An id a page knows from before a session switch names the chat it moved to.
    const only =
      args.threadIds === undefined
        ? undefined
        : new Set(
            args.threadIds.map(
              (threadId) => this.#entryOrUndefined(threadId)?.bootstrap.threadId ?? threadId,
            ),
          );
    const { harness: whose } = args;
    this.#context.logger?.info("chat_session.pause_all_asked", {
      method,
      ...(only === undefined ? {} : { listed: only.size }),
      ...(whose === undefined ? {} : { whose }),
    });
    const omp = this.#context.harnesses.omp.id;
    const timer = this.#timer;
    const taken = await Promise.all(
      [...new Set(this.#entries.values())]
        .filter(
          ({ bootstrap: { threadId, harness = omp } }) =>
            (only === undefined || only.has(threadId)) &&
            (whose === undefined || harness === whose),
        )
        .map(async (entry) => {
          const asked = this.#setPause(entry, method).then(
            () => true,
            () => false,
          );
          return (await within(asked, HOST_ANSWER_MS, timer)) === true;
        }),
    );
    return { chats: taken.filter(Boolean).length };
  }

  /** The omp update's hold on queued tasks and the app's continues, once the kept one is read after a start. */
  async updateHold(): Promise<UpdateHoldState> {
    await this.#updateHoldRestored;
    return this.#updateHold?.state() ?? { held: false, reason: null, since: null, until: null };
  }

  /** Sets, renews or releases the omp update's hold; it is on disk when this answers. */
  async setUpdateHold(args: SetUpdateHoldArgs): Promise<UpdateHoldState> {
    const hold = this.#updateHold;
    if (hold === undefined) {
      throw new AppFailure({
        code: "unavailable",
        message: "This server keeps no update hold.",
        retryable: false,
      });
    }
    await this.#updateHoldRestored;
    return args.action === "hold" ? hold.hold(args.reason, args.minutes) : hold.release();
  }

  /**
   * Each running chat's host, for an omp update's checks: the omp it was built from, whether it has settled (null when
   * it did not answer within `HOST_ANSWER_MS`), whether it is paused, and whether it moves to this server's omp once it
   * settles. A chat still opening does not know its own id yet: it is listed once it does.
   */
  async chatHosts(): Promise<ChatHostsResult> {
    const { processRegistry: registry, helpers } = this.#context;
    const timer = this.#timer;
    // A chat still opening does not know its own id yet; one being taken over does, and is listed while that goes on.
    const running = [...new Set(this.#entries.values())].filter(
      (entry) =>
        entry.bootstrap.harness === undefined &&
        (entry.rekeyed || entry.takeover !== undefined) &&
        this.#isRunning(entry),
    );
    const states = await Promise.all(
      running.map((entry) =>
        within(
          entry.client.request("get_state", {}).then(
            (state) => ({
              settled: helpers?.works(entry.bootstrap.threadId) ? false : (state.isSettled ?? null),
              working: state.isStreaming === true || state.isCompacting === true,
            }),
            () => undefined,
          ),
          HOST_ANSWER_MS,
          timer,
        ),
      ),
    );
    return {
      chats: running.map((entry, index) => {
        const { threadId } = entry.bootstrap;
        const state = states[index];
        return {
          threadId,
          ompVersion: entry.ompVersion ?? null,
          settled: state?.settled ?? null,
          working: state?.working ?? null,
          paused: (registry.pausedOf(threadId) ?? null) !== null,
          movesWhenSettled:
            entry.restartWhenSettled === true ||
            (!entry.rekeyed && entry.takeover?.restartWhenSettled === true),
        };
      }),
    };
  }

  /**
   * Asks a running chat's host a read (`get_jobs`, `get_subagents`, `get_session_stats`) for the status hub, over the
   * loopback; undefined for a chat with no running host here, which is never started for it, and for one that has none.
   */
  async hostRead<M extends ChatHostMethod>(
    threadId: ThreadId,
    method: M,
    params: ChatHostMethodMap[M]["params"],
  ): Promise<ChatHostMethodMap[M]["result"] | undefined> {
    const entry = this.#entryOrUndefined(threadId);
    if (entry === undefined || !this.#isRunning(entry) || !this.#answers(entry, method))
      return undefined;
    return entry.client.request(method, params);
  }

  /** The model each running chat answers with now (#15), from its omp's state; a chat that does not say is left out. */
  async runningModels(): Promise<RunningModelsResult> {
    const known = new Map([...this.#aliases].map(([page, own]) => [own, page]));
    const running = [...this.#entries].filter(([, entry]) => this.#isRunning(entry));
    const states = await Promise.all(
      running.map(([, entry]) =>
        within(entry.client.request("get_state", {}), HOST_ANSWER_MS, this.#timer).catch(
          () => null,
        ),
      ),
    );
    return {
      chats: running.flatMap(([threadId], index) => {
        const model = states[index]?.model;
        if (model === undefined || model === null) return [];
        return [
          {
            threadId: known.get(threadId) ?? threadId,
            provider: model.provider,
            model: model.id,
            name: model.name ?? model.id,
          },
        ];
      }),
    };
  }

  /**
   * Pauses or continues, by hand, every running chat whose model is the provider's (#14), as Pause all does for all. It is
   * pressed beside how full a window is, omp's or another harness's: every chat that spends that one counts.
   */
  async pauseProvider(args: PauseProviderArgs): Promise<PauseAllResult> {
    const method = args.paused ? "pause" : "resume";
    this.#context.logger?.info("chat_session.pause_provider_asked", {
      method,
      provider: args.providerId,
    });
    const meter = this.#meterOf(args.harness, args.providerId);
    const running = [...this.#entries]
      .filter(
        ([, { bootstrap }]) =>
          this.#isMetered(bootstrap.harness) &&
          this.#meterOf(bootstrap.harness, args.providerId) === meter,
      )
      .filter(([, entry]) => this.#isRunning(entry));
    const providers = await Promise.all(
      running.map(([threadId]) => this.#providerOf(threadId).catch(() => null)),
    );
    const answers = await Promise.allSettled(
      running
        .filter((_, index) => providers[index] === args.providerId)
        .map(([, entry]) => this.#send(entry, method, {})),
    );
    return { chats: answers.filter((answer) => answer.status === "fulfilled").length };
  }

  /** The chat's process is up, and no restart of it is under way. */
  #isRunning(entry: ChatEntry): boolean {
    return entry.respawning === undefined && this.#isUp(entry);
  }

  /** Whether the chat's process is there, a new one that is still being set up included: what sets it up goes by this. */
  #isUp({ process: { status } }: ChatEntry): boolean {
    return status !== "exited" && status !== "error" && status !== "stopped";
  }

  /** The runtime's timer: the one a test gives, the global one otherwise. */
  get #timer(): ProcessTimer {
    return this.#context.usageResumeClock?.timer ?? SPARE_TIMER;
  }

  /** Keeps a pause or resume asked while the chat's omp is down or restarting; its next process follows it. */
  #wishPause(entry: ChatEntry, method: "pause" | "resume"): number | null {
    entry.pausedAt = method === "pause" ? Date.now() : null;
    this.#log(entry)?.info("chat_session.pause_wished", {
      threadId: entry.bootstrap.threadId,
      paused: entry.pausedAt !== null,
    });
    this.#tellPaused(entry.bootstrap.threadId);
    // No omp says so to the pages: let go on in this moment, the chat stood there as paused while it worked.
    this.#publish(entry, {
      kind: "event",
      event: { type: "pause_changed", pausedAt: entry.pausedAt },
    });
    return entry.pausedAt;
  }

  /** Tells the app's own continues whether the reader paused the chat: they know it when its omp is gone. */
  #tellPaused(threadId: ThreadId): void {
    const paused = this.#pausedOrWished(threadId) && this.#usagePause?.isHeld(threadId) !== true;
    this.#usageResume?.onPause(threadId, paused);
    this.#signInResume?.onPause(threadId, paused);
  }

  /** Whether a chat is paused, or is to be paused once its omp is back. */
  #pausedOrWished(threadId: ThreadId): boolean {
    if ((this.#context.processRegistry.pausedOf(threadId) ?? null) !== null) return true;
    const entry = this.#entryOrUndefined(threadId);
    return entry?.bootstrap.threadId === threadId && (entry.pausedAt ?? null) !== null;
  }

  /**
   * Pauses or resumes the chat. Its host takes it once a restart under way is done, and the chat's pause is what the host
   * answers; a chat whose omp is down keeps it as the wish its next process follows.
   */
  async #setPause(entry: ChatEntry, method: "pause" | "resume"): Promise<number | null> {
    // A restart may follow another: the host acted on is the one that is up once none is under way.
    while (entry.respawning !== undefined) await entry.respawning.catch(() => undefined);
    if (!this.#isRunning(entry)) return this.#wishPause(entry, method);
    const answer = await this.#send(entry, method, {});
    entry.pausedAt = answer.pausedAt;
    return answer.pausedAt;
  }

  /**
   * Pauses a running host that missed the chat's pause: a new process after a restart or a crash, or one whose pause
   * did not go through. Nothing when its host is paused already or the chat is not to be paused.
   */
  async #keepPause(entry: ChatEntry): Promise<void> {
    if ((entry.pausedAt ?? null) === null || !entry.methods.includes("pause")) return;
    if ((this.#context.processRegistry.pausedOf(entry.bootstrap.threadId) ?? null) !== null) return;
    await this.#send(entry, "pause", {});
    this.#log(entry)?.info("chat_session.pause_kept", { threadId: entry.bootstrap.threadId });
  }

  async close(args: { threadId: ThreadId }, call: PortHandlerContext): Promise<null> {
    const entry = this.#entryOrUndefined(args.threadId);
    if (entry === undefined) return null;
    const viewed = (entry.viewers.get(call.connectionId) ?? 0) > 0;
    this.#releaseView(entry, call.connectionId);
    if (!viewed) return null;
    entry.preferences.delete(call.connectionId);
    // The connection's last view of the chat takes its tools and URI schemes with it.
    if (!entry.viewers.has(call.connectionId)) {
      await this.#releaseRegistrations(entry, call.connectionId);
    }
    // Only a chat others still watch is told the viewers' preferences again: the last view leaving tells the host nothing.
    if (entry.viewers.size > 0) await this.#arbitrateQuietly(entry);
    // Nobody can open it again. One that does not stop now is stopped by the registry, as any unused chat.
    else if (entry.apart === true)
      void this.#context.processRegistry
        .stopIfUnwatched(entry.bootstrap.threadId, "opened")
        .catch(() => undefined);
    return null;
  }

  /**
   * A browser connection closed (a tab closed or reloaded, the network lost): every view it held is released, as if it
   * had closed each one, with its tools, URI schemes and preferences. A process nobody watches is stopped by the
   * registry after its idle time, unless it is working.
   */
  async releaseConnection(connectionId: string): Promise<void> {
    // A refused delete's chat opening again for this connection gives it no view back.
    const pending = this.#pendingReopens.get(connectionId);
    if (pending !== undefined) pending.closed = true;
    const left = [...new Set(this.#entries.values())].filter((entry) =>
      entry.viewers.has(connectionId),
    );
    // Every view first: a chat whose host does not answer must not keep the others watched.
    for (const entry of left) {
      const count = entry.viewers.get(connectionId) ?? 0;
      entry.viewers.delete(connectionId);
      entry.preferences.delete(connectionId);
      for (let view = 0; view < count; view += 1) {
        this.#context.processRegistry.release(entry.bootstrap.threadId);
      }
    }
    await Promise.all(
      left.map(async (entry) => {
        await this.#releaseRegistrations(entry, connectionId);
        if (entry.viewers.size > 0) await this.#arbitrateQuietly(entry);
      }),
    );
  }

  /** Whether the chat is the app's own (`OpenThreadArgs.apart`), which no list shows. */
  isApart(threadId: ThreadId): boolean {
    return this.#entryOrUndefined(threadId)?.apart === true;
  }

  /** Whether somebody signs in to a provider in the chat now. */
  signsIn(threadId: ThreadId): boolean {
    return (this.#entryOrUndefined(threadId)?.signingIn ?? 0) > 0;
  }

  /** How many views one connection holds on a chat. */
  viewsOf(threadId: ThreadId, connectionId: string): number {
    return this.#entryOrUndefined(threadId)?.viewers.get(connectionId) ?? 0;
  }

  /**
   * How many views every connection holds on a chat together: the count the chat's process is watched by. `leaveOut`:
   * connections whose views do not count (an app nobody looks at).
   */
  watcherCount(threadId: ThreadId, leaveOut?: (connectionId: string) => boolean): number {
    let total = 0;
    for (const [connectionId, count] of this.#entryOrUndefined(threadId)?.viewers ?? [])
      if (leaveOut?.(connectionId) !== true) total += count;
    return total;
  }

  /** Lets go of every view one connection holds on a chat, as deleting the chat does; other connections keep theirs. */
  async releaseViews(threadId: ThreadId, connectionId: string): Promise<void> {
    const entry = this.#entryOrUndefined(threadId);
    const count = entry?.viewers.get(connectionId) ?? 0;
    if (entry === undefined || count === 0) return;
    entry.viewers.delete(connectionId);
    entry.preferences.delete(connectionId);
    for (let view = 0; view < count; view += 1) {
      this.#context.processRegistry.release(entry.bootstrap.threadId);
    }
    await this.#releaseRegistrations(entry, connectionId);
    if (entry.viewers.size > 0) await this.#arbitrateQuietly(entry);
  }

  /**
   * Gives a connection back the views a delete's stop took from it, joined to the chat's running process. A chat no
   * running process serves gets nothing: no process starts for it.
   */
  restoreViews(threadId: ThreadId, connectionId: string, count: number): void {
    const entry = this.#entryOrUndefined(threadId);
    const registry = this.#context.processRegistry;
    if (entry === undefined || !registry.has(entry.bootstrap.threadId)) return;
    if (registry.isStopping(entry.bootstrap.threadId)) return;
    const missing = count - (entry.viewers.get(connectionId) ?? 0);
    for (let view = 0; view < missing; view += 1) {
      registry.acquire(chatStart(entry.bootstrap));
      this.#addViewer(entry, connectionId);
    }
  }

  async dispose(): Promise<void> {
    // The new chats kept ready hold no chat: they stop, and no server after this one finds them (D2).
    this.#closed = true;
    this.#usageResume?.close();
    this.#signInResume?.close();
    this.#stopUsageWatch();
    this.#usagePause?.close();
    this.#updateHold?.close();
    this.#memory.close();
    const spares = [...this.#spares.values()];
    this.#spares.clear();
    await Promise.all(spares.map((spare) => this.#discardSpare(spare)));
    for (const entry of new Set(this.#entries.values())) {
      entry.unsubscribe();
      entry.client.dispose();
    }
    this.#entries.clear();
    this.#aliases.clear();
    await this.#waiting?.written();
    await this.#sends.written();
    await this.#context.processRegistry.closeAll();
  }

  /** A chat's entry, before its process starts: nothing viewed, nothing registered, nothing open. */
  #newEntry(bootstrap: ThreadBootstrap, process: OmpProcess): ChatEntry {
    return {
      bootstrap,
      process,
      client: new ChatHostClient(process, { ids: REQUEST_IDS }),
      stream: chatSessionEventStream(bootstrap.threadId),
      unsubscribe: () => undefined,
      viewers: new Map(),
      startupEvents: [],
      preparing: [],
      left: [],
      rekeyed: false,
      methods: [],
      startedAt: Date.now(),
      signingIn: 0,
      openRequests: new Map(),
      mcpCalls: new Map(),
      uiState: new Map(),
      hostTools: new Map(),
      hostUriSchemes: new Map(),
      hostRegistrations: Promise.resolve(),
      askDialogOptedIn: false,
      formDialogOptedIn: false,
      preferences: new Map(),
      arbitration: Promise.resolve(),
      ownCalls: Promise.resolve(),
      payloadListeners: new Set(),
      panelCommands: 0,
      handedBack: new Map(),
      leaving: new Map(),
    };
  }

  /**
   * Starts the chat's process and waits for its host's hello. A host that was running before this server (D2,
   * `replayLive`) is then asked for what is live: a run under way, the messages being written, the tools that run and
   * the questions waiting, which reach this chat's handlers, set before it starts (`#listen`). `first`: what is through
   * before the program is there.
   */
  async #start(
    entry: ChatEntry,
    options: { readonly replayLive?: boolean; readonly first?: Promise<void> | undefined } = {},
  ): Promise<void> {
    this.#awaitingHello.add(entry);
    let hello: Awaited<ChatHostClient["hello"]>;
    try {
      await options.first;
      await entry.process.start();
      try {
        hello = await entry.client.hello;
      } catch {
        throw new AppFailure(failedStart());
      }
    } finally {
      this.#awaitingHello.delete(entry);
    }
    entry.methods = hello.methods;
    entry.ompVersion = hello.ompVersion;
    if (options.replayLive === true) await entry.client.request("replay_live", {});
    // The Workbench tools as this server's build has them (#145): a host that started on an older build takes up the
    // newer thread options at its next model call, without a restart. A host from before #145 lacks the method.
    if (hello.methods.includes("set_thread_tools"))
      await entry.client
        .request("set_thread_tools", { tools: WORK_THREAD_TOOL_SPECS.map(threadToolWire) })
        .catch((error: unknown) =>
          this.#log(entry)?.warn("chat_session.thread_tools_failed", {
            threadId: entry.bootstrap.threadId,
            message: error instanceof Error ? error.message : String(error),
          }),
        );
    this.#receive(entry, { kind: "process", status: "ready", startedAt: entry.startedAt });
    // A new host knows no holds yet.
    entry.providerHolds = undefined;
    void this.#sendProviderHolds(entry);
    entry.quietAbove = null;
    entry.quietSummary = false;
    void this.#sendQuietSummary(entry);
  }

  /** A chat became a persistent agent, or a normal chat again: its program summarises it in a quiet hour, or no more. */
  persistentChanged(threadId: ThreadId): void {
    const entry = this.#entryOrUndefined(threadId);
    if (entry !== undefined) void this.#sendQuietSummary(entry);
  }

  /** Tells the chat's program from how many tokens on it summarises itself in a quiet hour, when that changed. */
  async #sendQuietSummary(entry: ChatEntry): Promise<void> {
    if (!this.#isUp(entry) || !entry.methods.includes("summarise_when_quiet")) return;
    const { threadId } = entry.bootstrap;
    const when = this.#context.persistent?.quietSummary(threadId) ?? { above: null };
    if (entry.quietAbove === when.above) return;
    entry.quietAbove = when.above;
    await entry.client.request("summarise_when_quiet", when).catch((error: unknown) => {
      this.#context.logger?.warn("chat_session.quiet_summary_not_set", {
        threadId,
        message: error instanceof Error ? error.message : String(error),
      });
    });
  }

  /** Sends the chat's host the providers its usage pause holds now, when they changed since the last send (#108). */
  async #sendProviderHolds(entry: ChatEntry): Promise<void> {
    const usagePause = this.#usagePause;
    if (
      usagePause === undefined ||
      !this.#isUp(entry) ||
      !entry.methods.includes("set_provider_holds")
    )
      return;
    const threadId = entry.bootstrap.threadId;
    const holds = usagePause.holdsFor(threadId).map((hold) => ({
      providerId: hold.providerId,
      reason: providerHoldSentence(hold, usagePause.timeZone),
    }));
    const sent = JSON.stringify(holds);
    if (entry.providerHolds === sent) return;
    entry.providerHolds = sent;
    await entry.client.request("set_provider_holds", { holds }).catch((error: unknown) => {
      entry.providerHolds = undefined;
      this.#context.logger?.warn("chat_session.provider_holds_failed", {
        threadId,
        message: error instanceof Error ? error.message : String(error),
      });
    });
  }

  /**
   * Restarts the chat on this server's omp once it has settled (`restartWhenSettled`); checked again when it settles.
   * omp writes a chat's file only once it has a reply, so a chat with none (a spare an earlier server kept ready for a
   * new chat) has nothing a restart could resume: nobody holding it, its host is stopped instead, and this server makes
   * spares of its own on its own build. One a page holds keeps running until its first reply is saved, and is restarted
   * once that reply has settled.
   */
  async #restartIfSettled(entry: ChatEntry): Promise<void> {
    if (entry.restartWhenSettled !== true) return;
    const { threadId, sessionFile } = entry.bootstrap;
    const saved = await this.#hasSessionFile(sessionFile);
    // Asked last, with nothing to wait for after it: a message sent meanwhile would end with the omp it went to.
    if (!(await this.#isSettled(threadId).catch(() => false))) return;
    if (entry.restartWhenSettled !== true || this.#entries.get(threadId) !== entry) return;
    // One sent while the omp said it rests marks the chat busy at once: the restart waits for its turn's end.
    if (this.#context.processRegistry.busyOf(threadId) === true) return;
    entry.restartWhenSettled = false;
    if (!saved) {
      const registry = this.#context.processRegistry;
      if (registry.watched(threadId)) {
        entry.restartWhenSettled = true;
        return;
      }
      this.#log(entry)?.info("chat_session.unsaved_host_stopped", { threadId });
      this.#forget(entry);
      await registry.stopIfUnwatched(threadId, "opened").catch(() => undefined);
      return;
    }
    await this.#startRespawn(entry).catch((error: unknown) =>
      this.#log(entry)?.warn("chat_session.restart_failed", {
        threadId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  /** The host's events, its requests and the process's life, into the chat's stream. */
  #listen(entry: ChatEntry): () => void {
    const left = new AbortController();
    const fromHost = entry.client.onEvent((event) =>
      this.#receive(entry, { kind: "event", event }),
    );
    entry.client.onRequest((request) => this.#hostRequest(entry, request, left.signal));
    const fromProcess = entry.process.onEvent((event) => {
      // A process that ends before its host's hello is a failed start: the chat says so in the start's words, as omp's
      // RPC port did, not with the exit's code or signal.
      const error =
        event.error !== undefined && this.#awaitingHello.has(entry) ? failedStart() : event.error;
      // Also of one that is stopped, whose end reaches no viewer.
      if (event.status === "exited" || event.status === "error" || event.status === "stopped") {
        this.#context.helpers?.left(entry.bootstrap.threadId);
        left.abort();
      }
      this.#receive(entry, {
        kind: "process",
        status: event.status,
        startedAt: entry.startedAt,
        ...(error === undefined ? {} : { error }),
      });
    });
    return () => {
      fromHost();
      fromProcess();
      left.abort();
    };
  }

  /** The chat's omp ended, and nobody asked it to: it is started again for what it had to do. */
  #endedByItself(entry: ChatEntry, why: string | undefined): void {
    if (entry.working === true && entry.stopping !== true) {
      entry.cutOff = why ?? "it ended";
      entry.goalCut = entry.goalOn;
    }
    entry.working = false;
    // One that ended while it was being started again is that start's to try once more.
    if (entry.respawning !== undefined) return;
    const before = Date.now() - entry.startedAt < RAN_WELL_MS ? (entry.endedSoon ?? 0) : 0;
    entry.endedSoon = before + 1;
    this.#startAgainSoon(entry, Math.min(before, RESTART_AFTER_MS.length - 1));
  }

  #receive(entry: ChatEntry, received: ChatSessionEvent): void {
    // The events of a process that is stopping, its exit among them, reach no viewer and no replay.
    if (this.#context.processRegistry.isStopping(entry.bootstrap.threadId)) return;
    let payload = received;
    if (payload.kind === "process" && payload.status === "exited" && entry.rekeyed)
      this.#endedByItself(entry, payload.error?.message);
    if (payload.kind === "event") {
      this.#heard(entry);
      this.#trackTurn(entry, payload.event);
      const { event } = payload;
      if (event.type === "pause_changed") {
        entry.pausedAt = event.pausedAt;
        this.#tellPaused(entry.bootstrap.threadId);
        this.#keepWaiting(entry);
        if (event.pausedAt === null && entry.respawning === undefined) void this.#goOn(entry);
      } else if (event.type === "queue_update") {
        entry.queue = event;
        entry.queueOfBefore = false;
        // One given into a turn, or to a paused chat, waits there now, in the one or the other.
        this.#isGiven(
          entry,
          ({ message: { text } }) =>
            !event.steering.includes(text) && !event.followUp.includes(text),
        );
        this.#keepWaiting(entry);
      } else if (event.type === "prompt_result") {
        const given = entry.preparing.find(({ id }) => id === event.requestId);
        this.#isGiven(entry, ({ id }) => id !== event.requestId);
        if (given !== undefined && event.status === "aborted") this.#gotNoTurn(entry, given);
        this.#keepWaiting(entry);
      } else if (event.type === "goal_updated") entry.goalOn = event.state?.enabled === true;
      else if (event.type === "agent_start") {
        entry.working = true;
        entry.stopping = false;
        entry.noTurn = 0;
        for (const given of entry.preparing) if (given.took) given.begun = true;
        this.#isGiven(entry, ({ took }) => !took);
        this.#keepWaiting(entry);
        // For a turn omp began by itself, as after a job's end: there was no message for them to stand before.
        void this.#leaveNotices(entry);
        this.#context.persistent?.setAsleep(entry.bootstrap.threadId, false);
      } else if (event.type === "message_end" && event.message.role === "user") {
        // omp may begin a new chat's turn before it answers that it took the message: kept as one that waits, it was said
        // a second time once the chat's omp and this server had ended.
        const text = textOfContent(event.message.content);
        const said = entry.preparing.find(({ message }) => message.text === text);
        if (said !== undefined) {
          this.#isGiven(entry, (given) => given !== said);
          this.#keepWaiting(entry);
        }
      } else if (event.type === "session_settled") {
        // One with no reply before it ends none that was cut off.
        if (entry.working === true) entry.cuts = undefined;
        entry.working = false;
        entry.handedBack.clear();
        this.#isGiven(entry, ({ took }) => !took);
        this.#keepWaiting(entry);
        // omp refused what waited, as when nobody was signed in: it takes messages again.
        if (
          entry.left.length > 0 &&
          entry.respawning === undefined &&
          entry.takingUp !== true &&
          (entry.noTurn ?? 0) < NO_TURN_TRIES
        )
          void this.#takeUp(entry, Date.now()).catch(() => undefined);
      } else if (event.type === "auto_compaction_start")
        entry.quietSummary = event.reason === "idle";
      else if (event.type === "auto_compaction_end") {
        if (entry.quietSummary === true && event.result !== undefined && !event.aborted)
          this.#context.persistent?.setAsleep(entry.bootstrap.threadId, true);
        entry.quietSummary = false;
        // A summary somebody asked for in a chat at rest: no turn's end follows it.
        void this.#restartIfSettled(entry);
      }
      // A run's end goes out without the run's messages, a compaction's end without its result: either can be megabytes.
      payload = {
        ...payload,
        event: event.type === "queue_update" ? withLeft(event, entry.left) : lightEvent(event),
      };
    }
    if (!entry.rekeyed) {
      entry.startupEvents.push(payload);
      return;
    }
    this.#publish(entry, payload);
  }

  /** Publishes on the chat's stream, and keeps the open requests and the UI state in step with what was published. */
  #publish(entry: ChatEntry, payload: ChatSessionEvent): void {
    // For the chat list alone: no app gets it with the chat's events.
    if (payload.kind === "event" && payload.event.type === "helpers") {
      const { threadId, sessionFile } = entry.bootstrap;
      this.#context.helpers?.onEvent(threadId, sessionFile, payload.event);
      if (payload.event.working.length === 0 && entry.restartWhenSettled === true)
        void this.#restartIfSettled(entry);
      return;
    }
    // Settings reads the MCP servers with omp's own `/mcp list` in the open chat: its output stood there as a card, one
    // more each time the page was opened.
    if (
      entry.panelCommands > 0 &&
      payload.kind === "event" &&
      payload.event.type === "command_output"
    ) {
      for (const listener of [...entry.payloadListeners]) listener(payload);
      return;
    }
    // The chat went back: a page that opens now has the turns that still count from the chat's file, and hears of no other.
    if (payload.kind === "event" && payload.event.type === "leaf_changed")
      this.#context.replay.forget(entry.stream, (frame) =>
        isOfATurn(frame.payload as ChatSessionEvent),
      );
    const { seq } = this.#context.replay.publish(
      entry.stream,
      payload,
      replayPart(payload, entry.startedAt),
    );
    for (const listener of [...entry.payloadListeners]) listener(payload);
    if (payload.kind === "host_request") {
      const open = entry.openRequests.get(payload.request.id);
      if (open !== undefined) open.seq = seq;
      return;
    }
    if (payload.kind === "process") {
      // A process that has ended can take no answer.
      if (payload.status === "exited" || payload.status === "error") this.#closeRequests(entry);
      return;
    }
    if (payload.kind !== "event") return;
    const { event } = payload;
    if (event.type === "ui_cancel" || event.type === "tool_cancel" || event.type === "uri_cancel") {
      this.#closeRequest(entry, event.requestId);
      entry.mcpCalls.get(event.requestId)?.abort();
    } else if (isUiStateEvent(event)) {
      if (clearsUiState(event)) entry.uiState.delete(uiStateKey(event));
      else entry.uiState.set(uiStateKey(event), { seq, event });
    } else if (event.type === "session_settled" && entry.restartWhenSettled === true) {
      void this.#restartIfSettled(entry);
    } else if (
      event.type === "notice" &&
      event.source === "session-persistence" &&
      event.level === "warning"
    ) {
      // omp moved the chat to a new file (another omp holds its file, or the file changed under it); omp's RPC mode says so
      // with this notice (18.18.5 `modes/rpc/rpc-mode.ts`, `onPersistenceNotice`), as the host does. The chat goes on under
      // its new id: every view follows (`moved`), and the old id stays an alias.
      void this.#refreshIdentity(entry, true).catch((error: unknown) =>
        this.#log(entry)?.warn("chat_session.move_failed", {
          threadId: entry.bootstrap.threadId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * A host request waits in the open requests until the browser answers it or the host gives it up. The app's own tools
   * (`OWN_TOOLS`) are answered here (`#ownCall`), and reach no page. A call of a tool or URI scheme that no open page
   * gives fails at once: no page may answer it, and a page that gives it again runs only the calls that come after, so it
   * would wait until you stop the turn. `left`: the chat's program is not this server's to answer any more.
   */
  #hostRequest(entry: ChatEntry, request: HostRequest, left: AbortSignal): Promise<unknown> {
    // Not one of the tools' calls, which wait for one another: this one waits for months.
    if (request.method === "app.secrets") {
      const { secretsFor } = this.#context;
      return secretsFor === undefined
        ? Promise.reject(new Error("This app keeps no secrets."))
        : secretsFor(entry.bootstrap.folderPath, request.params.known, left);
    }
    if (request.method === "app.browser") {
      const { browserFor } = this.#context;
      return browserFor === undefined
        ? Promise.reject(new Error("This app has no browser."))
        : browserFor(entry.bootstrap.folderPath, entry.bootstrap.threadId);
    }
    if (
      request.method === "app.mcp_tools" ||
      request.method === "app.mcp_call" ||
      request.method === "app.mcp_sign_in"
    )
      return this.#mcpRequest(entry, request, left);
    const own = OWN_TOOLS[request.method];
    if (own !== undefined) {
      const [keeper, none] = own;
      const answers = this.#context[keeper];
      return answers === undefined
        ? Promise.resolve({ content: [{ type: "text", text: none }], isError: true })
        : this.#ownCall(entry, request, answers);
    }
    if (answererOf(entry, request) === undefined) {
      void this.#dropLeftovers(entry, isHostToolCall(request) ? "tools" : "schemes");
      return Promise.reject(new Error("The page that provided this tool was closed."));
    }
    return new Promise((resolve, reject) => {
      entry.openRequests.set(request.id, { request, at: Date.now(), resolve, reject });
      this.#waitingChanged();
      this.#receive(entry, { kind: "host_request", request });
    });
  }

  /** The person's MCP servers, for a chat whose program runs none itself: those of its own folder, whatever it asks. */
  async #mcpRequest(
    entry: ChatEntry,
    request: Extract<HostRequest, { readonly method: `app.mcp_${string}` }>,
    left: AbortSignal,
  ): Promise<unknown> {
    const { mcpServers } = this.#context;
    if (mcpServers === undefined) throw new Error("This app runs no MCP servers.");
    const { folderPath, sessionFile } = entry.bootstrap;
    switch (request.method) {
      case "app.mcp_tools":
        return mcpServers.tools(folderPath, request.params.known, left);
      case "app.mcp_sign_in":
        return mcpServers.signIn(folderPath, request.params, left);
      case "app.mcp_call": {
        const stop = new AbortController();
        entry.mcpCalls.set(request.id, stop);
        const beside = sessionFile.slice(0, -".jsonl".length);
        try {
          const either = AbortSignal.any([left, stop.signal]);
          return await mcpServers.call(folderPath, request.params, beside, either);
        } finally {
          entry.mcpCalls.delete(request.id);
        }
      }
    }
  }

  /** Answers a call of one of the app's own tools once those the agent made before it are (`ChatEntry.ownCalls`). */
  #ownCall(entry: ChatEntry, request: HostRequest, answers: OwnToolAnswers): Promise<unknown> {
    const { threadId, folderPath } = entry.bootstrap;
    const name = callName(entry, request);
    const answered = entry.ownCalls.then(() =>
      answers.agentCall({ threadId, folder: folderPath }, request.params, name),
    );
    entry.ownCalls = answered.catch(() => undefined);
    return answered;
  }

  /** The host gave a request up (omp's abort or timeout, or the process ended): an answer would reach nothing. */
  #closeRequest(entry: ChatEntry, id: string): void {
    const open = entry.openRequests.get(id);
    if (open === undefined) return;
    entry.openRequests.delete(id);
    this.#waitingChanged();
    open.reject(new Error("The chat no longer waits for this answer."));
  }

  #closeRequests(entry: ChatEntry): void {
    for (const id of [...entry.openRequests.keys()]) this.#closeRequest(entry, id);
  }

  /**
   * Keeps the registry's busy mark in step with the chat: busy from `agent_start` until the session settles
   * (`session_settled`, or a `prompt_result` that reports it settled). A yielded run is not a settled session. The
   * registry also keeps the chat's pause (omp's `/pause`), as the host reports it, for the chat list, and the app's own
   * continue after a usage limit hears what the chat does (#2781).
   */
  #trackTurn(entry: ChatEntry, event: ChatEvent): void {
    const { threadId, harness } = entry.bootstrap;
    this.#usageResume?.onEvent(threadId, event);
    this.#signInResume?.onEvent(threadId, event, harness);
    if (this.#isMetered(harness))
      this.#context.usageShares?.onEvent(threadId, event, (provider) =>
        this.#meterOf(harness, provider),
      );
    if (event.type === "agent_start") {
      entry.promptPending = false;
      this.#context.processRegistry.setBusy(threadId, true);
    } else if (
      event.type === "session_settled" ||
      (event.type === "prompt_result" && event.sessionSettled)
    ) {
      this.#context.processRegistry.setBusy(threadId, false);
      for (const listener of [...this.#turnEndListeners]) listener(threadId);
    } else if (event.type === "pause_changed") {
      this.#context.processRegistry.setPaused(threadId, event.pausedAt);
      this.#usagePause?.onPauseChanged(threadId, event.pausedAt);
      // Every hold of a chat's agents and its end, whatever asked for it (a page, a typed `/pause`, omp itself): a turn
      // that stops for no visible reason can be checked against these (Nov 1, a 2 h 27 min hold nothing logged).
      this.#log(entry)?.info("chat_session.pause_changed", {
        threadId,
        paused: event.pausedAt !== null,
      });
    } else if (event.type === "tool_execution_start") {
      const entry = this.#entryOrUndefined(threadId);
      const title = (event.args as { title?: unknown } | null)?.title;
      if (entry !== undefined)
        entry.doing = event.intent ?? (typeof title === "string" ? title : null);
    } else if (event.type === "session_info_update") {
      // omp named the chat (#2798): the list reads its title again.
      this.#context.processRegistry.noteTitleChanged(threadId);
    }
  }

  /** The chat's own id and file, from its state. */
  async #identity(entry: ChatEntry): Promise<{
    threadId: ThreadId;
    sessionFile: SessionFilePath;
    messageCount: number;
    isStreaming: boolean;
  }> {
    const state = await entry.client.request("get_state", {});
    if (state.sessionFile === undefined) {
      throw new AppFailure({
        code: "omp_error",
        message: "The chat opened without a file.",
        retryable: false,
      });
    }
    const chat = {
      threadId: ThreadId.parse(state.sessionId),
      sessionFile: SessionFilePath.parse(state.sessionFile),
    };
    await this.#context.admitChat?.(entry.bootstrap.folderPath, chat);
    // What waits already in a chat an earlier server started: omp tells its queue only as it changes. What it told since
    // it was asked is newer.
    entry.queue ??= state.queuedMessages;
    entry.goalOn = state.goal?.enabled === true;
    return { ...chat, messageCount: state.messageCount, isStreaming: state.isStreaming };
  }

  /** Moves the chat from its provisional id to its own, then publishes the events that waited for it. */
  #rekey(
    entry: ChatEntry,
    requestedThreadId: ThreadId | undefined,
    identity: { threadId: ThreadId; sessionFile: SessionFilePath },
  ): void {
    if (
      requestedThreadId !== undefined &&
      (identity.threadId !== requestedThreadId ||
        identity.sessionFile !== entry.bootstrap.sessionFile)
    ) {
      throw new AppFailure({
        code: "conflict",
        message: "A different chat was opened. Try again.",
        retryable: false,
      });
    }
    this.#moveProcess(entry.bootstrap.threadId, identity.threadId);
    const provisional = entry.bootstrap.threadId;
    this.#entries.delete(provisional);
    entry.bootstrap = {
      ...entry.bootstrap,
      threadId: identity.threadId,
      sessionFile: identity.sessionFile,
    };
    entry.stream = chatSessionEventStream(identity.threadId);
    this.#entries.set(identity.threadId, entry);
    entry.rekeyed = true;
    for (const payload of entry.startupEvents.splice(0)) {
      this.#publish(entry, payload);
    }
  }

  async #resolveBootstrap(args: OpenThreadArgs, signal: AbortSignalLike): Promise<ThreadBootstrap> {
    if ("threadId" in args) {
      const existing = this.#entries.get(args.threadId);
      if (existing !== undefined) return existing.bootstrap;
      const resolved = await this.#context.resolveThread(args.threadId, signal);
      if (resolved === undefined) throw chatGone(`Could not find the chat ${args.threadId}`);
      if (!(await this.#hasSessionFile(resolved.sessionFile))) {
        throw chatGone(`The chat's file ${resolved.sessionFile} does not exist`);
      }
      // omp moved the chat to another file while another omp held it: the newest copy is opened, as omp's own resume
      // opens it, or joined when it runs here (`modules/A1/sessions/continuation.ts`). The open's answer names it.
      const copy = await this.#context.newestCopy(resolved.sessionFile, args.threadId);
      const threadId = copy === undefined ? resolved.threadId : ThreadId.parse(copy.id);
      if (copy !== undefined) {
        const running = this.#entries.get(threadId);
        if (running !== undefined) return running.bootstrap;
      }
      const sessionFile =
        copy === undefined ? resolved.sessionFile : SessionFilePath.parse(copy.file);
      return {
        threadId,
        folderPath: resolved.folderPath,
        sessionFile,
        goesOn: sessionFile,
        model: args.model,
        harness: this.#context.harnesses.idOf(sessionFile),
      };
    }
    const { folderPath } = args;
    const harness = this.#context.harnesses.asked(args.harness);
    if (args.start === "new") return this.#provisionalBootstrap(folderPath, { harness });
    // omp's --continue opens the folder's newest chat but says which only once it runs, when it has begun to write it.
    // So the chat is found first: one this server already runs is refused, and no process starts.
    const latest = await this.#context.latestThread(folderPath, harness, signal);
    if (latest !== undefined) {
      await this.#context.processRegistry.whenGone(latest.threadId, "opened");
      if (this.#context.processRegistry.has(latest.threadId)) throw chatOpenElsewhere();
    }
    if (harness === undefined) return this.#provisionalBootstrap(folderPath, { goesOn: "newest" });
    // Another harness's program is told which file it goes on with.
    return latest === undefined
      ? this.#provisionalBootstrap(folderPath, { harness })
      : { ...latest, folderPath, goesOn: latest.sessionFile, harness };
  }

  /** A chat before its own id is known: keyed by a provisional id that `#rekey` replaces, as A0's RPC runtime keys it. */
  #provisionalBootstrap(
    folderPath: FolderPath,
    how: Pick<ThreadBootstrap, "goesOn" | "harness"> = {},
  ): ThreadBootstrap {
    const threadId = ThreadId.parse(`provisional-${crypto.randomUUID()}`);
    const sessionFile = SessionFilePath.parse(join(folderPath, ".omp", `${threadId}.jsonl`));
    return { threadId, folderPath, sessionFile, ...how };
  }

  /** The harness that runs a chat. */
  #harnessOf({ harness }: Pick<ThreadBootstrap, "harness">): Harness {
    const found = this.#context.harnesses.named(harness);
    if (found === undefined)
      throw new AppFailure({
        code: "invalid_args",
        message: `This app has no "${harness}" to run a chat with.`,
        retryable: false,
      });
    return found;
  }

  /** Refuses to open a chat whose harness cannot run here, in the words that say why. */
  async #refuseWhenUnable(chat: Pick<ThreadBootstrap, "harness">): Promise<void> {
    const problem = await this.#harnessOf(chat).problem();
    if (problem !== null)
      throw new AppFailure({ code: "unavailable", message: problem, retryable: true });
  }

  /**
   * Refuses a chat another omp holds, before this open starts one. A held lease no process of this app backs is a
   * terminal's: omp would load the file, then move the chat to a new id.
   */
  async #refuseChatHeldElsewhere(bootstrap: ThreadBootstrap): Promise<void> {
    for (const entry of this.#entries.values()) {
      if (
        entry.bootstrap.sessionFile === bootstrap.sessionFile &&
        this.#context.processRegistry.has(entry.bootstrap.threadId)
      ) {
        return;
      }
    }
    const held = await this.#harnessOf(bootstrap).heldElsewhere({
      id: bootstrap.threadId,
      file: bootstrap.sessionFile,
    });
    if (held !== "yes") {
      this.#handingBack.delete(bootstrap.threadId);
      return;
    }
    if (this.#handingBack.has(bootstrap.threadId)) {
      throw new AppFailure({
        code: "conflict",
        message:
          "This chat is still finishing a reply from before the app update. It opens here when the reply ends.",
        retryable: true,
        conflictReason: "held_elsewhere",
      });
    }
    throw new AppFailure({
      code: "conflict",
      message:
        this.#harnessOf(bootstrap).heldWords ??
        "This chat is open outside the app, for example in a terminal. Close it there, then open it here.",
      retryable: true,
      conflictReason: "held_elsewhere",
    });
  }

  /**
   * Brings the chat's process back before a request when it stopped under the chat or its repair is under way, and
   * pauses a host that missed the chat's pause. When `pauseFirst`, a pause that cannot be sent fails the request (it
   * would start work on a chat to be paused); otherwise the request goes on, the failure logged.
   */
  async #ensureRunning(entry: ChatEntry, pauseFirst = true): Promise<void> {
    const status = entry.process.status;
    const stopped = status === "exited" || status === "error" || status === "stopped";
    // One that ended in its start is that start's: it fails, and the next open starts the chat again.
    if (stopped && !entry.rekeyed) await (entry.starting?.through ?? entry.takingOver);
    if (entry.respawning !== undefined || stopped) await this.#startRespawn(entry);
    if (pauseFirst) {
      await this.#keepPause(entry);
      return;
    }
    await this.#keepPause(entry).catch((error: unknown) => {
      this.#log(entry)?.warn("chat_session.pause_keep_failed", {
        threadId: entry.bootstrap.threadId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  #startRespawn(entry: ChatEntry, again = true): Promise<void> {
    if (entry.respawning !== undefined) return entry.respawning;
    const attempt = this.#respawn(entry).finally(() => {
      entry.respawning = undefined;
    });
    // What waits in the chat does not wait for the next request.
    if (again) attempt.catch(() => this.#startAgainSoon(entry));
    entry.respawning = attempt;
    return attempt;
  }

  /** A new process for the chat, resumed from its file; the chat's viewers hear it on the chat's own stream. */
  async #respawn(entry: ChatEntry): Promise<void> {
    const { sessionFile, threadId } = entry.bootstrap;
    if (!(await this.#hasSessionFile(sessionFile))) {
      throw new AppFailure({
        code: "omp_exited",
        message:
          "The chat's program stopped before this chat was saved, so the chat cannot continue. Start a new chat.",
        retryable: false,
      });
    }
    const goesOn = sessionFile;
    // Should this server end before the new omp has what waits, the next one finds it there, and gives it the rest.
    const at = entry.heardAt ?? Date.now();
    entry.givenFrom = at;
    this.#keepWaiting(entry);
    // The registry stops the old process (already gone after a crash) and keeps the chat's viewers.
    const registry = this.#context.processRegistry;
    const process = await registry.respawn(chatStart({ ...entry.bootstrap, goesOn }));
    // What the old one said in its last moment counts, but a turn or a pause it told of ended with it.
    await entry.client.heard();
    registry.setBusy(threadId, false);
    registry.setPaused(threadId, null);
    entry.unsubscribe();
    entry.client.dispose();
    // The replaced process's questions can never be answered, and its UI state goes with it.
    this.#closeRequests(entry);
    entry.uiState.clear();
    // The reply it was stopped in is over, and nothing of a stopped process says so.
    entry.working = false;
    // A message it had taken and begun no turn for goes to the new one, with those that waited behind it.
    entry.left = messagesOf(this.#queueOf(entry));
    entry.queueOfBefore ||= messagesOf(entry.queue).length > 0;
    entry.queue = undefined;
    entry.preparing = [];
    entry.handedBack.clear();
    entry.takingUp = true;
    entry.appliedLevel = undefined;
    entry.appliedMessageUpdates = undefined;
    entry.bootstrap = { ...entry.bootstrap, goesOn };
    entry.process = process;
    entry.client = new ChatHostClient(process, { ids: REQUEST_IDS });
    entry.startedAt = Date.now();
    entry.heardAt = undefined;
    entry.unsubscribe = this.#listen(entry);
    // Stopped before this chat had it as its process, so nobody heard of that end (`#forgetStopped`).
    if (registry.get(threadId) !== process && !registry.isStopping(threadId)) this.#forget(entry);
    this.#entry(threadId);
    try {
      await this.#setUp(entry);
    } catch (error) {
      entry.takingUp = false;
      throw error;
    }
    await this.#takeUp(entry, at);
  }

  /** Starts a chat's new process and tells it what the one before was told. */
  async #setUp(entry: ChatEntry): Promise<void> {
    // What waits is kept as being given (`givenFrom`) before there is an omp to give it to.
    await this.#start(entry, { first: this.#waiting?.written() });
    // omp's pause gate lives in its process: a chat paused before (by hand, Pause all, a usage rule or an omp update),
    // or asked to pause while it restarted, is paused first, so a restart never lets its agents go. A pause that cannot
    // be sent still lets the new process be set up as the old one was; the restart then fails, and the next request
    // pauses it before anything reaches it.
    const paused = await this.#keepPause(entry).then(
      () => undefined,
      (error: unknown) => ({ error }),
    );
    await this.#reapply(entry);
    // Only what a viewer asked for is told to the new process; a chat nobody tuned keeps the host's defaults.
    if (entry.preferences.size > 0) await this.#arbitrate(entry);
    if (paused !== undefined) throw paused.error;
  }

  /**
   * Gives a chat's new process what the one before it left undone: its goal and word of the reply it was cut off in, then
   * the messages that waited in its queue. What it does not take is kept for the next process. `at`: when they were kept,
   * from which each has a name of its own (`#giveLeft`).
   */
  async #takeUp(entry: ChatEntry, at: number): Promise<void> {
    // Stopped meanwhile: what it had to do is kept for the omp it is opened in next, which may have it by now.
    if (this.#entries.get(entry.bootstrap.threadId) !== entry) return;
    entry.takingUp = true;
    try {
      entry.givenFrom = at;
      const left = this.#waitingOf(entry);
      if (left !== null) {
        this.#waiting?.keep(entry.bootstrap.threadId, left);
        await this.#waiting?.written();
      }
      await this.#giveLeft(entry, at);
    } finally {
      entry.takingUp = false;
      entry.givenFrom = undefined;
      this.#keepWaiting(entry);
    }
  }

  /** A chat paused in the middle of a reply that was cut off is told so once it is to go on. */
  async #goOn(entry: ChatEntry): Promise<void> {
    try {
      for (const message of await this.#wordToGoOn(entry)) {
        await this.#give(entry, message);
      }
    } catch (error) {
      this.#log(entry)?.warn("chat_session.go_on_failed", {
        threadId: entry.bootstrap.threadId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** The word that its reply was cut off, for a chat that is to go on with it; its goal is taken up first. */
  async #wordToGoOn(entry: ChatEntry): Promise<PromptParams[]> {
    const { cutOff, goalCut } = entry;
    if (cutOff === undefined || typeof entry.pausedAt === "number") return [];
    entry.cutOff = undefined;
    entry.goalCut = undefined;
    const now = Date.now();
    if (now - (entry.wentOnAt ?? 0) < GO_ON_EVERY_MS) return [];
    entry.wentOnAt = now;
    if (goalCut === true)
      await entry.client.request("goal", { op: "resume" }).catch((error: unknown) =>
        this.#log(entry)?.warn("chat_session.goal_resume_failed", {
          threadId: entry.bootstrap.threadId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return [
      {
        text: withAppNotice(
          RESTART_NOTICE_SOURCE,
          `The chat's program ended in the middle of your reply (${cutOff}) and the app started it again. The step you were at may be half done, and background jobs and subagents ended with it: look at what is there, then go on.`,
        ),
        streamingBehavior: "steer",
      },
    ];
  }

  async #giveLeft(entry: ChatEntry, at: number): Promise<void> {
    const { cutOff } = entry;
    const words = await this.#wordToGoOn(entry);
    entry.left = [...words, ...entry.left];
    if (entry.left.length === 0) return;
    const { threadId } = entry.bootstrap;
    this.#log(entry)?.info("chat_session.taken_up", {
      threadId,
      waiting: entry.left.length,
      cutOff: cutOff ?? null,
    });
    const names = new Map<string, number>();
    for (let [next] = entry.left; next !== undefined; [next] = entry.left) {
      entry.left = entry.left.slice(1);
      // The same for the same message when the next server gives it: omp takes it once.
      const name = Bun.hash(next.text).toString(36);
      const nth = names.get(name) ?? 0;
      names.set(name, nth + 1);
      try {
        await this.#give(entry, { ...next, sendId: `left-${at}-${name}-${nth}` }, true);
        if (!words.includes(next)) this.#tellLeft(entry);
      } catch (error) {
        // The app's own word is told anew, not given once more.
        if (words.includes(next)) {
          entry.cutOff ??= cutOff;
          entry.left = entry.left.slice(1);
        }
        this.#log(entry)?.warn("chat_session.take_up_failed", {
          threadId,
          error: error instanceof Error ? error.message : String(error),
        });
        // Its end during a start is that start's to say: the chat is then started once more (`#startAgainSoon`).
        if (entry.process.status === "exited" || entry.process.status === "error") throw error;
        return;
      }
    }
  }

  /**
   * omp says nothing of its queue where the first that waited begins a turn at once: that one stood in the pages' queue for
   * good, below itself in the chat.
   */
  #tellLeft(entry: ChatEntry): void {
    if (entry.queueOfBefore !== true) return;
    const { steering = [], followUp = [], images } = entry.queue ?? {};
    const queue = {
      type: "queue_update" as const,
      steering: [...steering],
      followUp: [...followUp],
      liveSteered: 0,
      ...(images === undefined ? {} : { images }),
    };
    this.#publish(entry, { kind: "event", event: withLeft(queue, entry.left) });
  }

  /** What waits in the chat: what omp took and says nothing of yet, its queue, and what it was not given yet. */
  #queueOf({ queue, preparing, left }: ChatEntry): WaitingQueue | undefined {
    const taken = preparing.filter(({ took, owed }) => took || owed).map(({ message }) => message);
    if (taken.length + left.length === 0) return queue;
    const waits = [...messagesOf(queue), ...left];
    const later = (each: PromptParams) => each.streamingBehavior === "followUp";
    // One of those omp took begins a turn, however it was sent.
    const steering = [...taken, ...waits.filter((each) => !later(each))];
    const followUp = waits.filter(later);
    return {
      steering: steering.map(({ text }) => text),
      followUp: followUp.map(({ text }) => text),
      images: {
        steering: steering.map(({ images = [] }) => images),
        followUp: followUp.map(({ images = [] }) => images),
      },
    };
  }

  /**
   * What the chat has left to do, as it is kept: what waits in its queue, and a reply under way; null: nothing. One
   * `stopped` on purpose ends its reply, but for one that was cut off before and not taken up yet.
   */
  #waitingOf(entry: ChatEntry, stopped = false): KeptWaiting | null {
    const { pausedAt, goalOn, cuts, givenFrom } = entry;
    const queue = this.#queueOf(entry);
    const underWay =
      entry.cutOff !== undefined || (!stopped && entry.working === true && entry.stopping !== true);
    if (!underWay && (queue?.steering.length ?? 0) + (queue?.followUp.length ?? 0) === 0)
      return null;
    return {
      steering: queue?.steering ?? [],
      followUp: queue?.followUp ?? [],
      ...(queue?.images === undefined ? {} : { images: queue.images }),
      pausedAt: pausedAt ?? null,
      goal: goalOn === true,
      ...(underWay ? {} : { idle: true }),
      ...(cuts === undefined ? {} : { cuts }),
      // Not since now: on a busy machine omp has said a part of it by then, and this server did not hear that yet.
      at: givenFrom ?? entry.heardAt ?? Date.now(),
      ...(givenFrom === undefined ? {} : { giving: true }),
    };
  }

  /** Keeps what the chat has left to do, for the server after this one: neither its omp nor this one may be there then. */
  #keepWaiting(entry: ChatEntry, stopped = false): void {
    // Of one that was stopped (`#forget`) all is kept, and the omp it is opened in next may have it by now.
    if (this.#entries.get(entry.bootstrap.threadId) !== entry) return;
    if (entry.rekeyed && entry.takingUp !== true)
      this.#waiting?.keep(entry.bootstrap.threadId, this.#waitingOf(entry, stopped));
  }

  /** The chat was stopped with messages waiting in it: the omp it is opened in next gets them. Its reply is over. */
  #leaveWaiting(entry: ChatEntry): void {
    // Its start, or its takeover, was not through: what was kept before stands.
    if (!entry.rekeyed) return;
    // Its last events were not heard any more (`#receive`): what was said since then does not wait (`at`, `#unsaid`).
    const waiting = this.#waitingOf(entry, true);
    if (waiting !== null) this.#waiting?.leave(entry.bootstrap.threadId, waiting);
    else this.#keepWaiting(entry, true);
  }

  /**
   * Gives a chat just opened in an omp of its own what it had left to do when an earlier server and its omp ended, both
   * at once (the computer was started again). One the reader had paused is paused first, so it waits there again; in any
   * other a reply was under way, which the chat is told of. Requests to the chat wait for that.
   */
  #giveWaiting(entry: ChatEntry): void {
    const kept = this.#waiting?.take(entry.bootstrap.threadId);
    if (kept === undefined) return;
    const { pausedAt } = kept;
    // An omp that lived through the server has a part of it already.
    const has = messagesOf(entry.queue).map(({ text }) => text);
    const rest = (left: WaitingQueue) => messagesOf(left).filter(({ text }) => !has.includes(text));
    entry.left = rest(kept);
    if (pausedAt !== null) entry.pausedAt = pausedAt;
    entry.respawning = this.#unsaid(entry.bootstrap, kept)
      .then(async (left) => {
        if (left.pausedAt === null && pausedAt !== null) entry.pausedAt = null;
        await this.#keepPause(entry);
        entry.left = rest(left);
        await this.#noteCut(entry, left);
      })
      .then(() => this.#takeUp(entry, kept.at))
      .catch((error: unknown) => {
        this.#log(entry)?.warn("chat_session.give_waiting_failed", {
          threadId: entry.bootstrap.threadId,
          error: error instanceof Error ? error.message : String(error),
        });
        // An omp that ended meanwhile is started again, and gets what is left.
        if (entry.process.status !== "running") this.#startAgainSoon(entry);
      })
      .finally(() => {
        entry.takingUp = false;
        entry.respawning = undefined;
      });
  }

  /**
   * What waited in a chat and was not said meanwhile: an omp that outlives its server goes on with its queue. Nothing
   * waits, and no pause holds, where other words were said later on: a version of the app that knows nothing of what is
   * kept has run since, and the chat went on in it. A message of then came into it days later, and a chat that was
   * resumed there was paused again.
   */
  async #unsaid(chat: ThreadBootstrap | undefined, left: LeftWaiting): Promise<LeftWaiting> {
    const { saidSince } = this.#context;
    if (saidSince === undefined || chat?.sessionFile == null) return left;
    const { sessionFile } = chat;
    if (left.steering.length + left.followUp.length === 0 && left.pausedAt === null) return left;
    const waited = [...left.steering, ...left.followUp];
    const [since, later] = await Promise.all(
      [left.at, left.at + KEPT_WITHIN_MS].map((at) => saidSince(sessionFile, at).catch(() => [])),
    );
    // (Of a chat that is paused nothing is said until a server resumes it.)
    const isOther = (text: string) =>
      splitAppNotice(text) === null && (left.pausedAt !== null || !waited.includes(text));
    // (What a server from before `at` kept says nothing of when.)
    if (left.at > 0 && later?.some(isOther) === true)
      return { ...left, steering: [], followUp: [], images: undefined, pausedAt: null };
    const said = [...(since ?? [])];
    const rest = (kind: "steering" | "followUp") =>
      left[kind].flatMap((text, at) => {
        const found = said.indexOf(text);
        if (found === -1) return [{ text, images: left.images?.[kind][at] ?? [] }];
        said.splice(found, 1);
        return [];
      });
    const [steering, followUp] = [rest("steering"), rest("followUp")];
    return {
      ...left,
      steering: steering.map(({ text }) => text),
      followUp: followUp.map(({ text }) => text),
      images: {
        steering: steering.map(({ images }) => images),
        followUp: followUp.map(({ images }) => images),
      },
    };
  }

  /** What cut off the reply that was under way in a chat; null: nothing, or it was finished while no server was there. */
  async #cutOffBy(
    chat: ThreadBootstrap | undefined,
    { idle, at }: LeftWaiting,
  ): Promise<string | null> {
    if (idle === true) return null;
    const ended = "the app had ended with it";
    const { cutOffBy } = this.#context;
    if (cutOffBy === undefined || chat?.sessionFile == null) return ended;
    return cutOffBy(chat.sessionFile, at).catch(() => ended);
  }

  /** Notes that the reply under way was cut off, for the chat's new omp (`#giveLeft`). */
  async #noteCut(entry: ChatEntry, left: LeftWaiting): Promise<void> {
    if (left.pausedAt === null) entry.cuts = left.cuts;
    const by = await this.#cutOffBy(entry.bootstrap, left);
    if (by === null) return;
    entry.cutOff = by;
    entry.goalCut = left.goal;
  }

  /**
   * Goes on, as the server starts, with the chats whose reply was under way when their omp ended with the server before
   * this one: each is opened, one after another, is told so and gets what waited behind it (`#giveWaiting`). One the
   * reader had paused is theirs to go on with, and gets that once it is opened. `only`: with this one alone.
   */
  goOnWithWaiting(tries = 0, only?: ThreadId): Promise<void> {
    this.#goingOn = this.#goingOn.then(() => this.#goOnWithLeft(tries, only));
    return this.#goingOn;
  }
  #goingOn: Promise<void> = Promise.resolve();

  async #goOnWithLeft(tries: number, only?: ThreadId): Promise<void> {
    const waiting = this.#waiting;
    if (waiting === undefined) return;
    await waiting.read;
    let failed = false;
    for (const [threadId, left] of [...waiting.left]) {
      if (only !== undefined && threadId !== only) continue;
      // What waits in one that was cut off too often goes to it once somebody opens it.
      if (left.pausedAt !== null || (left.cuts ?? 0) >= CUTS_TAKEN_UP) continue;
      // One whose omp is there still says itself how it stands (`#takeOver`).
      const waits = () =>
        !this.#closed &&
        waiting.left.has(threadId) &&
        this.#entryOrUndefined(threadId) === undefined;
      try {
        const chat = await this.#context.resolveThread(threadId, ownCall().signal);
        const { steering, followUp } = await this.#unsaid(chat, left);
        // Finished meanwhile, with all that waited behind it: it is not opened for nothing.
        if (
          steering.length + followUp.length === 0 &&
          (await this.#cutOffBy(chat, left)) === null
        ) {
          if (waits()) waiting.keep(threadId, null);
          continue;
        }
        if (!waits()) continue;
        const entry = await this.#openToGoOn(threadId, waits);
        if (entry === null) {
          // No such chat any more. One that somebody else opened meanwhile, and that ended in its start, still waits.
          const there = await this.#context.resolveThread(threadId, ownCall().signal);
          if (there === undefined && waits()) waiting.keep(threadId, null);
          continue;
        }
        // One whose omp takes nothing holds up only itself, not the chats after it.
        await within(Promise.resolve(entry.respawning), OPEN_TO_CONTINUE_MS, this.#timer).finally(
          () => this.#releaseView(entry, TASK_CONNECTION),
        );
      } catch (error) {
        failed = true;
        this.#context.logger?.warn("chat_session.go_on_failed", {
          threadId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    // One whose omp did not start is tried again, as one that ended is (`#startAgainSoon`).
    const wait = RESTART_AFTER_MS[tries];
    if (failed && wait !== undefined)
      this.#timer.setTimeout(() => {
        if (!this.#closed) void this.goOnWithWaiting(tries + 1, only);
      }, wait);
  }

  /** The chat was deleted: nothing waits in it any more. */
  forgetWaiting(threadId: ThreadId): void {
    this.#waiting?.keep(threadId, null);
  }

  /**
   * A chat's omp ended and nobody stopped it: it is started again by itself, so what it worked on goes on, what waited in
   * its queue is sent, and a page that opens it does not wait for the whole start. One that did nothing and that nobody
   * has open stays as it is, until it is asked for.
   */
  #startAgainSoon(entry: ChatEntry, tries = 0): void {
    const wait = RESTART_AFTER_MS[tries];
    const { threadId } = entry.bootstrap;
    if (wait === undefined) return;
    this.#timer.setTimeout(() => {
      const { status } = entry.process;
      const queue = this.#queueOf(entry);
      const waits = (queue?.steering.length ?? 0) + (queue?.followUp.length ?? 0) > 0;
      if (!waits && entry.cutOff === undefined && !this.#context.processRegistry.watched(threadId))
        return;
      // Somebody asked for it meanwhile, or closed it.
      if (this.#closed || this.#entries.get(entry.bootstrap.threadId) !== entry) return;
      if (entry.respawning !== undefined || (status !== "exited" && status !== "error")) return;
      this.#startRespawn(entry, false).catch((error: unknown) => {
        this.#log(entry)?.warn("chat_session.start_again_failed", {
          threadId,
          tries: tries + 1,
          error: error instanceof Error ? error.message : String(error),
        });
        this.#startAgainSoon(entry, tries + 1);
      });
    }, wait);
  }

  /**
   * Whether the chat's host says it has settled; a chat nothing holds counts as settled. A chat whose restart is under
   * way has not: its new omp says it has at its hello, and the idle close would stop it under the restart (2026-11-19,
   * the omp update's switch went back for it).
   */
  async #isSettled(threadId: ThreadId): Promise<boolean> {
    const entry = this.#entryOrUndefined(threadId);
    if (entry === undefined) return true;
    if (entry.respawning !== undefined) return false;
    // A helper the person woke works on while the chat itself has nothing to do.
    if (this.#context.helpers?.works(threadId) === true) return false;
    return (await entry.client.request("get_state", {})).isSettled;
  }

  /** Settled, and the app will not continue it either: after a usage limit, or once somebody signed in. */
  async #hasNothingLeft(threadId: ThreadId): Promise<boolean> {
    return !this.#isToContinue(threadId) && (await this.#isSettled(threadId));
  }

  /** Whether the app is to go on with the chat itself: after a usage limit, or once somebody signed in. */
  #isToContinue(threadId: ThreadId): boolean {
    return (
      this.#usageResume?.isWaiting(threadId) === true ||
      this.#signInResume?.isWaiting(threadId) === true
    );
  }

  /** The chats an agent's jobs run in, which the app itself starts, names and ends (`agents/runtime.ts`). */
  readonly jobChats = {
    /** Whether a chat is done with what it was given: one that is paused or held has work left. */
    settled: async (threadId: ThreadId): Promise<boolean> =>
      this.#usagePause?.isHeld(threadId) !== true &&
      !this.#pausedOrWished(threadId) &&
      (await this.#hasNothingLeft(threadId)),
    name: async (threadId: ThreadId, name: string): Promise<void> => {
      await this.rename({ threadId, name });
    },
    /** Ends its turn as Stop does; a chat with no omp has none, and is not to go on by itself either. */
    stopTurn: async (threadId: ThreadId): Promise<void> => {
      this.cancelContinue({ threadId });
      if (this.#entryOrUndefined(threadId) === undefined) return;
      await this.request({ threadId, method: "abort", params: {} }, ownCall());
    },
    /** Pauses it once its provider's 5-hour window is this full, as the mark a person sets does. */
    pauseAt: async (threadId: ThreadId, percent: number): Promise<void> => {
      const folder = this.#context.processRegistry.folderOf(threadId);
      if (folder !== undefined) await this.#usagePause?.setMark(threadId, folder, percent);
    },
  };

  /** What it takes to go on with a chat in another one (`go-on/`). */
  readonly goOn = {
    /** Has the chat's program write down what the other needs; it is started for that where none runs the chat. */
    sumUp: async (asked: ThreadId): Promise<SummedUpForAnother> => {
      const threadId = this.#aliases.get(asked) ?? asked;
      await this.#whenOpened(threadId);
      const opened = this.#entryOrUndefined(threadId) === undefined;
      if (opened) await this.open({ threadId }, ownCall());
      const entry = this.#entry(threadId);
      try {
        await this.#ensureRunning(entry);
        if (!entry.methods.includes("sum_up_for_another"))
          throw unavailable(
            "This chat still runs on an older version of the app. Try again when the chat is idle.",
          );
        return await entry.client.request("sum_up_for_another", {});
      } finally {
        if (opened) this.#releaseView(entry, TASK_CONNECTION);
      }
    },
    /**
     * Takes back what waits in a chat that runs, those whose text `goes`; what its program takes up meanwhile is not
     * among it.
     */
    takeWaiting: async (
      asked: ThreadId,
      goes: (text: string) => boolean,
    ): Promise<readonly QueuedMessage[]> => {
      const entry = this.#entryOrUndefined(this.#aliases.get(asked) ?? asked);
      if (entry === undefined || !this.#isRunning(entry)) return [];
      const { queuedMessages } = await entry.client.request("get_state", {});
      const taken: QueuedMessage[] = [];
      for (const queue of QueueName.options)
        for (const message of queuedMessages[queue].filter(goes)) {
          const back = await entry.client.request("remove_queued_message", { message, queue });
          if (back.removed)
            taken.push({ text: back.text, ...(back.images && { images: back.images }) });
        }
      return taken;
    },
    /** Has the chat read what waits for it (`A0PortContext.toTell`) now, where its program can without a turn. */
    tell: (asked: ThreadId): void => {
      const entry = this.#entryOrUndefined(this.#aliases.get(asked) ?? asked);
      if (entry !== undefined && this.#isRunning(entry)) void this.#leaveNotices(entry);
    },
  };

  /** Tells each chat at work what waits for it (`A0PortContext.toTell`), to be read at its next step. */
  tellAtWork(): void {
    for (const entry of new Set(this.#entries.values()))
      if (this.#context.processRegistry.busyOf(entry.bootstrap.threadId) === true)
        void this.#leaveNotices(entry);
  }

  /**
   * Puts what a chat is still to be told (`A0PortContext.toTell`) into its transcript, where the turn that comes or runs
   * reads it. It starts no turn, and settles once all of it stands there.
   */
  async #leaveNotices(entry: ChatEntry): Promise<void> {
    const { toTell } = this.#context;
    if (toTell === undefined) return;
    const { threadId } = entry.bootstrap;
    // A chat program from before `leave_notice` can only be told in a turn: a message then starts none of its own.
    const canLeave = entry.methods.includes("leave_notice");
    if (!canLeave && entry.working !== true) return;
    for (const { id, source, text } of toTell.waiting(threadId)) {
      if (entry.leaving.has(id)) continue;
      const left = canLeave
        ? entry.client.request("leave_notice", { id, source, text })
        : entry.client.request("prompt", {
            text: withAppNotice(source, text),
            streamingBehavior: "steer",
          });
      entry.leaving.set(
        id,
        left
          .then(() => toTell.told(threadId, id))
          .catch((error: unknown) => {
            // Its omp ended first: the next turn tells it.
            this.#log(entry)?.warn("chat_session.notice_not_left", {
              threadId,
              error: error instanceof Error ? error.message : String(error),
            });
          })
          .finally(() => entry.leaving.delete(id)),
      );
    }
    await Promise.all(entry.leaving.values());
  }

  /** Calls `listener` each time a chat settles after a turn: a queued task's chat is free again (#14). */
  onTurnEnd(listener: (threadId: ThreadId) => void): () => void {
    this.#turnEndListeners.add(listener);
    return () => {
      this.#turnEndListeners.delete(listener);
    };
  }

  /**
   * Sends a queued task's message (#14): into the chat, opened again from its file when this server does not run it, or
   * into a new chat of the folder. A chat a usage rule holds, a paused one, or one in a turn gets nothing yet; with
   * `steer` (a Workbench thread's notice: the person's answer or message) a turn that runs takes it at its next step, as
   * a message typed during a reply does. A view the task opened is let go once the message is sent, so the chat stops
   * when idle as any unwatched chat does.
   */
  async deliverTask(
    target: TaskTarget,
    text: string,
    options: {
      readonly steer?: boolean;
      readonly images?: readonly ChatHostImage[];
      readonly sendId?: string;
      readonly since?: number;
    } = {},
  ): Promise<TaskDelivery> {
    // While an omp update moves the chats to the new omp, a task waits: it would open a chat or start a turn mid-move.
    await this.#updateHoldRestored;
    if (this.#updateHold?.held() === true) return { outcome: "held" };
    const call = ownCall();
    let threadId =
      target.kind === "chat" ? (this.#aliases.get(target.threadId) ?? target.threadId) : null;
    let opened = false;
    if (threadId !== null) await this.#whenThere(threadId);
    try {
      if (target.kind === "new") {
        const { folder: folderPath, harness } = target;
        if (harness !== undefined && this.#context.harnesses.named(harness) === undefined)
          throw new NewerChat(harness);
        threadId = (await this.open({ folderPath, start: "new", harness }, call)).threadId;
        opened = true;
      } else if (threadId !== null && this.#entryOrUndefined(threadId) === undefined) {
        threadId = (await this.open({ threadId }, call)).threadId;
        opened = true;
      }
    } catch (failure) {
      return notOpened(target, failure);
    }
    const entry = threadId === null ? undefined : this.#entryOrUndefined(threadId);
    try {
      if (entry === undefined || threadId === null) {
        return { outcome: "gone", problem: "This chat is no longer on the server." };
      }
      if (this.#usagePause?.isHeld(threadId) === true) return { outcome: "held" };
      if (this.#pausedOrWished(entry.bootstrap.threadId)) return { outcome: "paused" };
      try {
        await this.#ensureRunning(entry);
      } catch (failure) {
        return notOpened(target, failure);
      }
      // Nothing was sent yet: a chat whose host just ended, or stands still, gets the message at a later look.
      const state = await within(
        entry.client.request("get_state", {}).catch((failure: unknown) => {
          if (failure instanceof ChatHostRequestError && failure.code === "closed")
            return undefined;
          throw failure;
        }),
        HOST_ANSWER_MS,
        this.#timer,
      );
      if (state === undefined || state.isCompacting) return { outcome: "busy" };
      if (state.isStreaming && options.steer !== true) return { outcome: "busy" };
      if (options.since !== undefined && (await this.#wasSaid(entry, options.since, text)))
        return { outcome: "sent", threadId };
      if (!state.isStreaming) await within(this.#leaveNotices(entry), HOST_ANSWER_MS, this.#timer);
      // Looked at again with nothing awaited before the send: a hold or a pause that came while the chat opened.
      if (this.#updateHold?.held() === true) return { outcome: "held" };
      if (this.#pausedOrWished(entry.bootstrap.threadId)) return { outcome: "paused" };
      // Or a restart: the new omp is not to be asked yet.
      if (entry.respawning !== undefined) return { outcome: "busy" };
      noteFirstPrompt(entry, text);
      // Images (a Workbench message's) go with the text, as the message box sends them.
      const images =
        options.images !== undefined && options.images.length > 0
          ? { images: [...options.images] }
          : {};
      // A steer goes as one whatever the state read said: omp takes it into a running turn, or starts a turn when none
      // runs. Notices told together (a burst of alerts) each read "idle", and the second, sent plain, met the turn the
      // first had started: "Agent is already processing" (Dec 19).
      try {
        await this.#give(entry, {
          text,
          ...images,
          ...(options.steer === true ? { streamingBehavior: "steer" } : {}),
          // The host takes it once by this: a server that ended before it kept that this went sends it again.
          ...(options.sendId === undefined ? {} : { sendId: options.sendId }),
        });
      } catch (failure) {
        // A reply began since the state was read, or omp ended before it took the message: it goes at a later look.
        const code = failure instanceof ChatHostRequestError ? failure.code : undefined;
        if (code === "agent_busy") return { outcome: "busy" };
        if (code === "closed") return { outcome: "shut", problem: (failure as Error).message };
        throw failure;
      }
      this.#log(entry)?.info("chat_session.task_sent", { threadId });
      return { outcome: "sent", threadId };
    } finally {
      if (opened && entry !== undefined) this.#releaseView(entry, TASK_CONNECTION);
    }
  }

  /** When the 5-hour window of the chat's provider next resets, by the last usage reading (#14); null: not known. */
  async taskResetOf(threadId: ThreadId): Promise<number | null> {
    const own = this.#aliases.get(threadId) ?? threadId;
    const harness = await this.#harnessIdOf(own);
    if (!this.#isMetered(harness))
      throw notByUsage(
        ", so it cannot tell when this chat's limit starts over. Queue the message for when the chat is free, or for a time.",
      );
    const provider = await this.#providerOf(own).catch(() => null);
    return provider === null
      ? null
      : (this.#usagePause?.resetOf(this.#meterOf(harness, provider)) ?? null);
  }

  /**
   * Goes on with a chat that a usage limit or a missing sign-in stopped, once the app's continue is due (#2781). While an
   * omp update moves the chats to the new omp, or a usage rule holds it, it waits and is looked at again. One with no omp
   * is opened for it: the computer was restarted, and until 2026-12 such a chat was forgotten. `paused`: the reader paused
   * it, by what its omp last said; with that omp gone, it is theirs to go on with.
   */
  async #continueStopped(threadId: ThreadId, paused: boolean): Promise<ResumeOutcome> {
    await this.#updateHoldRestored;
    if (this.#updateHold?.held() === true || this.#usagePause?.isHeld(threadId) === true)
      return "held";
    if (this.#context.processRegistry.isStopping(threadId)) return "gone";
    if (this.#pausedOrWished(threadId)) return "paused";
    if (paused) return "gone";
    if (this.#entryOrUndefined(threadId) !== undefined) return this.#retryStopped(threadId);
    const entry = await this.#openToGoOn(threadId, () => this.#isToContinue(threadId)).catch(
      (failure: unknown) => {
        if (failure instanceof NewerChat) return "newer" as const;
        throw failure;
      },
    );
    if (entry === "newer") return entry;
    if (entry === null) return "gone";
    try {
      return await this.#retryStopped(threadId);
    } finally {
      this.#releaseView(entry, TASK_CONNECTION);
    }
  }

  /** Settles once the stopped chats opened so far are open: each starts an omp of its own, one after another. */
  #reopening: Promise<unknown> = Promise.resolve();

  /**
   * Opens a chat that is to go on and has no omp: its entry, on which the app holds a view then, or null when there is no
   * such chat any more or it is `still` to go on no longer once the ones before it are open. One that never says hello
   * holds up only itself.
   */
  #openToGoOn(threadId: ThreadId, still: () => boolean): Promise<ChatEntry | null> {
    const opening = this.#reopening.then(async () => {
      if (!still()) return null;
      const opened = this.open({ threadId }, ownCall()).then(
        () => this.#entryOrUndefined(threadId) ?? null,
        (failure: unknown) => {
          if (notOpened({ kind: "chat", threadId }, failure).outcome === "gone") return null;
          throw failure;
        },
      );
      const entry = await within(opened, OPEN_TO_CONTINUE_MS, this.#timer);
      if (entry !== undefined) return entry;
      void opened
        .then((late) => late !== null && this.#releaseView(late, TASK_CONNECTION))
        .catch(() => undefined);
      throw new Error("The chat took too long to open.");
    });
    this.#reopening = opening.catch(() => undefined);
    return opening;
  }

  /**
   * Runs a stopped chat's turn again, as its Retry does (omp's `/retry`): only in a chat this server serves under that id,
   * with no turn running and not paused.
   * Whether a turn runs is the chat's host's answer now, not the registry's busy mark: that lasts until the session
   * settles, and a background job still running holds that off for as long as it runs (2026-11-01 19:31: a continue
   * read the mark, found the chat busy and was lost).
   */
  async #retryStopped(threadId: ThreadId): Promise<ResumeOutcome> {
    const entry = this.#entryOrUndefined(threadId);
    if (entry === undefined || entry.bootstrap.threadId !== threadId) return "gone";
    await this.#ensureRunning(entry);
    // One host that never answers kept every chat after it from going on.
    const state = await within(entry.client.request("get_state", {}), HOST_ANSWER_MS, this.#timer);
    if (state === undefined) throw new Error("The chat did not report its status.");
    if (state.isStreaming || state.isCompacting) return "busy";
    // Looked at again with nothing awaited before the send: a hold, a pause or a stop that came while the chat started.
    if (this.#updateHold?.held() === true) return "held";
    if (this.#pausedOrWished(threadId)) return "paused";
    if (!this.#isToContinue(threadId)) return "gone";
    const answer = await within(
      entry.client.send("prompt", { text: "/retry" }).answer,
      HOST_ANSWER_MS,
      this.#timer,
    );
    if (answer === undefined) throw new Error("The chat did not accept the retry.");
    return "sent";
  }

  /**
   * The registry stopped a chat's process on purpose: its entry can't serve again, so the next open starts fresh. A stop
   * that a refused delete waited on past the limit keeps the views its tabs held: the chat is opened again for them.
   */
  #forgetStopped(threadId: ThreadId, process: OmpProcess, refusedDelete: boolean): void {
    const entry = this.#entryOrUndefined(threadId);
    if (entry === undefined || entry.process !== process) return;
    const kept = refusedDelete ? [...entry.viewers] : [];
    this.#forget(entry);
    if (kept.length > 0) void this.#reopenAfterStop(entry.bootstrap.threadId, kept);
  }

  /**
   * Opens a refused delete's chat again for the tabs that held views on it when its host stopped. The delete did not
   * remove the chat, so its file is still there. A chat another omp holds stays closed, so no host starts on a file
   * another omp writes; a tab that closes meanwhile does not get its view back.
   */
  async #reopenAfterStop(
    threadId: ThreadId,
    kept: readonly (readonly [string, number])[],
  ): Promise<void> {
    const signal = new AbortController().signal;
    const pending = new Map<string, { closed: boolean }>();
    for (const [connectionId] of kept) {
      const record = this.#pendingReopens.get(connectionId) ?? { closed: false };
      this.#pendingReopens.set(connectionId, record);
      pending.set(connectionId, record);
    }
    try {
      const resolved = await this.#context.resolveThread(threadId, signal);
      if (resolved === undefined) return;
      if ((await this.#heldElsewhere(threadId, resolved.sessionFile)) !== "no") return;
      for (const [connectionId, count] of kept) {
        // Read through a function: the record changes while an open waits.
        const closed = (): boolean => pending.get(connectionId)?.closed === true;
        for (let view = 0; view < count && !closed(); view += 1) {
          await this.open(
            { threadId },
            {
              connectionId,
              signal,
              requestId: RequestId.parse(`reopen-${threadId}`),
              portContext: undefined,
            },
          );
          if (closed()) await this.releaseViews(threadId, connectionId);
        }
      }
    } catch (error) {
      this.#context.logger?.warn("chat_session.reopen_failed", {
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      for (const [connectionId, record] of pending) {
        if (this.#pendingReopens.get(connectionId) === record) {
          this.#pendingReopens.delete(connectionId);
        }
      }
    }
  }

  #forget(entry: ChatEntry): void {
    // Forgotten already, as its stop ended its start: the chat may be open anew.
    if (this.#entries.get(entry.bootstrap.threadId) !== entry) return;
    this.#leaveWaiting(entry);
    entry.unsubscribe();
    entry.client.dispose();
    this.#closeRequests(entry);
    this.#context.replay.letGo(entry.stream);
    const current = entry.bootstrap.threadId;
    this.#entries.delete(current);
    for (const [alias, target] of this.#aliases) {
      if (alias === current || target === current) this.#aliases.delete(alias);
    }
  }

  /**
   * Forgets an entry whose open failed, and lets go of the process for every view of it: of the opens that joined this one
   * too. One left behind would keep the ended process, and the chat could not be opened again while this server runs.
   */
  #dropEntry(entry: ChatEntry): void {
    if (this.#entries.get(entry.bootstrap.threadId) !== entry) return;
    this.#forget(entry);
    for (const views of entry.viewers.values())
      for (let view = 0; view < views; view += 1)
        this.#context.processRegistry.release(entry.bootstrap.threadId);
  }

  #addViewer(entry: ChatEntry, connectionId: string): void {
    entry.viewers.set(connectionId, (entry.viewers.get(connectionId) ?? 0) + 1);
  }

  /** Lets go of one open's view of a chat: the chat's process stays for any other view. */
  #releaseView(entry: ChatEntry, connectionId: string): void {
    const count = entry.viewers.get(connectionId) ?? 0;
    if (count === 0) return;
    if (count === 1) entry.viewers.delete(connectionId);
    else entry.viewers.set(connectionId, count - 1);
    this.#context.processRegistry.release(entry.bootstrap.threadId);
  }

  /** Host registrations are released with a connection's views, so only a viewer may make one. */
  #requireViewer(entry: ChatEntry, connectionId: string): void {
    if ((entry.viewers.get(connectionId) ?? 0) > 0) return;
    throw notFound(
      "Open this chat on this connection before registering host tools or URI schemes.",
    );
  }

  async #send<M extends ChatHostMethod>(
    entry: ChatEntry,
    method: M,
    params: ChatHostMethodMap[M]["params"],
  ): Promise<ChatHostMethodMap[M]["result"]> {
    const signsIn = method === "login";
    if (signsIn) entry.signingIn += 1;
    try {
      const result = await entry.client.request(method, params);
      // The other harnesses' chats have the same sign-in.
      if (method === "mcp_reauth") this.#context.mcpServers?.changed();
      return result;
    } catch (error) {
      throw requestFailure(method, error);
    } finally {
      if (signsIn) entry.signingIn -= 1;
    }
  }

  /** One registration after another, so two owners' writes cannot cross. */
  #serializeRegistrations<T>(entry: ChatEntry, operation: () => Promise<T>): Promise<T> {
    const current = entry.hostRegistrations.then(operation, operation);
    entry.hostRegistrations = current.then(
      () => undefined,
      () => undefined,
    );
    return current;
  }

  #registerTools(
    entry: ChatEntry,
    connectionId: string,
    owner: string,
    tools: readonly HostToolDefinition[],
  ): Promise<{ toolNames: string[] }> {
    return this.#serializeRegistrations(entry, async () => {
      const next = withOwner(entry.hostTools, connectionId, owner, tools);
      const { toolNames } = await this.#send(entry, "set_host_tools", {
        tools: merged(next, toolName),
      });
      entry.hostTools = next;
      const own = new Set(tools.map(toolName));
      return { toolNames: toolNames.filter((name) => own.has(name)) };
    });
  }

  #registerUriSchemes(
    entry: ChatEntry,
    connectionId: string,
    owner: string,
    schemes: readonly HostUriSchemeDefinition[],
  ): Promise<{ schemes: string[] }> {
    return this.#serializeRegistrations(entry, async () => {
      const next = withOwner(entry.hostUriSchemes, connectionId, owner, schemes);
      const result = await this.#send(entry, "set_host_uri_schemes", {
        schemes: merged(next, schemeName),
      });
      entry.hostUriSchemes = next;
      const own = new Set(schemes.map(schemeName));
      return { schemes: result.schemes.filter((scheme) => own.has(scheme)) };
    });
  }

  /**
   * A connection's tools and URI schemes leave the chat with its last view, and the calls of them still waiting fail at
   * once, since nothing else can answer them; a write that fails is logged.
   */
  #releaseRegistrations(entry: ChatEntry, connectionId: string): Promise<void> {
    return this.#serializeRegistrations(entry, async () => {
      const hadTools = entry.hostTools.has(connectionId);
      const hadSchemes = entry.hostUriSchemes.has(connectionId);
      if (!hadTools && !hadSchemes) return;
      const orphaned = [...entry.openRequests.entries()].filter(
        ([, open]) => answererOf(entry, open.request) === connectionId,
      );
      const tools = new Map(entry.hostTools);
      tools.delete(connectionId);
      const schemes = new Map(entry.hostUriSchemes);
      schemes.delete(connectionId);
      entry.hostTools = tools;
      entry.hostUriSchemes = schemes;
      for (const [id, open] of orphaned) {
        entry.openRequests.delete(id);
        open.reject(new Error("The page that provided this tool was closed."));
      }
      if (orphaned.length > 0) this.#waitingChanged();
      const writes: Promise<unknown>[] = [];
      if (hadTools)
        writes.push(this.#send(entry, "set_host_tools", { tools: merged(tools, toolName) }));
      if (hadSchemes) {
        writes.push(
          this.#send(entry, "set_host_uri_schemes", { schemes: merged(schemes, schemeName) }),
        );
      }
      for (const write of await Promise.allSettled(writes)) {
        if (write.status === "rejected") {
          this.#context.logger?.warn("chat_session.registrations_release_failed", {
            message: write.reason instanceof Error ? write.reason.message : String(write.reason),
          });
        }
      }
    });
  }

  /**
   * omp still has tools or URI schemes no open page gives: those of a page that closed as omp called one, or of a page of
   * the server before a restart, which could not take them back as it stopped. It is told the ones the pages give now,
   * so the agent stops calling the others; a write that fails is logged.
   */
  #dropLeftovers(entry: ChatEntry, kind: "tools" | "schemes"): Promise<void> {
    return this.#serializeRegistrations(entry, async () => {
      try {
        if (kind === "tools") {
          await this.#send(entry, "set_host_tools", { tools: merged(entry.hostTools, toolName) });
        } else {
          await this.#send(entry, "set_host_uri_schemes", {
            schemes: merged(entry.hostUriSchemes, schemeName),
          });
        }
      } catch (error) {
        this.#context.logger?.warn("chat_session.registrations_release_failed", {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });
  }

  /** A replaced process is told what the old one was: the app's registrations and the ask-dialog opt-in. */
  async #reapply(entry: ChatEntry): Promise<void> {
    await this.#serializeRegistrations(entry, async () => {
      if (entry.hostTools.size > 0) {
        await this.#send(entry, "set_host_tools", { tools: merged(entry.hostTools, toolName) });
      }
      if (entry.hostUriSchemes.size > 0) {
        await this.#send(entry, "set_host_uri_schemes", {
          schemes: merged(entry.hostUriSchemes, schemeName),
        });
      }
    });
    if (entry.askDialogOptedIn) await this.#send(entry, "set_ask_dialog", { enabled: true });
    if (entry.formDialogOptedIn && entry.methods.includes("set_form_dialog")) {
      await this.#send(entry, "set_form_dialog", { enabled: true });
    }
  }

  /** The entry a thread id names: its own, or the one it moved to by a session switch. */
  #entryOrUndefined(threadId: ThreadId): ChatEntry | undefined {
    const own = this.#entries.get(threadId);
    if (own !== undefined) return own;
    let current = threadId;
    const seen = new Set<ThreadId>();
    for (
      let next = this.#aliases.get(current);
      next !== undefined && !seen.has(current);
      next = this.#aliases.get(current)
    ) {
      seen.add(current);
      current = next;
    }
    return this.#entries.get(current);
  }

  /** The entry a thread id names; a chat whose process is stopping serves nothing. */
  #entry(threadId: ThreadId): ChatEntry {
    const entry = this.#entryOrUndefined(threadId);
    if (entry === undefined || this.#context.processRegistry.isStopping(entry.bootstrap.threadId)) {
      throw notFound(`The chat ${threadId} is not open`);
    }
    return entry;
  }

  /**
   * A request to a chat no host here serves. When another omp holds the chat, it is refused with the sentence that says
   * so: nothing is sent and no host starts on the file. Otherwise this returns, and `#entry` refuses as before.
   */
  async #refuseWhenHeldElsewhere(threadId: ThreadId, signal: AbortSignalLike): Promise<void> {
    const resolved = await this.#context.resolveThread(threadId, signal);
    if (resolved === undefined) return;
    if ((await this.#heldElsewhere(threadId, resolved.sessionFile)) !== "yes") return;
    const { heldWords } = this.#context.harnesses.of(resolved.sessionFile);
    throw new AppFailure({
      code: "conflict",
      message:
        heldWords === undefined
          ? "This chat is open outside the app, for example in a terminal, so your message was not sent. Close it there, then reload this page."
          : `Nothing was sent. ${heldWords}`,
      retryable: true,
    });
  }

  /**
   * What one connection gets of a chat event (the port's `shapeEvent`): what its client asked for in its hello
   * (`wants`), from the first event on, the replay's included. While another viewer has the chat's host send whole
   * messages (the Qt desktop app asks for them), a connection that asked for deltas gets each `message_update` cut to
   * its increment, as when every viewer asks for deltas: a whole message per streamed token is more than a slow link
   * carries (a long reply resent itself with every update, 18 MB in four minutes to a test device far away).
   */
  shapeEvent(
    connectionId: string,
    stream: StreamKey,
    payload: unknown,
    wants: ReadonlySet<string> = new Set(),
  ): unknown {
    if (wants.has("light-results")) {
      const light = lightResultForm(payload as ChatSessionEvent);
      if (light !== undefined) return light;
    }
    const slim = deltaForm(payload as ChatSessionEvent);
    if (slim === undefined) return payload;
    if (wants.has("message-deltas")) return slim;
    for (const entry of this.#entries.values())
      if (entry.stream === stream)
        return this.#preference(entry, connectionId).messageUpdates === "delta" ? slim : payload;
    return payload;
  }

  #preference(entry: ChatEntry, connectionId: string): Preference {
    return entry.preferences.get(connectionId) ?? { level: "off" };
  }

  /**
   * The viewers' preferences as one, told to the chat's host when they changed: the highest subagent level, and `full`
   * message updates when any viewer asks for them, else `delta`. With no viewer asking, the host's own default (`full`)
   * comes back.
   */
  #arbitrate(entry: ChatEntry): Promise<void> {
    const work = entry.arbitration.then(async () => {
      const preferences = [...entry.preferences.values()];
      const level = preferences.reduce<SubagentLevel>(
        (best, preference) =>
          LEVEL_RANK[preference.level] > LEVEL_RANK[best] ? preference.level : best,
        "off",
      );
      const messageUpdates: MessageUpdates | undefined = preferences.some(
        (preference) => preference.messageUpdates === "full",
      )
        ? "full"
        : preferences.some((preference) => preference.messageUpdates === "delta")
          ? "delta"
          : undefined;
      if (entry.appliedLevel !== level && this.#answers(entry, "set_subagent_subscription")) {
        await this.#send(entry, "set_subagent_subscription", { level });
        entry.appliedLevel = level;
      }
      if (messageUpdates !== entry.appliedMessageUpdates) {
        await this.#send(entry, "set_event_options", { messageUpdates: messageUpdates ?? "full" });
        entry.appliedMessageUpdates = messageUpdates;
      }
    });
    entry.arbitration = work.catch(() => undefined);
    return work;
  }

  /** An arbitration a viewer leaving starts: its failure is logged, not the leaving connection's. */
  async #arbitrateQuietly(entry: ChatEntry): Promise<void> {
    await this.#arbitrate(entry).catch((error: unknown) =>
      this.#log(entry)?.warn("chat_session.arbitration_failed", {
        message: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  /**
   * A `!` or `$` run, which omp reports only to its caller: every viewer hears it start and end, and the process is held
   * while it runs. A viewer giving up does not end the run.
   */
  async #shellRun(
    entry: ChatEntry,
    method: "bash" | "python",
    params: ChatHostMethodMap["bash" | "python"]["params"],
  ): Promise<ShellRunResult> {
    const release = this.#context.processRegistry.holdCommand(entry.bootstrap.threadId);
    const startedAt = Date.now();
    const input = "command" in params ? params.command : params.code;
    this.#receive(entry, { kind: "shell", method, input, status: "running", startedAt });
    let result: ShellRunResult | undefined;
    try {
      result = await this.#send(entry, method, params as never);
      return result;
    } finally {
      this.#receive(entry, {
        kind: "shell",
        method,
        input,
        status: "ended",
        startedAt,
        ...(result === undefined ? {} : { result }),
      });
      release();
    }
  }

  #watchPayloads(entry: ChatEntry, listener: (payload: ChatSessionEvent) => void): () => void {
    entry.payloadListeners.add(listener);
    return () => entry.payloadListeners.delete(listener);
  }

  /**
   * A prompt for the A1 gateway. The host's answer says whether a result follows; the result is the `prompt_result` that
   * carries this request's own id. A host that ends meanwhile fails the run, and an aborted signal gives up the wait
   * while omp's run goes on.
   */
  #commandPrompt(
    entry: ChatEntry,
    text: string,
    signal: AbortSignalLike | undefined,
  ): CommandPromptFuture {
    let requestId: string | undefined;
    const result = Promise.withResolvers<PromptResultEvent>();
    void result.promise.catch(() => undefined);
    const stop = this.#watchPayloads(entry, (payload) => {
      if (
        payload.kind === "process" &&
        (payload.status === "exited" || payload.status === "error")
      ) {
        result.reject(
          new AppFailure({
            code: "omp_exited",
            message: "The chat's program stopped before the command finished. Try again.",
            retryable: true,
          }),
        );
      } else if (
        payload.kind === "event" &&
        payload.event.type === "prompt_result" &&
        payload.event.requestId === requestId
      ) {
        result.resolve(payload.event);
      }
    });
    const onAbort = (): void => result.reject(cancelled("The command was canceled."));
    signal?.addEventListener("abort", onAbort, { once: true });
    entry.panelCommands += 1;
    const answered = (async () => {
      if (signal?.aborted === true) throw cancelled("The command was canceled.");
      await this.#ensureRunning(entry);
      const sent = entry.client.send("prompt", { text });
      requestId = sent.id;
      try {
        return await sent.answer;
      } catch (error) {
        throw requestFailure("prompt", error);
      }
    })();
    const admitted = answered.then((answer) => ({ agentInvoked: answer.resultFollows }));
    const outcome = answered
      .then(async (answer): Promise<CommandPromptOutcome> => {
        // A prompt omp handled where it stood (a built-in command, an extension's input hook) has no result to wait for.
        if (!answer.resultFollows) {
          return { agentInvoked: false, status: "completed", promptSettled: true };
        }
        const settled = await result.promise;
        return {
          agentInvoked: settled.agentInvoked,
          status: settled.status === "aborted" ? "aborted" : "completed",
          promptSettled: settled.agentInvoked ? settled.sessionSettled : true,
        };
      })
      .finally(() => {
        stop();
        entry.panelCommands -= 1;
        signal?.removeEventListener("abort", onAbort);
      });
    return withAdmission(outcome, admitted);
  }

  /**
   * After a session switch, the chat moves to omp's new id for it: the registry is rekeyed, viewers on the old id hear
   * the move, the stream carries on under the new id with its history, and the old id stays an alias. `same`: for the
   * person it is the chat they had.
   */
  async #refreshIdentity(entry: ChatEntry, same: boolean): Promise<void> {
    entry.queue = undefined;
    const identity = await this.#identity(entry);
    const current = entry.bootstrap.threadId;
    if (identity.threadId === current && identity.sessionFile === entry.bootstrap.sessionFile)
      return;
    const existing = this.#entries.get(identity.threadId);
    if (existing !== undefined && existing !== entry) {
      throw new AppFailure({
        code: "conflict",
        message: "The chat's program switched to a session that is already open in another chat.",
        retryable: false,
      });
    }
    // The registry's rekey can refuse; it runs first, so a refusal leaves the stream and the process as they were.
    this.#moveProcess(current, identity.threadId);
    this.#waiting?.keep(current, null);
    this.#usagePause?.move(current, identity.threadId);
    this.#usageResume?.move(current, identity.threadId);
    this.#signInResume?.move(current, identity.threadId);
    this.#context.usageShares?.move(current, identity.threadId);
    this.#context.said?.moved(current, identity.threadId, same);
    this.#context.persistent?.moved(current, identity.threadId);
    this.#context.wakeUps?.moved(current, identity.threadId);
    this.#context.helpers?.left(current);
    this.#publish(entry, {
      kind: "moved",
      threadId: identity.threadId,
      sessionFile: identity.sessionFile,
    });
    const stream = chatSessionEventStream(identity.threadId);
    this.#context.replay.moveStream(entry.stream, stream);
    this.#aliases.set(current, identity.threadId);
    this.#entries.delete(current);
    entry.bootstrap = {
      ...entry.bootstrap,
      threadId: identity.threadId,
      sessionFile: identity.sessionFile,
    };
    entry.stream = stream;
    this.#entries.set(identity.threadId, entry);
    this.#keepWaiting(entry);
  }

  /** Moves a process to the chat's own id; the registry refuses an id another process holds (a chat open elsewhere). */
  #moveProcess(from: ThreadId, to: ThreadId): void {
    try {
      this.#context.processRegistry.rekey(from, to);
    } catch (error) {
      if (error instanceof AppFailure && error.appError.code === "conflict")
        throw chatOpenElsewhere(error);
      throw error;
    }
  }

  /** `asks`: the app wants to hear whose chat it is; one that does not would refuse the answer. */
  #openResult(entry: ChatEntry, asks?: boolean): ChatOpenResult {
    const { threadId, sessionFile, harness } = entry.bootstrap;
    // One that another open is starting has not said its own yet. Told that it has none, a page showed no panel and no
    // menu of the chat until its next open.
    const starts = harness !== undefined && entry.methods.length === 0;
    const methods = starts
      ? this.#context.harnesses.named(harness)?.program.methods
      : entry.methods;
    return {
      threadId,
      sessionFile,
      methods: [...(methods ?? [])],
      ...(asks === true && harness !== undefined ? { harness } : {}),
    };
  }

  /** Whether a chat is open somewhere else, by a thorough look; `ownPid`: the program for it here, if one runs. */
  #heldElsewhere(
    id: ThreadId,
    file: SessionFilePath,
    ownPid?: number,
  ): ReturnType<Harness["heldElsewhere"]> {
    return this.#context.harnesses.of(file).heldElsewhere({ id, file }, { thorough: true, ownPid });
  }

  /**
   * Whether the chat's session file is on disk. Only a real miss (no such file or folder) says it is not: a file that
   * could not be looked at (too many open files, no permission) may well be there, and a chat is not told it is gone on
   * a doubt (omp then reads the file, or fails in its own words).
   */
  async #hasSessionFile(sessionFile: SessionFilePath): Promise<boolean> {
    if (this.#context.sessionFileExists) return this.#context.sessionFileExists(sessionFile);
    try {
      await stat(sessionFile);
      return true;
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
      return !(code === "ENOENT" || code === "ENOTDIR");
    }
  }
}

export interface ChatSessionPortRegistration {
  readonly port: typeof ChatSessionPort;
  readonly runtime: ChatSessionPortRuntime;
}

export function createChatSessionPortRuntime(context: A0PortContext): ChatSessionPortRegistration {
  return { port: ChatSessionPort, runtime: new ChatSessionPortRuntime(context) };
}
