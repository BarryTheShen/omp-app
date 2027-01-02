/**
 * The app-facing contract for a chat on the chat host (SDK plan H5.3, `reassessment/SDK-CHAT-HOST-PLAN.md`, "H5.3
 * design"): requests by the protocol's method names, and the host's events on the chat's stream.
 */
import { z } from "zod";
import {
  type ChatEvent,
  type ChatHostMethod,
  type ChatHostMethodMap,
  HostRequestSchema,
  isChatHostMethod,
  type ShellRunResult,
  type UiStatusEvent,
  type UiTitleEvent,
  type UiWidgetEvent,
} from "../../chat-host/protocol";
import type { PortCallOptions, PortClient, PortHandlers } from "../../core/envelope";
import { definePort, HarnessId, StreamKey, streamKey } from "../../core/envelope";
import { AppError } from "../../core/errors";
import { FolderPath, SessionFilePath, ThreadId } from "../../core/ids";
import { UsageActivityEntry, UsagePauseHold, UsagePauseReason } from "../A1/session-file-store";

export const ThreadRef = z.object({ threadId: ThreadId }).strict();
export type ThreadRef = z.infer<typeof ThreadRef>;

/** A chat model to open a chat with: its provider and model id, as omp names them (`provider/modelId`). */
export const ModelChoice = z
  .object({ provider: z.string().min(1), modelId: z.string().min(1) })
  .strict();
export type ModelChoice = z.infer<typeof ModelChoice>;

/** The answer names the chat's harness (`host.harnesses`); an app that does not ask would refuse the field. */
const harnesses = z.boolean().optional();

/** Open an existing thread, create a fresh thread, or resume the newest thread in a folder. */
export const OpenThreadArgs = z.union([
  z.strictObject({ threadId: ThreadId, model: ModelChoice.optional(), harnesses }),
  /** `harness`: whose chat it is to be (`WelcomeFrame.harnesses`); without it omp's. */
  z.strictObject({
    folderPath: FolderPath,
    start: z.enum(["new", "latest"]),
    harness: HarnessId.optional(),
    /**
     * A new chat the app opens for itself, to sign in to its program's providers from Settings: it stands in no list of
     * running chats, asks for nobody's attention, and ends as whoever opened it closes it.
     */
    apart: z.literal(true).optional(),
    harnesses,
  }),
]);
export type OpenThreadArgs = z.infer<typeof OpenThreadArgs>;

/**
 * The folder a page shows: the server keeps a new chat ready there, so the next "New chat" opens at once (#2760). A
 * server that does not keep new chats ready ignores it.
 */
export const PrepareNewChatArgs = z.strictObject({ folderPath: FolderPath });
export type PrepareNewChatArgs = z.infer<typeof PrepareNewChatArgs>;

/**
 * A chat's new title, as typed. omp trims it and turns control characters into spaces, so the title
 * the chat then shows can differ; the caller reads the saved title back from the chat's file.
 */
export const SessionRenameArgs = z.strictObject({
  threadId: ThreadId,
  name: z.string().min(1),
});
export type SessionRenameArgs = z.infer<typeof SessionRenameArgs>;

export const SubscribeArgs = z
  .object({
    threadId: ThreadId,
    /** Resume after this event sequence; omit for a fresh stream. */
    afterSeq: z.int().min(0).optional(),
  })
  .strict();
export type SubscribeArgs = z.infer<typeof SubscribeArgs>;

export const SubscribeResult = z.object({ stream: StreamKey }).strict();
export type SubscribeResult = z.infer<typeof SubscribeResult>;

const SubagentSubscriptionLevel = z.enum(["off", "progress", "events"]);

export const SetSubagentSubscriptionArgs = z
  .object({
    threadId: ThreadId,
    level: SubagentSubscriptionLevel,
  })
  .strict();
export type SetSubagentSubscriptionArgs = z.infer<typeof SetSubagentSubscriptionArgs>;

export const SetSubagentSubscriptionResult = z
  .object({ level: SubagentSubscriptionLevel })
  .strict();
export type SetSubagentSubscriptionResult = z.infer<typeof SetSubagentSubscriptionResult>;

/** The state of a chat's process, as the server reports it. */
export const ProcessStatus = z.enum(["starting", "ready", "running", "stopped", "exited", "error"]);
export type ProcessStatus = z.infer<typeof ProcessStatus>;

const MessageUpdates = z.enum(["full", "delta"]);

/**
 * One connection's choice of message updates. The chat's host gets the viewers' choices as one: `full` when any viewer
 * asks for it, else `delta`. omp's RPC event-type filter has no counterpart: the host sends every event, and one stream
 * serves every viewer, so a browser filters types itself.
 */
export const SetEventOptionsArgs = z.strictObject({
  threadId: ThreadId,
  messageUpdates: MessageUpdates,
});
export type SetEventOptionsArgs = z.infer<typeof SetEventOptionsArgs>;

/** What the chat's host was told; absent while it keeps its own default (`full`). */
export const SetEventOptionsResult = z.strictObject({ messageUpdates: MessageUpdates.optional() });
export type SetEventOptionsResult = z.infer<typeof SetEventOptionsResult>;

export const ChatOpenResult = z.strictObject({
  threadId: ThreadId,
  sessionFile: SessionFilePath,
  /** The methods this chat's host answers (`hello.methods`): what the chat can do, in place of the RPC probe. */
  methods: z.array(z.string()),
  /** Whose chat it is, for who asked (`OpenThreadArgs.harnesses`); left out for omp's. */
  harness: HarnessId.optional(),
});
export type ChatOpenResult = z.infer<typeof ChatOpenResult>;

/** The two methods that register the app's tools and URI schemes; each registration names its owner. */
const REGISTRATION_METHODS: ReadonlySet<string> = new Set([
  "set_host_tools",
  "set_host_uri_schemes",
]);

/**
 * A request by a chat host method's name. The server checks `params` against the method before the host sees them. A
 * host tool or URI scheme registration names its owner (`registrationOwner`): the server merges every owner's set.
 */
export const ChatRequestArgs = z
  .strictObject({
    threadId: ThreadId,
    method: z.string().refine(isChatHostMethod, "expected a chat host method"),
    params: z.unknown(),
    registrationOwner: z.string().min(1).optional(),
    /**
     * One message's id, the same for each time the client sends it (`host.send-once`): a link that died before the
     * answer came back leaves the client not knowing whether the message arrived, so it sends it again with the same
     * id, and the server takes it once and answers the repeat with the first one's answer.
     */
    sendId: z.string().min(8).max(80).optional(),
  })
  .refine(
    ({ method, registrationOwner }) =>
      REGISTRATION_METHODS.has(method) === (registrationOwner !== undefined),
    "registrationOwner must be present only for host tool and URI scheme registrations",
  );
export type ChatRequestArgs<M extends ChatHostMethod = ChatHostMethod> = {
  readonly threadId: ThreadId;
  readonly method: M;
  readonly params: ChatHostMethodMap[M]["params"];
  readonly registrationOwner?: string;
  readonly sendId?: string;
};

/** The browser's answer to a host request; the server checks it against the request's method first. */
export const AnswerHostRequestArgs = z.strictObject({
  threadId: ThreadId,
  id: z.string().min(1),
  answer: z.unknown(),
});
export type AnswerHostRequestArgs = z.infer<typeof AnswerHostRequestArgs>;

/** The host requests still waiting for an answer, each with the sequence of the event that asked it. */
export const OpenHostRequests = z.array(
  z.strictObject({ seq: z.int().min(1), request: HostRequestSchema }),
);
export type OpenHostRequests = z.infer<typeof OpenHostRequests>;

/** The UI state omp sends once and does not repeat: a status, a widget, the title. */
export type UiStateEvent = UiStatusEvent | UiWidgetEvent | UiTitleEvent;

const UI_STATE_TYPES: ReadonlySet<string> = new Set(["ui_status", "ui_widget", "ui_title"]);

/** Whether an event sets UI state that stays until omp replaces or clears it. */
export function isUiStateEvent(event: ChatEvent): event is UiStateEvent {
  return UI_STATE_TYPES.has(event.type);
}

/** The UI state a chat holds, each event with the sequence that set it, oldest first. */
export const UiState = z.array(
  z.strictObject({
    seq: z.int().min(1),
    event: z.custom<UiStateEvent>(
      (value) =>
        typeof value === "object" &&
        value !== null &&
        UI_STATE_TYPES.has(String((value as { type?: unknown }).type)),
      { message: "expected a status, widget or title" },
    ),
  }),
);
export type UiState = z.infer<typeof UiState>;

const ChatEventPayload = z.strictObject({
  kind: z.literal("event"),
  event: z.custom<ChatEvent>(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      typeof (value as { type?: unknown }).type === "string",
    { message: "expected a chat host event" },
  ),
});

const ChatProcessPayload = z.strictObject({
  kind: z.literal("process"),
  status: ProcessStatus,
  /** When this chat's process started (ms since the epoch): an entry written before it belongs to an earlier process. */
  startedAt: z.number().nonnegative().optional(),
  error: AppError.optional(),
});

/** A request the host waits on: answer it with `answer`. */
const HostRequestPayload = z.strictObject({
  kind: z.literal("host_request"),
  request: HostRequestSchema,
});

/**
 * A `!` (`bash`) or `$` (`python`) run, which omp reports only to its caller: published to every viewer of the chat
 * when it starts and when it ends, with omp's result (absent when the run failed).
 */
const ShellRunPayload = z.strictObject({
  kind: z.literal("shell"),
  method: z.enum(["bash", "python"]),
  /** The command or code, as the caller sent it. */
  input: z.string(),
  status: z.enum(["running", "ended"]),
  startedAt: z.number().nonnegative(),
  result: z
    .custom<ShellRunResult>((value) => typeof value === "object" && value !== null)
    .optional(),
});

/**
 * The chat moved to a new session (a new chat, a branch or a fork): its stream continues under the new id, and the old
 * id still names the chat.
 */
const MovedPayload = z.strictObject({
  kind: z.literal("moved"),
  threadId: ThreadId,
  sessionFile: SessionFilePath,
});

export const ChatSessionEvent = z.discriminatedUnion("kind", [
  ChatEventPayload,
  ChatProcessPayload,
  HostRequestPayload,
  ShellRunPayload,
  MovedPayload,
]);
export type ChatSessionEvent = z.infer<typeof ChatSessionEvent>;

/**
 * Pauses or resumes every chat the server runs (omp's pause gate in each, as `/pause`), or only the running chats listed;
 * ready spare chats are left out. `harness`: only that one's chats, as an omp update pauses omp's (a server from before
 * there were others refuses the field).
 */
export const PauseAllArgs = z.strictObject({
  paused: z.boolean(),
  threadIds: z.array(ThreadId).max(500).optional(),
  harness: HarnessId.optional(),
});
export type PauseAllArgs = z.infer<typeof PauseAllArgs>;
/** How many running chats took it (a chat whose omp started before pause existed does not). */
export const PauseAllResult = z.strictObject({ chats: z.int().min(0) });
export type PauseAllResult = z.infer<typeof PauseAllResult>;

/**
 * The hold an omp update puts on the app's own work while it moves the chats to the new omp: queued tasks wait, and so
 * do the app's continues after a usage limit. It is kept on disk, so it outlives the install's restart of the server,
 * and it ends by itself at `until`, so an update that stops part-way cannot leave the chats held.
 */
export const UpdateHoldState = z.strictObject({
  held: z.boolean(),
  reason: z.string().max(200).nullable(),
  /** When the hold began (epoch ms); null when there is none. */
  since: z.int().nullable(),
  /** When it ends by itself (epoch ms); null when there is none. */
  until: z.int().nullable(),
});
export type UpdateHoldState = z.infer<typeof UpdateHoldState>;

/** The longest an update hold lasts before it is set again: the update renews it at each step. */
export const UPDATE_HOLD_MOST_MINUTES = 240;

/** Holds (or holds longer, keeping when it began) or releases the update hold. */
export const SetUpdateHoldArgs = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("hold"),
    reason: z.string().min(1).max(200),
    minutes: z.int().min(1).max(UPDATE_HOLD_MOST_MINUTES),
  }),
  z.strictObject({ action: z.literal("release") }),
]);
export type SetUpdateHoldArgs = z.infer<typeof SetUpdateHoldArgs>;

/**
 * Each running omp chat's host, for an omp update's checks: the omp it was built from (null until its host has said), whether
 * it has settled and whether a reply runs now (each null when its host did not answer), whether it is paused, and
 * whether it moves to this server's omp once it settles. A chat that has not settled while no reply runs is kept busy by
 * a background job or a queued message, or has a prompt that is about to start: read it again to tell.
 */
export const ChatHostsResult = z.strictObject({
  chats: z
    .array(
      z.strictObject({
        threadId: ThreadId,
        ompVersion: z.string().max(64).nullable(),
        settled: z.boolean().nullable(),
        working: z.boolean().nullable(),
        paused: z.boolean(),
        movesWhenSettled: z.boolean(),
      }),
    )
    .max(500),
});
export type ChatHostsResult = z.infer<typeof ChatHostsResult>;

/** The usage pause's default limit: a marked chat pauses at 95% of its provider's 5-hour window (#2781). */
export const USAGE_PAUSE_DEFAULT_PERCENT = 95;
/**
 * Marks a chat to pause when its provider's 5-hour usage window reaches `percent`, or (`null`) unmarks it (#2781). Only
 * marked chats pause, each at its own limit; what the rule paused it resumes at the window's reset.
 */
export const SetUsagePauseArgs = z.strictObject({
  threadId: ThreadId,
  percent: z.int().min(1).max(100).nullable(),
});
export type SetUsagePauseArgs = z.infer<typeof SetUsagePauseArgs>;

/** A closed notice, by the numbers its events have on the chat's stream: the same words said again and again show once. */
export const CloseNoticeArgs = z.strictObject({
  threadId: ThreadId,
  seqs: z.array(z.number().int().positive()).min(1).max(256),
});
export type CloseNoticeArgs = z.infer<typeof CloseNoticeArgs>;

/** A time of day, `HH:MM` on a 24-hour clock, in the server's time zone. */
export const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export type ClockTime = z.infer<typeof ClockTime>;

/**
 * How a usage rule counts a provider with two or more accounts: by its fullest account's share of a window (the
 * default), or by all its accounts together, their shares added up over their number (1.02 of 2 used: 51 %).
 */
export const UsageRuleAccounts = z.enum(["fullest", "together"]);
export type UsageRuleAccounts = z.infer<typeof UsageRuleAccounts>;

/**
 * A usage rule (#2836): it pauses the chats it lists, at their next step as omp's `/pause`, while any of its conditions
 * holds, and continues them once none does. A condition left null is not used, and a rule has at least one:
 * - `fiveHourAt`, `weeklyAt`: the chat's provider's 5-hour or weekly window at or past this percent;
 * - `paceAt`: the 5-hour window, at its pace of the last hour, would end past this percent at its reset;
 * - `hours`: the clock between `from` and `to` (a `from` later than `to` runs past midnight).
 * `accounts` says how the windows count a provider's accounts (`UsageRuleAccounts`; absent: the fullest).
 * A chat paused by hand is left alone; one resumed by hand while held stays running until that condition next starts.
 */
export const UsageRule = z
  .strictObject({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(120),
    chats: z.array(ThreadId).max(500),
    fiveHourAt: z.int().min(1).max(100).nullable(),
    weeklyAt: z.int().min(1).max(100).nullable(),
    paceAt: z.int().min(1).max(100).nullable(),
    accounts: UsageRuleAccounts.optional(),
    hours: z
      .strictObject({ from: ClockTime, to: ClockTime })
      .refine((hours) => hours.from !== hours.to, "The start and end time must be different.")
      .nullable(),
    enabled: z.boolean(),
  })
  .refine(
    (rule) =>
      rule.fiveHourAt !== null ||
      rule.weeklyAt !== null ||
      rule.paceAt !== null ||
      rule.hours !== null,
    "Turn on at least one condition.",
  );
export type UsageRule = z.infer<typeof UsageRule>;

/** A chat a usage rule holds: why, and until when it is expected to (epoch ms; null when a reading will say). */
export const UsageRuleHeld = z.strictObject({
  id: ThreadId,
  reason: UsagePauseReason,
  until: z.int().nonnegative().nullable(),
});
export type UsageRuleHeld = z.infer<typeof UsageRuleHeld>;

/** The usage rules, each with the chats it holds now, and the time zone their hours are in. */
export const UsageRulesResult = z.strictObject({
  rules: z
    .array(z.strictObject({ rule: UsageRule, held: z.array(UsageRuleHeld).max(500) }))
    .max(200),
  timeZone: z.string().min(1).max(64),
});
export type UsageRulesResult = z.infer<typeof UsageRulesResult>;

/**
 * The held chats (#2836), each with its hold. They go on together once no condition holds them; until December 2026 they
 * did one at a time, three minutes apart, and `continuesAt` said when: it is null now.
 */
export const UsageQueueResult = z.strictObject({
  chats: z
    .array(
      z.strictObject({
        id: ThreadId,
        hold: UsagePauseHold,
        continuesAt: z.int().nonnegative().nullable(),
      }),
    )
    .max(500),
});
export type UsageQueueResult = z.infer<typeof UsageQueueResult>;

/** What the usage pause did, newest first: the last 200 things (#2836). */
export const UsageActivityResult = z.strictObject({
  entries: z.array(UsageActivityEntry).max(200),
});
export type UsageActivityResult = z.infer<typeof UsageActivityResult>;

/** An order for the held chats: apps from before they went on together still send one, which changes nothing. */
export const OrderUsageQueueArgs = z.strictObject({ threadIds: z.array(ThreadId).max(500) });
export type OrderUsageQueueArgs = z.infer<typeof OrderUsageQueueArgs>;

export const RemoveUsageRuleArgs = z.strictObject({ id: z.string().min(1).max(64) });
export type RemoveUsageRuleArgs = z.infer<typeof RemoveUsageRuleArgs>;

/** One chat's part of its provider's 5-hour window (#14): the window's use its spend made, its spend and its tokens there. */
export const UsageShareChat = z.strictObject({
  threadId: ThreadId,
  /** Percent of the window, as the window's own percent counts (the parts and `outside` add up to `used`). */
  share: z.number().min(0),
  /** What the chat spent in this window, in US dollars as omp prices it (also a subscription's requests). */
  cost: z.number().min(0),
  tokens: z.number().int().min(0),
});
export type UsageShareChat = z.infer<typeof UsageShareChat>;

/**
 * A provider's 5-hour window split among the chats that used it (#14), an estimate: the window's growth between two of
 * the server's readings goes to the chats by what each spent then; growth while no chat spent is outside the app (omp
 * in a terminal, other computers), as is the use before the server first read it (`since`, epoch ms). With two or more
 * accounts, `used` is theirs together: their shares added up over how many there are.
 */
export const UsageShareProvider = z.strictObject({
  providerId: z.string().min(1).max(128),
  used: z.number().min(0),
  resetsAt: z.int().nonnegative().nullable(),
  outside: z.number().min(0),
  since: z.int().nonnegative(),
  chats: z.array(UsageShareChat).max(500),
});
export type UsageShareProvider = z.infer<typeof UsageShareProvider>;

export const UsageSharesResult = z.strictObject({
  providers: z.array(UsageShareProvider).max(64),
});
export type UsageSharesResult = z.infer<typeof UsageSharesResult>;

/** Whose accounts' windows: another harness's that reads its own (`UsageLimitStore.others`), else omp's. */
export const UsageSharesArgs = z.strictObject({
  harness: z.string().min(1).max(64).optional(),
});
export type UsageSharesArgs = z.infer<typeof UsageSharesArgs>;

/**
 * The rule a hold of a chat's own budget names (#14): no usage rule has it, so a page that knows budgets says so, and an
 * older one reads it as a rule it no longer has.
 */
export const USAGE_BUDGET_HOLD_RULE = "@budget";

/**
 * A chat's own budget (#14): it pauses, as `/pause`, once its part of its provider's 5-hour window reaches `percent`, and
 * continues when the window resets; null removes it.
 */
export const SetUsageBudgetArgs = z.strictObject({
  threadId: ThreadId,
  percent: z.int().min(1).max(100).nullable(),
});
export type SetUsageBudgetArgs = z.infer<typeof SetUsageBudgetArgs>;

export const UsageBudgetsResult = z.strictObject({
  budgets: z
    .array(z.strictObject({ threadId: ThreadId, percent: z.int().min(1).max(100) }))
    .max(500),
});
export type UsageBudgetsResult = z.infer<typeof UsageBudgetsResult>;

/**
 * Who a usage rule pauses (#14): the chats it lists, or with `everyChat` every chat the server runs, those started later
 * too; `provider` keeps it to the chats running that provider's models (null: any provider).
 */
export const UsageRuleScope = z.strictObject({
  everyChat: z.boolean(),
  provider: z.string().min(1).max(128).nullable(),
});
export type UsageRuleScope = z.infer<typeof UsageRuleScope>;

/** Sets who a usage rule pauses (#14); a rule with no scope set pauses the chats it lists, on any provider. */
export const SetUsageRuleScopeArgs = z.strictObject({
  id: z.string().min(1).max(64),
  everyChat: z.boolean(),
  provider: z.string().min(1).max(128).nullable(),
});
export type SetUsageRuleScopeArgs = z.infer<typeof SetUsageRuleScopeArgs>;

/** The usage rules' scopes, by rule (#14): a rule left out pauses the chats it lists, on any provider. */
export const UsageRuleScopesResult = z.strictObject({
  scopes: z.array(SetUsageRuleScopeArgs).max(200),
});
export type UsageRuleScopesResult = z.infer<typeof UsageRuleScopesResult>;

/** Pauses or continues, by hand, every running chat whose model is the provider's (#14). */
export const PauseProviderArgs = z.strictObject({
  providerId: z.string().min(1).max(128),
  paused: z.boolean(),
  /** Of this harness's own accounts (`UsageLimitStore.others`), not of omp's. */
  harness: z.string().min(1).max(64).optional(),
});
export type PauseProviderArgs = z.infer<typeof PauseProviderArgs>;

/** The model each running chat answers with now (#15), from its omp: for the dashboard's chats. */
export const RunningModelsResult = z.strictObject({
  chats: z
    .array(
      z.strictObject({
        threadId: ThreadId,
        provider: z.string().min(1).max(128),
        model: z.string().min(1).max(256),
        name: z.string().max(256),
      }),
    )
    .max(500),
});
export type RunningModelsResult = z.infer<typeof RunningModelsResult>;

/** Chats a page lists as running before omp has written their file, and whose first message another page sent (#2825). */
export const FirstPromptsArgs = z.strictObject({ threadIds: z.array(ThreadId).max(100) });
export type FirstPromptsArgs = z.infer<typeof FirstPromptsArgs>;

/** Each chat's first message as this server sent it to omp, cut to 200 characters; a chat it holds none for is left out. */
export const FirstPromptsResult = z.array(z.strictObject({ threadId: ThreadId, text: z.string() }));
export type FirstPromptsResult = z.infer<typeof FirstPromptsResult>;

export const ChatSessionPort = definePort({
  name: "A0.chatSession",
  methods: {
    open: { args: OpenThreadArgs, result: ChatOpenResult },
    prepareNew: { args: PrepareNewChatArgs, result: z.null() },
    request: { args: ChatRequestArgs, result: z.unknown() },
    subscribe: { args: SubscribeArgs, result: SubscribeResult },
    restart: { args: ThreadRef, result: z.null() },
    close: { args: ThreadRef, result: z.null() },
    rename: { args: SessionRenameArgs, result: z.null() },
    answer: { args: AnswerHostRequestArgs, result: z.null() },
    openRequests: { args: ThreadRef, result: OpenHostRequests },
    uiState: { args: ThreadRef, result: UiState },
    setSubagentSubscription: {
      args: SetSubagentSubscriptionArgs,
      result: SetSubagentSubscriptionResult,
    },
    setEventOptions: { args: SetEventOptionsArgs, result: SetEventOptionsResult },
    /** Pauses or resumes every running chat, or the ones listed. */
    pauseAll: { args: PauseAllArgs, result: PauseAllResult },
    /** The omp update's hold on queued tasks and the app's continues. */
    updateHold: { args: z.strictObject({}), result: UpdateHoldState },
    /** Sets, renews or releases the omp update's hold. */
    setUpdateHold: { args: SetUpdateHoldArgs, result: UpdateHoldState },
    /** Each running chat's host: its omp, settled, a reply running, paused, and whether it moves to this server's omp. */
    chatHosts: { args: z.strictObject({}), result: ChatHostsResult },
    /** "Don't continue": the app does not continue the chat after its usage limit (#2781). */
    cancelContinue: { args: ThreadRef, result: z.null() },
    /** A command's words or omp's notice was closed: no page that opens the chat is brought it again. */
    closeNotice: { args: CloseNoticeArgs, result: z.null() },
    /** Marks a chat to pause at its own share of its provider's 5-hour limit, or unmarks it (#2781). */
    setUsagePause: { args: SetUsagePauseArgs, result: z.null() },
    /** The usage rules and the chats each holds (#2836). */
    usageRules: { args: z.strictObject({}), result: UsageRulesResult },
    /** Adds a usage rule, or replaces the one with its id; it is judged at once (#2836). */
    setUsageRule: { args: UsageRule, result: z.null() },
    /** Removes a usage rule: the chats it held continue, unless another rule holds them (#2836). */
    removeUsageRule: { args: RemoveUsageRuleArgs, result: z.null() },
    /** The held chats (#2836). */
    usageQueue: { args: z.strictObject({}), result: UsageQueueResult },
    /** Changes nothing any more (`OrderUsageQueueArgs`). */
    orderUsageQueue: { args: OrderUsageQueueArgs, result: z.null() },
    /** Continues a held chat now; the conditions that held it wait until they next start (#2836). */
    continueHeld: { args: ThreadRef, result: z.null() },
    /** Skips a held chat's continuing: it stays paused, and the rules let it be until it is resumed by hand (#2836). */
    skipHeld: { args: ThreadRef, result: z.null() },
    /** What the usage pause did, newest first (#2836). */
    usageActivity: { args: z.strictObject({}), result: UsageActivityResult },
    /** Each provider's 5-hour window split among the chats that used it, an estimate (#14). */
    usageShares: { args: UsageSharesArgs, result: UsageSharesResult },
    /** The chats' own budgets of their provider's 5-hour window (#14). */
    usageBudgets: { args: z.strictObject({}), result: UsageBudgetsResult },
    /** Sets or removes a chat's own budget; it is judged at once (#14). */
    setUsageBudget: { args: SetUsageBudgetArgs, result: z.null() },
    /** Who each usage rule pauses: its chats, or every chat, on any provider or one (#14). */
    usageRuleScopes: { args: z.strictObject({}), result: UsageRuleScopesResult },
    /** Sets who a usage rule pauses; its chats are judged at once (#14). */
    setUsageRuleScope: { args: SetUsageRuleScopeArgs, result: z.null() },
    /** Pauses or continues every running chat on one provider, by hand, as Pause all does for all (#14). */
    pauseProvider: { args: PauseProviderArgs, result: PauseAllResult },
    /** The model each running chat answers with now (#15). */
    runningModels: { args: z.strictObject({}), result: RunningModelsResult },
    /** The first messages of chats not yet written to a file, so every page names them as the page that sent them (#2825). */
    firstPrompts: { args: FirstPromptsArgs, result: FirstPromptsResult },
  },
  events: { event: { payload: ChatSessionEvent } },
});
export type ChatSessionPort = typeof ChatSessionPort;

export type ChatSessionRequest = <M extends ChatHostMethod>(
  args: ChatRequestArgs<M>,
  options?: PortCallOptions,
) => Promise<ChatHostMethodMap[M]["result"]>;

export type ChatSessionClient = Omit<PortClient<ChatSessionPort>, "request"> & {
  readonly request: ChatSessionRequest;
};

export type ChatSessionRequestHandler<Context> = <M extends ChatHostMethod>(
  args: ChatRequestArgs<M>,
  context: Context,
) => Promise<ChatHostMethodMap[M]["result"]>;

export type ChatSessionHandlers<Context> = Omit<
  PortHandlers<ChatSessionPort, Context>,
  "request"
> & {
  readonly request: ChatSessionRequestHandler<Context>;
};

/** The stream `ChatSessionPort.subscribe` names for one chat. */
export function chatSessionEventStream(threadId: ThreadId): StreamKey {
  return streamKey(ChatSessionPort.name, "event", threadId);
}
