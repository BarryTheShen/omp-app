import type { AssistantMessage, SessionEntry } from "@oh-my-pi/pi-wire";
import { noteStep } from "@omp-app/client";
import {
  asSentence,
  type ChatSessionEvent,
  type ProcessStatus,
  splitAppNotice,
  splitHostContext,
  type UiStateEvent,
  type UsagePauseHold,
} from "@omp-app/contracts";
import {
  type ChatEvent,
  type ChatHostImage,
  type ChatHostState,
  type GoalAnswer,
  type HostDialogRequest,
  type PlanModeStatus,
  type PromptResultEvent,
  type QueuedImages,
  type RoleModel,
  type SubagentSnapshot,
  signedOutOf,
  type UiOpenUrlEvent,
  type UiWidgetEvent,
} from "@omp-app/contracts/chat-host";
import { agentsInOrder, byStart } from "../agents/agentOrder";
import type { KnownAgent } from "../agents/endedAgent";
import { SAID_AFTER_MS } from "../late";
import { type ChatService, servicesWords } from "../shares/chatServices";
import type { ActiveTool, ConnectionPhase } from "../vendor/collab-web/lib/types";
import { stripAnsi } from "../vendor/collab-web/tool-render/util";
import {
  type ChatLeft,
  type CutReply,
  endsWithReply,
  lightAgents,
  lightReply,
  lightRows,
  type SaidBefore,
  saidLength,
  type WaitedBefore,
} from "./asLeft";
import { entryKey, FIRST, isChoice, isRetry, keyOfEntry, keyOfMessage } from "./rows";

/**
 * The newest of `entries` that fit `bytes` (at least one): what is kept for a chat's next open, which grows with each
 * window read `since` the last and would otherwise keep every entry the chat ever showed.
 */
export function keptTail(entries: readonly SessionEntry[], bytes: number): readonly SessionEntry[] {
  let used = 0;
  let from = entries.length;
  while (from > 0) {
    const size = JSON.stringify(entries[from - 1]).length;
    if (from < entries.length && used + size > bytes) break;
    used += size;
    from -= 1;
  }
  return entries.slice(from);
}

/**
 * A chat's usage pause (#2781 part 3): the share of its provider's 5-hour window it is marked to pause at (null when it
 * is not marked and a usage rule holds it, #2836), and the hold on it.
 */
export interface ChatUsagePause {
  readonly percent: number | null;
  readonly hold: UsagePauseHold | null;
}

function usagePauseKey(usagePause: ChatUsagePause | null): string {
  if (usagePause === null) return "";
  const { percent, hold } = usagePause;
  return hold === null
    ? `${percent}`
    : `${percent}:${hold.providerId}:${hold.until ?? "-"}:${hold.reason ?? ""}:${hold.rule ?? ""}`;
}

/** The chat's model, as the message box names it. */
export interface ChatModel {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
}

/**
 * Messages waiting in omp's two queues that can still be taken back (not yet sent into the reply), and the pictures each
 * carries (`images`, in the same order; empty lists for none).
 */
export interface ChatQueue {
  /**
   * Those the reply has taken, which nobody can take back any more. omp shows them in the chat as its next step begins: in
   * a paused chat that is once it goes on, and until then they would stand nowhere.
   */
  readonly taken: readonly SentMessage[];
  readonly steering: readonly string[];
  readonly followUp: readonly string[];
  readonly images: QueuedImages;
}

/** A message as it was sent: its text and pictures. */
export interface SentMessage {
  readonly text: string;
  readonly images: readonly ChatHostImage[];
}

/**
 * omp's copy of a message sent from here, with the pictures that stood there since Send: omp makes its own of them, and in
 * their place each was gone for a moment.
 */
function withPictures(copy: SessionMessage, own: readonly ChatHostImage[]): SessionMessage {
  const { content } = copy as { readonly content?: unknown };
  if (!Array.isArray(content)) return copy;
  const isPicture = (part: { readonly type: string }) => part.type === "image";
  if (own.length === 0 || content.filter(isPicture).length !== own.length) return copy;
  let at = 0;
  return {
    ...copy,
    content: content.map((part) => (isPicture(part) ? own[at++] : part)),
  } as SessionMessage;
}

/** The pictures of the messages shown, by their entries' keys. */
function picturesShown(entries: readonly SessionEntry[]): Map<string, readonly ChatHostImage[]> {
  const shown = new Map<string, readonly ChatHostImage[]>();
  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const { content } = entry.message as { readonly content?: unknown };
    const key = keyOfEntry(entry);
    if (key === null || !Array.isArray(content)) continue;
    const pictures = content.filter((part: { readonly type: string }) => part.type === "image");
    if (pictures.length > 0) shown.set(key, pictures);
  }
  return shown;
}

/** What was read from the file, its messages with the pictures they were shown with (`withPictures`). */
function asShown(
  read: readonly SessionEntry[],
  pictures: ReadonlyMap<string, readonly ChatHostImage[]>,
): readonly SessionEntry[] {
  if (pictures.size === 0) return read;
  return read.map((entry) => {
    const own = entry.type === "message" ? pictures.get(entryKey(entry)) : undefined;
    if (own === undefined || entry.type !== "message") return entry;
    const message = withPictures(entry.message as unknown as SessionMessage, own);
    return { ...entry, message } as unknown as SessionEntry;
  });
}

/** A message on its way into the reply that runs: the queue shows it until omp's own list has it. */
export interface GoingMessage extends SentMessage {
  readonly sendId: string;
  readonly queue: "steering" | "followUp";
  /** When it was sent from here (`addGoing`). */
  readonly at?: number;
  /** The server has it; omp's list follows in a moment. */
  readonly taken?: true;
  /** It was sent at this time by an earlier run of the app, and now again: the chat may have it. */
  readonly sentAt?: number;
  /** It begins a turn of its own (`goingBegins`), once the chat is open. */
  readonly begins?: true;
  /** Stop was pressed as it was on its way. */
  readonly stopped?: true;
  /** The file has one sent after it, and not this one, which Stop was meant for: it had no turn. */
  readonly passed?: true;
  /** One an earlier run of the app left there (`takeUp`), until omp's list is heard. */
  readonly before?: WaitedBefore;
  /** The line went down since it was sent, and what was told of it with the line. */
  readonly missed?: true;
}

/** What omp is doing, for the working row above the message box. */
export interface ChatActivity {
  readonly since: number;
  readonly label: string;
}

/**
 * `ChatStore.activityMark`: how often each point of the chat's state changed so far: turns that started or ended,
 * compactions that did, the queue, the model, its thinking level, the todo list, a pause.
 */
export interface ActivityMark {
  readonly turn: number;
  readonly compaction: number;
  readonly queue: number;
  readonly model: number;
  readonly thinking: number;
  readonly todos: number;
  readonly pause: number;
  readonly agents: number;
  /** The server said that it has a message sent from here. */
  readonly taken: number;
  /** omp said that it has nothing at work. */
  readonly rests: number;
}

/** A `!` or `$` run while omp runs it; once it ends, the transcript holds it with omp's result. */
export interface ChatShellRun {
  readonly method: "bash" | "python";
  readonly input: string;
  readonly startedAt: number;
  /** `!!` or `$$`: omp keeps the run out of the model's context (known for the runs this browser started). */
  readonly excludeFromContext: boolean;
}

/**
 * What one of omp's built-in commands printed (`/session`, `/usage`, …), or something that explains the chat itself (it
 * could not open, a part of it is missing, omp could not save it): a row of the transcript where it came, in this
 * browser only, as omp's TUI prints it, until dismissed.
 */
export interface ChatNotice {
  readonly id: number;
  readonly text: string;
  /**
   * The entry it came after (`entryKey`; `FIRST` before any), whose row it stays under as the chat goes on. Null: at the
   * end, for what the page says of the chat as it is now.
   */
  readonly after: string | null;
  /** `status`: one of omp's status lines, too long for a toast: a dim line in the chat, as omp's terminal shows it. */
  readonly level: "output" | "status" | "info" | "warning" | "error";
  /** The services this chat started that are shared by themselves (#2788), all in one row, the newest last. */
  readonly services?: readonly ChatService[];
  /** The chat could not open: the row offers Try again (`reopen`) or New chat (`new-chat`). */
  readonly action?: "reopen" | "new-chat";
  /** The numbers its events have on the chat's stream, one for each time it was said; none for the page's own. */
  readonly seqs?: readonly number[];
}

/**
 * One of omp's status lines (a model switched, a side answer ready, an action that failed): a toast above the message
 * box for a moment, as Tern draws it, one at a time, a new one replacing the one shown.
 */
export interface ChatToast {
  readonly id: number;
  readonly text: string;
  readonly tone: "success" | "info" | "warning" | "error";
}

/** After Ctrl+P: the roles it walks, in their order, and the one switched to; shown for a moment above the box. */
export interface RoleTrack {
  readonly order: readonly string[];
  readonly current: string;
  /** Tells one switch's track from the next one's. */
  readonly id: number;
}

/** The read of the next older window of the chat's file: none under way, under way, or failed. */
export type OlderLoad = "idle" | "loading" | "failed";

/** What a chat pane draws: the props of collab-web's transcript, plus the chat's own state. */
export interface ChatSnapshot {
  readonly entries: readonly SessionEntry[];
  /** The reply being written; null between replies. */
  readonly stream: AssistantMessage | null;
  readonly streamDone: boolean;
  /** The reply just failed, and nothing says yet whether it is tried again. */
  readonly failing: boolean;
  readonly activeTools: ReadonlyMap<string, ActiveTool>;
  /**
   * What a command left running in the background reported last, by the call that started it (omp's job frame,
   * `details.async`): the call's own card shows it, filling and settling with the job (#2800).
   */
  readonly jobs: ReadonlyMap<string, unknown>;
  /** From omp's `agent_start` to its `agent_end`, and on through one that it goes on from by itself (`continuing`). */
  readonly working: boolean;
  /**
   * omp ended a run that it starts again by itself (`agent_end` with `isTerminal: false`: a retry after an error, the
   * queued message, another agent's message), so the reply goes on; not a wait for background work, whose result begins
   * a reply of its own later. From that `agent_end` to the next `agent_start`, or until the retry gives up.
   */
  readonly continuing: boolean;
  /** When the chat's pause began (omp's pause gate holds its agents, `/pause`); null while it runs. */
  readonly pausedAt: number | null;
  /**
   * Messages sent while the chat is paused that its queue does not show: a chat host from before they waited there held
   * them unseen, so the paused row says they wait. Gone once the chat goes on, when omp shows them in the chat.
   */
  readonly held: readonly string[];
  /**
   * When the app continues this chat by itself after a usage limit stopped it (epoch ms, #2781), as the server says; null
   * when it will not. The failed request's row says when.
   */
  readonly continuesAt: number | null;
  /**
   * The chat's usage pause (#2781 part 3), as the server says: it pauses at `percent` of its provider's 5-hour window,
   * and `hold` is set while that rule holds it paused. null when the chat is not marked.
   */
  readonly usagePause: ChatUsagePause | null;
  readonly phase: ConnectionPhase;
  readonly process: ProcessStatus | null;
  /** How many messages the file held beyond those shown as the chat was opened; null until its newest ones are read. */
  readonly landed: number | null;
  /** Whether the session file holds entries older than the first one shown. */
  readonly hasOlder: boolean;
  /** The read of the next older window: under way, or failed (the transcript offers Try again). */
  readonly olderLoad: OlderLoad;
  readonly model: ChatModel | null;
  /** omp's thinking level for the chat; null when the model has none. */
  readonly thinkingLevel: string | null;
  readonly queue: ChatQueue;
  /** Stop was pressed and the reply, or the summary under way, has not ended yet. */
  readonly stopping: boolean;
  /** Messages of yours on their way into the reply that runs, before omp's queue has them. */
  readonly going: readonly GoingMessage[];
  /** Null while omp is idle. */
  readonly activity: ChatActivity | null;
  /** The dialogs omp waits on (approvals, questions), oldest first. */
  readonly requests: readonly HostDialogRequest[];
  readonly shell: ChatShellRun | null;
  readonly notices: readonly ChatNotice[];
  /** omp's latest status line while it shows; null otherwise. */
  readonly toast: ChatToast | null;
  /** The chat's subagents as its lists show them (`agentsInOrder`): those that run first, the latest on top. */
  readonly agents: readonly KnownAgent[];
  /** The ended ones that are not in `agents`, as only the newest were read; null before any were. */
  readonly agentsUnread: number | null;
  /** `agents` were read, or are the ones this device showed last: a chat that shows none has none. */
  readonly agentsKnown: boolean;
  /** omp's todo list, phase by phase; empty while the chat has none. */
  readonly todos: ChatHostState["todoPhases"];
  /** omp's plan mode for the chat; null until it is read. */
  readonly planMode: PlanModeStatus | null;
  /** A plan omp proposed for review, while plan mode is on and nothing was decided about it. */
  readonly proposal: PlanProposal | null;
  /** The chat's goal (goal mode); null without one. */
  readonly goal: GoalAnswer["goal"];
  /** The page a sign-in waits on (omp's `ui_open_url`), until the sign-in ends. */
  readonly signIn: SignInPage | null;
  /** The lines extensions show beside the message box (omp's `ctx.ui.setWidget`, #2842), in the order they were set. */
  readonly widgets: readonly ExtensionWidget[];
  /** The role whose model the chat runs (omp's `smol`, `default`, `slow`, …); null when none, or the server cannot tell. */
  readonly role: string | null;
  /** The roles Ctrl+P switches between, in its order, each with its model (`get_role_models`); empty when the server
   * cannot tell. The model menu lists them (#2838). */
  readonly roles: readonly RoleModel[];
  readonly roleTrack: RoleTrack | null;
}

/**
 * A sign-in's page to open: its address and omp's instructions. omp's short link to it (`launchUrl`) is left out: it is a
 * page of omp's own computer (`localhost`), which the device in use cannot open when that is another one.
 */
export type SignInPage = Omit<UiOpenUrlEvent, "type" | "launchUrl">;

/** An extension's lines (omp's widget), above or below the message box, without terminal colour codes. */
export interface ExtensionWidget {
  readonly key: string;
  readonly lines: readonly string[];
  readonly placement: "aboveEditor" | "belowEditor";
  /** The app whose lite view alone shows it (`setWidget(…, { host })`); every view shows one without. */
  readonly host?: string;
}

/**
 * The widgets after an extension set or cleared one, as omp's terminal keeps them (`setHookWidget`): a widget set again
 * goes to the end, above the box by default; no lines clear it.
 */
function withWidget(
  widgets: readonly ExtensionWidget[],
  event: UiWidgetEvent,
): readonly ExtensionWidget[] {
  const others = widgets.filter((widget) => widget.key !== event.widgetKey);
  if (event.widgetLines === undefined || event.widgetLines.length === 0) return others;
  return [
    ...others,
    {
      key: event.widgetKey,
      lines: event.widgetLines.map(stripAnsi),
      placement: event.widgetPlacement ?? "aboveEditor",
      ...(event.widgetHost !== undefined ? { host: event.widgetHost } : {}),
    },
  ];
}

/** What the working line says while the chat is summed up. */
export const COMPACTING = "Compacting the chat";
/** How long before the answer to a message its result may be heard, as both come at once. */
const RESULT_BESIDE_MS = 1_000;
/** The same as the line is back: the message is asked for again first. */
const LATE_RESULT_MS = 5_000;
/** The result of a message that a Stop ended before its turn. */
const STOPPED_UNBEGUN = { status: "aborted" } as const;
/** How far the clocks of this device and of the server may be apart. */
const CLOCKS_DIFFER_MS = 2 * 60_000;
/** The server's answer to a message goes ahead of the chat's own stream, whose word of the queue follows it. */
const GOING_STAYS_MS = 1_500;
/** How long a message stands above the box while omp prepares the turn it begins. */
const PREPARING_STAYS_MS = 15_000;

const NO_IMAGES: QueuedImages = { steering: [], followUp: [] };
const NO_QUEUE: ChatQueue = { taken: [], steering: [], followUp: [], images: NO_IMAGES };

const EMPTY: ChatSnapshot = {
  entries: [],
  stream: null,
  streamDone: false,
  failing: false,
  activeTools: new Map(),
  jobs: new Map(),
  working: false,
  continuing: false,
  pausedAt: null,
  held: [],
  continuesAt: null,
  usagePause: null,
  phase: "connecting",
  process: null,
  landed: null,
  hasOlder: false,
  olderLoad: "idle",
  model: null,
  thinkingLevel: null,
  queue: NO_QUEUE,
  going: [],
  stopping: false,
  activity: null,
  requests: [],
  shell: null,
  notices: [],
  toast: null,
  agents: [],
  agentsUnread: null,
  agentsKnown: false,
  todos: [],
  planMode: null,
  proposal: null,
  goal: null,
  signIn: null,
  widgets: [],
  role: null,
  roles: [],
  roleTrack: null,
};

/**
 * A transcript to draw that is not a live chat (a subagent's, `HelperView`): its entries, whether it runs, and
 * whether older entries are left to read (and the read of them).
 */
export function transcriptOnly(
  entries: readonly SessionEntry[],
  working: boolean,
  older: { readonly hasOlder: boolean; readonly olderLoad: OlderLoad },
): ChatSnapshot {
  return { ...EMPTY, entries, working, phase: "live", ...older };
}

/** How many messages of a window were not shown yet. */
function newMessages(shown: readonly SessionEntry[], window: readonly SessionEntry[]): number {
  const ids = new Set(shown.map((entry) => entry.id));
  return window.filter((entry) => entry.type === "message" && !ids.has(entry.id)).length;
}

/** omp's job frame: a backgrounded command's report on the call that started it, with the job's state (`details.async`). */
function isJobFrame(partialResult: unknown): boolean {
  const details = (partialResult as { readonly details?: unknown } | null | undefined)?.details;
  return (
    typeof details === "object" &&
    details !== null &&
    typeof (details as { readonly async?: unknown }).async === "object" &&
    (details as { readonly async?: unknown }).async !== null
  );
}

/** A plan omp proposed: its file and its name (the model's slug, as `approve_plan` takes it). */
export interface PlanProposal {
  readonly planFilePath: string;
  readonly title: string;
}

/** omp's plan-approval payload (`planApprovalDetails`, `event-controller.ts` at 19.1.1), when `value` is one. */
function approvalPayload(value: unknown): PlanProposal | null {
  const payload = value as
    | { readonly planFilePath?: unknown; readonly title?: unknown }
    | null
    | undefined;
  if (typeof payload?.planFilePath !== "string") return null;
  const title =
    typeof payload.title === "string" && payload.title.trim() !== ""
      ? payload.title.trim()
      : payload.planFilePath.replace(/^local:\/\//, "").replace(/(-plan)?\.md$/, "");
  return { planFilePath: payload.planFilePath, title };
}

/**
 * The plan in omp's answer to a proposal, if `toolName`'s result is one (omp's `proposeDispatchDetails`): a direct
 * `propose` call, or the last successful `propose` run inside a `bash` call (omp 19.1), judged by that run's own exit
 * and not the shell's. Chats from before 19.1 hold a `write` to `xd://propose` instead, whose name is what the model
 * wrote.
 */
function proposalOf(
  toolName: string,
  result: unknown,
  isError: boolean,
  args: unknown,
): PlanProposal | null {
  const details = (result as { readonly details?: Record<string, unknown> } | undefined)?.details;
  if (toolName === "propose") return isError ? null : approvalPayload(details);
  if (toolName === "bash") {
    const runs = Array.isArray(details?.toolCommands) ? details.toolCommands : [];
    for (const run of [...runs].reverse()) {
      const record = run as {
        readonly tool?: unknown;
        readonly mode?: unknown;
        readonly exitCode?: unknown;
      };
      if (record.tool === "propose" && record.mode === "execute" && record.exitCode === 0)
        return approvalPayload((run as { readonly inner?: unknown }).inner);
    }
    return null;
  }
  if (toolName !== "write" || isError) return null;
  const xdev = details?.xdev as
    | { readonly tool?: unknown; readonly inner?: { readonly planFilePath?: unknown } }
    | undefined;
  const planFilePath = xdev?.inner?.planFilePath;
  if (xdev?.tool !== "propose" || typeof planFilePath !== "string") return null;
  const written = (args as { readonly content?: unknown } | undefined)?.content;
  return approvalPayload({ planFilePath, title: written });
}

/** The arguments of the call `id` in the assistant messages before `before`, as the file holds them. */
function callArguments(entries: readonly SessionEntry[], before: number, id: string): unknown {
  for (let at = before - 1; at >= 0; at -= 1) {
    const entry = entries[at];
    if (entry?.type !== "message" || entry.message.role !== "assistant") continue;
    for (const block of entry.message.content)
      if (block.type === "toolCall" && block.id === id) return block.arguments;
  }
  return undefined;
}

/**
 * The plan proposed last in the chat's file that still waits for review (`proposalOf`), with no message of the person
 * after it. A page opened after the server restarted has no event of it, only the file.
 */
function waitingProposal(
  entries: readonly SessionEntry[],
): { readonly proposal: PlanProposal; readonly call: string } | null {
  for (let at = entries.length - 1; at >= 0; at -= 1) {
    const entry = entries[at];
    if (entry?.type !== "message") continue;
    const message = entry.message;
    if (message.role === "user" && !isNotice(messageText(message as unknown as SessionMessage)))
      return null;
    if (message.role !== "toolResult") continue;
    const proposal = proposalOf(
      message.toolName,
      { details: message.details },
      message.isError === true,
      callArguments(entries, at, message.toolCallId),
    );
    if (proposal !== null) return { proposal, call: message.toolCallId };
  }
  return null;
}

/** Whether the person said something in the chat's file after the plan that `call` proposed: that is their answer to it. */
function isAnswered(entries: readonly SessionEntry[], call: string): boolean {
  let isSaid = false;
  for (let at = entries.length - 1; at >= 0; at -= 1) {
    const entry = entries[at];
    if (entry?.type !== "message") continue;
    const { message } = entry;
    if (message.role === "toolResult" && message.toolCallId === call) return isSaid;
    isSaid ||=
      message.role === "user" && !isNotice(messageText(message as unknown as SessionMessage));
  }
  return false;
}

/**
 * What omp prints for `/retry`, which Retry sends. The work it starts shows by itself, or the failure's next try does: a
 * row for every press filled a chat whose sign-in had ended (Dec 24).
 */
const RETRYING = "Retrying the last failed turn.";

/**
 * A toast is a status line. A note longer than two lines' worth, or one on several lines (such as the list of tools an
 * MCP server brought), stays in the chat as a row instead, where it can be read in full and dismissed.
 */
const TOAST_MAX_CHARACTERS = 160;

/** omp's subagent lifecycle statuses, as its roster names them. */
const LIFECYCLE_STATUS = {
  started: "running",
  completed: "completed",
  failed: "failed",
  aborted: "aborted",
} as const satisfies Record<
  Extract<ChatEvent, { type: "subagent_lifecycle" }>["payload"]["status"],
  SubagentSnapshot["status"]
>;

type MessageUpdate = Extract<ChatEvent, { type: "message_update" }>;
type StreamDelta = Extract<MessageUpdate, { messageId: string }>["assistantMessageEvent"];
type ContentBlock = AssistantMessage["content"][number];

/** A window that took the newest rows off the screen (`ChatStore.onTailLost`). */
export interface TailLost {
  /** Rows shown before, newest first, that the new list has neither as themselves nor as the same message. */
  readonly lost: number;
  readonly before: number;
  readonly after: number;
  /** The window's own entries. */
  readonly window: number;
  /** Rows that came by events, kept after the window. */
  readonly liveKept: number;
}

/**
 * How many of the rows shown newest in `before` the list `after` lost: counted from the newest down to the first one
 * `after` still has (the same entry, or the same message under the file's id). The message shown since Send is left out:
 * it goes by itself once omp sends it back. None when `after` ends with something newer than all of them: the chat went
 * on past the copy shown, which its newest messages took the place of.
 */
function tailLost(
  before: readonly SessionEntry[],
  after: readonly SessionEntry[],
  pending: SessionEntry | undefined,
): number {
  const ids = new Set(after.map((entry) => entry.id));
  const keys = new Set(after.map(keyOfEntry).filter((key) => key !== null));
  let lost = 0;
  for (let index = before.length - 1; index >= 0; index -= 1) {
    const entry = before[index];
    if (entry === undefined || entry === pending) continue;
    const key = keyOfEntry(entry);
    if (ids.has(entry.id) || (key !== null && keys.has(key))) break;
    lost += 1;
  }
  const newest = (some: readonly SessionEntry[]): number =>
    some.reduce((latest, entry) => {
      if (entry === pending) return latest;
      return Math.max(latest, timeOf(entry) ?? 0, Date.parse(entry.timestamp) || 0);
    }, 0);
  return lost > 0 && newest(after) > newest(before) ? 0 : lost;
}

/** The start of the id of a message shown from its events, before the file's window holds it. */
const LIVE_ID = "live-";
/** That of a reply that was cut off: omp ended, or another run began. The file has it only if its end was just missed. */
const CUT_ID = `${LIVE_ID}cut-`;
/** That of a message that left omp's queue and stands there still (`#leftQueue`). */
const LEFT_ID = `${LIVE_ID}left-`;
/** For how long a device keeps one after it was seen last: the chat has gone on by then. */
const CUT_KEPT_MS = 60 * 60_000;
/** That of a `!` run: its time here is not the one omp gives its own copy. */
const LIVE_SHELL_ID = `${LIVE_ID}shell-`;

/** A message's time, as omp stamped it; the file has a notice as an entry of its own kind (`keyOfEntry`). */
function timeOf(entry: SessionEntry): number | undefined {
  if (entry.type === "custom_message") return Date.parse(entry.timestamp);
  if (entry.type !== "message") return undefined;
  return (entry.message as { readonly timestamp?: number }).timestamp;
}

/** Whether an entry is a reply that failed or was stopped: what Retry has omp write again. */
const wasCutShort = (entry: SessionEntry | undefined): boolean =>
  entry?.type === "message" &&
  entry.message.role === "assistant" &&
  (entry.message.stopReason === "error" || entry.message.stopReason === "aborted");
/**
 * When a reply was over: its message has the time it began, the file's entry is written at its end. (A server from before
 * leaves both out of a reply that says nothing.)
 */
const endOf = (entry: SessionEntry): number => {
  const { message } = entry as { readonly message?: { readonly completedAt?: number } };
  return message?.completedAt ?? (Date.parse(entry.timestamp) || (timeOf(entry) ?? 0));
};
/** Whether an entry is a `!` or `$` run. */
const isRun = (entry: SessionEntry): boolean => {
  const role: string = entry.type === "message" ? entry.message.role : "";
  return role === "bashExecution" || role === "pythonExecution";
};
/** Whether `entries` have omp's own copy of a run that began at `startedAt`. */
const haveRun = (
  entries: readonly SessionEntry[],
  run: { readonly role: string; readonly input: string; readonly output: string },
  startedAt: number,
): boolean =>
  entries.some((entry) => {
    if (entry.type !== "message") return false;
    const message = entry.message as unknown as Record<string, unknown>;
    return (
      message.role === run.role &&
      (run.role === "bashExecution" ? message.command : message.code) === run.input &&
      message.output === run.output &&
      typeof message.timestamp === "number" &&
      message.timestamp >= startedAt
    );
  });

/** Whether an entry is a message to omp: what a turn begins with. (A notice, `custom`, has a kind of its own in the file.) */
const isSaid = (entry: SessionEntry | undefined): boolean =>
  entry?.type === "custom_message" ||
  (entry?.type === "message" && /^(user|custom)$/.test(entry.message.role));

const isResult = (entry: SessionEntry): boolean =>
  entry.type === "message" && entry.message.role === "toolResult";

const isReply = (entry: SessionEntry): boolean =>
  entry.type === "message" && entry.message.role === "assistant";

/** Whether something was said after the reply `entry` before all its calls had their results: its turn ended with its omp. */
const wasLeft = (entry: SessionEntry, after: readonly SessionEntry[]): boolean => {
  if (entry.type !== "message" || entry.message.role !== "assistant") return false;
  const calls = entry.message.content.filter(({ type }) => type === "toolCall").length;
  const next = after.findIndex((each) => each.type === "message" && each.message.role === "user");
  return calls > 0 && next !== -1 && next < calls;
};

/** Whether a message with these words is one that the app or a program put into the chat: none of the person's own. */
const isNotice = (words: string): boolean => splitAppNotice(words) !== null;

/** The app's word that omp had ended and was started anew, which begins a turn. */
const isRestart = (entry: SessionEntry | undefined): boolean =>
  entry?.type === "message" &&
  entry.message.role === "user" &&
  splitAppNotice(messageText(entry.message))?.source === "restart";

/** A reply that failed is tried again in its own turn when no more than this lies between: the wait is part of the work. */
const TRY_WITHIN_MS = 10 * 60_000;

/**
 * When the turn that `entries` end in began: with the last message before its first reply. Of a turn that is longer than
 * they are, the time of the first of them; undefined when nothing came after the last reply that is over. `goesOnAt`:
 * when omp began what comes after them.
 */
function turnBegan(entries: readonly SessionEntry[], goesOnAt: number): number | undefined {
  // A `!` or `$` run is the person's own, whenever it ends.
  const said = entries.filter((entry) =>
    entry.type === "message" ? !isRun(entry) : entry.type === "custom_message",
  );
  // What comes after one that failed: the calls in it have their results from omp as it ends.
  const after = (at: number): SessionEntry | undefined =>
    said.find((entry, index) => index > at && !isResult(entry));
  // One that failed is tried again in the same turn. With a message after it, its turn had ended, and one tried again
  // hours later would count them all as work.
  const isTriedAgain = (entry: SessionEntry, next: SessionEntry | undefined): boolean =>
    wasCutShort(entry) &&
    !isSaid(next) &&
    ((next && timeOf(next)) ?? goesOnAt) - endOf(entry) <= TRY_WITHIN_MS;
  const over = said.findLastIndex((entry, at) =>
    isRestart(said[at + 1]) || endsWithReply([entry])
      ? !isTriedAgain(entry, after(at))
      : wasLeft(entry, said.slice(at + 1)),
  );
  const first = over === -1 ? said[0] : after(over);
  const turn = first === undefined ? [] : said.slice(said.indexOf(first));
  const reply = turn.findIndex(
    (entry) => entry.type === "message" && entry.message.role === "assistant",
  );
  // The newest of them, which is not always the last: one that waited in the queue may come in behind it.
  const at = turn
    .slice(0, reply === -1 ? undefined : Math.max(1, reply))
    .map((entry) => timeOf(entry) ?? Date.parse(entry.timestamp))
    .filter(Number.isFinite);
  if (at.length > 0) return Math.max(...at);
  return wasCutShort(said[over]) ? goesOnAt : undefined;
}

function scheduleFrame(callback: () => void): () => void {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(id);
  }
  const timer = setTimeout(callback, 16);
  return () => clearTimeout(timer);
}

/** The queue as omp reports it, the steering messages already sent into the reply apart. */
function queueOf(queue: {
  readonly steering: readonly string[];
  readonly followUp: readonly string[];
  readonly liveSteered: number;
  readonly images?: QueuedImages;
}): ChatQueue {
  if (queue.steering.length === 0 && queue.followUp.length === 0) return NO_QUEUE;
  const images = queue.images ?? NO_IMAGES;
  return {
    taken: queue.steering
      .slice(0, queue.liveSteered)
      .map((text, index) => ({ text, images: images.steering[index] ?? [] })),
    steering: queue.steering.slice(queue.liveSteered),
    followUp: queue.followUp,
    images: { steering: images.steering.slice(queue.liveSteered), followUp: images.followUp },
  };
}

/** omp may put it into words of its own: the next message that comes is taken for it. (A path is none.) */
const isCommand = (text: string): boolean => /^\s*\/[^\s/]+(?:\s|$)/.test(text);

/** The queue without the first message of these words, the one omp takes first. */
function withoutMessage(queue: ChatQueue, text: string): ChatQueue {
  const drop = <Each>(of: readonly Each[], at: number) => of.filter((_each, index) => index !== at);
  const taken = queue.taken.findIndex((message) => message.text === text);
  if (taken !== -1) return { ...queue, taken: drop(queue.taken, taken) };
  const name = queue.steering.includes(text) ? "steering" : "followUp";
  const at = queue[name].indexOf(text);
  if (at === -1) return queue;
  const images = { ...queue.images, [name]: drop(queue.images[name], at) };
  return { ...queue, [name]: drop(queue[name], at), images };
}

function withNotices(queue: ChatQueue, notices: readonly SentMessage[]): ChatQueue {
  if (notices.length === 0) return queue;
  // omp may name no pictures for a queue: a notice's stand at its own place all the same.
  const pictures = queue.followUp.map((_message, index) => queue.images.followUp[index] ?? []);
  return {
    ...queue,
    followUp: [...queue.followUp, ...notices.map(({ text }) => text)],
    images: {
      steering: queue.images.steering,
      followUp: [...pictures, ...notices.map(({ images }) => images)],
    },
  };
}

/** What the person picks for a chat: a model, a thinking level, a role, which names both, or plan mode on or off. */
export interface ChatChoice {
  readonly model?: ChatModel;
  readonly thinkingLevel?: string;
  readonly role?: string | null;
  readonly plans?: boolean;
}

/** A role's model, level and name, as they show from the press on it. */
export function roleChoice(role: RoleModel): ChatChoice {
  const { thinkingLevel } = role;
  return {
    model: { provider: role.provider, id: role.modelId, name: role.name },
    role: role.role,
    // A role that names none, or says to keep the chat's, leaves it as it is.
    ...(thinkingLevel === null || thinkingLevel === "inherit" ? {} : { thinkingLevel }),
  };
}

export function toChatModel(model: NonNullable<ChatHostState["model"]>): ChatModel {
  return { provider: model.provider, id: model.id, name: model.name };
}

/**
 * One chat's live state, read by React through `subscribe` and `getSnapshot` (`useSyncExternalStore`). Events apply at
 * once; streaming updates (`message_update`, `tool_execution_update`) publish at most once per animation frame, and
 * every other change publishes at once together with anything still pending.
 */
export class ChatStore {
  #snapshot: ChatSnapshot = EMPTY;
  readonly #listeners = new Set<() => void>();
  #cancelFrame: (() => void) | null = null;

  #entries: readonly SessionEntry[] = [];
  /** The message just sent, shown until omp sends it back (#2828), with what was sent; null when none waits. */
  #pending: { readonly entry: SessionEntry; readonly sent: SentMessage } | null = null;
  /** Whether the server has `#pending` (`sentTaken`): until then the chat says it is sending, not working. */
  #pendingTaken = true;
  /** A turn began since it is shown: the end of one that began before is not its own turn's. */
  #pendingBegan = false;
  /** Messages sent from here that stand only until the file is read (`#leavePending`). */
  #untilRead: readonly SessionEntry[] = [];
  /** A Stop was asked for here while it stood there. */
  #pendingStopped = false;
  /** News of the chat was lost, and its file is not read again yet. */
  #isBehind = false;
  /** When omp or the server began anew last. */
  #anewAt = 0;
  /** omp has come to rest since it is shown, and before the server's answer to it. */
  #pendingSettled = false;
  /** omp had it, and then nothing under way: its turn is over, or it never gets one. */
  #pendingOver = false;
  /** A turn's end was the last that was heard: its result comes next. */
  #justEnded = false;
  /** So was a result: those of the messages that were sent into the same turn come with it. */
  #moreResults = false;
  #pendingAt = 0;
  /** The newest entry of the file shown when it was sent: a copy of it in the file comes after this one. */
  #pendingAfter: string | null = null;
  /** The keys of all that was shown when it was sent: the same words said before, by an event only yet, are no copy of it. */
  #pendingBeside: ReadonlySet<string> = new Set();
  /** The last result told again at the open while it stands there: its own, or one of an earlier message. */
  #toldAgain: PromptResultEvent | null = null;
  /** It was told again as the chat was opened, or late, once the line was back, or as it happened. */
  #told: "again" | "late" | "now" = "now";
  #toldAt = 0;
  /** The last one that came with nothing on its way here. */
  #ofNone: { readonly result: PromptResultEvent; readonly at: number } | null = null;
  /** The ids of the rows an earlier run of the app left (`takeUp`), and its reply, until omp's own is as far. */
  #leftIds: ReadonlySet<string> = new Set();
  #leftStream: AssistantMessage | null = null;
  /** The window that lands was asked for with the chat at rest: the file has all there is. */
  #askedAtRest = false;
  /** It was asked for before the message shown since Send: it says nothing of that one. */
  #askedBefore = false;
  /** Stop was pressed and the reply, or the summary under way, has not ended yet. */
  #stopping = false;
  /** News was lost since then. */
  #stopMissed = false;
  #queueStays = false;
  /** What came back into the box by itself while a Stop is on its way, whose answer may hold it too. */
  #handedBack: string[] = [];
  #sayTimer: ReturnType<typeof setTimeout> | undefined;
  /** How often the server told something of the chat. */
  #heard = 0;
  /** What waits until it tells something. */
  #onHeard: (() => void)[] = [];
  #going: readonly GoingMessage[] = [];
  /** The message boxes that put a sent message back when Stop came before omp started its turn. */
  readonly #sendDropped = new Set<(sent: SentMessage) => void>();
  #keys = new Set<string>();
  /** Messages taken from events since the file's window was set that the window did not hold (no omp entry id yet). */
  #beyondWindow = false;
  #hasOlder = false;
  #olderLoad: OlderLoad = "idle";
  #stream: AssistantMessage | null = null;
  #streamDone = false;
  #failing = false;
  #activeTools: ReadonlyMap<string, ActiveTool> = new Map();
  #jobs: ReadonlyMap<string, unknown> = new Map();
  #working = false;
  #mark: ActivityMark = {
    turn: 0,
    compaction: 0,
    queue: 0,
    model: 0,
    thinking: 0,
    todos: 0,
    pause: 0,
    agents: 0,
    taken: 0,
    rests: 0,
  };
  #phase: ConnectionPhase = "connecting";
  #landed: number | null = null;
  #process: ProcessStatus | null = null;
  #model: ChatModel | null = null;
  #thinkingLevel: string | null = null;
  #queue: ChatQueue = NO_QUEUE;
  /** A message goes from the queue into the chat now: the queue without it, once omp has told of that (`#comesIn`). */
  #landing: { readonly queue: Parameters<typeof queueOf>[0] | null } | null = null;
  /** The words of all in omp's queue as it was heard last, also those it took into the reply. */
  #queued: readonly string[] = [];
  /**
   * The queue as the server tells it again at the open, until all of that is through: those before the last are over, and
   * what waited in them stands in the chat by now, which the file showed already.
   */
  #queueToldAgain: Parameters<typeof queueOf>[0] | null = null;
  /** An end of omp was told here. */
  #hasEndedOnce = false;
  /** omp was started anew, and no turn of it began yet: one that waits is given to it, and may begin that turn. */
  #isAnew = false;
  /** omp's queue was read or told since this store is. */
  #queueHeard = false;
  /** The line was lost since omp's queue was last heard: an omp started anew gives its first turn one of it untold. */
  #queueIsOld = false;
  /** Notices a Stop took out of omp's queue, until the next reply takes them: they still wait, so the queue shows them. */
  #waitingNotices: readonly SentMessage[] = [];
  /** `#queue` with them. */
  #shownQueue: ChatQueue = NO_QUEUE;
  /** A turn was heard to begin, or the chat was found in one; else it works for the message shown since Send alone. */
  #turnRuns = false;
  /** How many turns were heard to begin. */
  #turnsHeard = 0;
  #workingSince = 0;
  /** When the turn that runs was heard to begin, or the chat was found at work. */
  #begunAt = 0;
  /** The turn's start was heard here; else the chat was found at work, and its rows say since when (`#dateTurn`). */
  #sawTurnBegin = false;
  /** The clock counts from a message sent here, whose turn was not heard to begin yet. */
  #sinceSent = false;
  /** The line was down: what it brings until the view is taken back was sent meanwhile, and happened some time ago. */
  #hearsLate = false;
  #lineWentAt = 0;
  #compacting = false;
  /** When the summary was heard to begin, or found. */
  #compactingSince = 0;
  #pausedAt: number | null = null;
  #held: readonly string[] = [];
  #continuesAt: number | null = null;
  #usagePause: ChatUsagePause | null = null;
  #retry: { readonly attempt: number; readonly maxAttempts: number } | null = null;
  #continuing = false;
  #requests: readonly HostDialogRequest[] = [];
  #shell: ChatShellRun | null = null;
  /** Commands and code this browser sent with `!!` or `$$`, until omp starts them. */
  readonly #excluded = new Set<string>();
  #notices: readonly ChatNotice[] = [];
  #toast: ChatToast | null = null;
  /** Never reused, so a toast's timer can only end that toast. */
  #toastSeq = 0;
  #agents: ReadonlyMap<string, KnownAgent> = new Map();
  /** When each was heard of last (`ActivityMark.agents`). */
  readonly #agentHeard = new Map<string, number>();
  #agentList: readonly KnownAgent[] = [];
  #agentsUnread: number | null = null;
  #agentsKnown = false;
  #todos: ChatHostState["todoPhases"] = [];
  #planMode: PlanModeStatus | null = null;
  #proposal: PlanProposal | null = null;
  /** The call that proposed the plan shown, and the one approved or set aside here, which the file never brings back. */
  #proposalCall: string | null = null;
  #setAside: string | null = null;
  #goal: GoalAnswer["goal"] = null;
  #signIn: SignInPage | null = null;
  #widgets: readonly ExtensionWidget[] = [];
  #role: string | null = null;
  /** What was picked and omp has not answered yet, oldest first (`choose`). */
  #choices: readonly { readonly choice: ChatChoice; readonly answered: Promise<void> }[] = [];
  #roles: readonly RoleModel[] = EMPTY.roles;
  #roleTrack: RoleTrack | null = null;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getSnapshot = (): ChatSnapshot => this.#snapshot;

  /** The oldest entry shown that came from the session file, to read the next older window from. */
  get oldestId(): string | null {
    return this.#entries.find((entry) => this.#ofFile(entry))?.id ?? null;
  }

  /** The entries shown that came from the session file, oldest first. */
  get fileEntries(): readonly SessionEntry[] {
    return this.#entries.filter((entry) => this.#ofFile(entry));
  }

  /** Not by an event, and not the message shown since Send. */
  #ofFile(entry: SessionEntry): boolean {
    return entry !== this.#pending?.entry && !entry.id.startsWith(LIVE_ID);
  }

  /** Whether anything was said in the chat yet, a message still on its way aside. */
  get hasMessages(): boolean {
    return this.#entries.some(
      (entry) => entry !== this.#pending?.entry && entry.type === "message",
    );
  }

  /**
   * Whether a message is shown, said or on its way. Its rows do not say so: the file of a new chat whose first message
   * omp refused may have a line of its model, and nothing else.
   */
  get showsMessage(): boolean {
    return this.#snapshot.entries.some(({ type }) => type === "message");
  }

  /** Whether the result of the call `toolCallId` is among what is shown, from the file or by an event. */
  hasResult(toolCallId: string): boolean {
    return this.#entries.some(
      (entry) =>
        entry.type === "message" &&
        entry.message.role === "toolResult" &&
        entry.message.toolCallId === toolCallId,
    );
  }

  /** The newest entry shown from the session file: a window read `since` it brings only what the file has after it. */
  get newestFileId(): string | null {
    return this.fileEntries.at(-1)?.id ?? null;
  }

  /**
   * Hears a window that left out the rows shown newest before it: the chat's end went from the screen (the owner saw his
   * newest messages vanish after coming back to the app, 2026-12-22). A probe only; the rows are not put back.
   */
  onTailLost: ((lost: TailLost) => void) | null = null;
  /** Hears that the file held the message shown since Send: whether its reply still runs has to be asked. */
  onSentFound: (() => void) | null = null;

  /** Hears that the message shown since Send went without a copy: what is kept of the chat has it still. */
  onSentOver: (() => void) | null = null;

  /** Hears a message whose reply never began while no box is there to take its words back: its chat was left meanwhile. */
  onNoBox: ((sent: SentMessage) => void) | null = null;

  #readsAsked = 0;
  #readShown = 0;

  /**
   * A read of the file's end is asked. Its answer is shown only when what this returns says so: one that comes after the
   * answer to a read asked later holds less than is shown, and would take the newest messages off the screen.
   */
  windowAsked(): () => boolean {
    this.#readsAsked += 1;
    const asked = this.#readsAsked;
    const atRest = !this.#working;
    const pending = this.#pending;
    return () => {
      if (asked < this.#readShown) return false;
      this.#readShown = asked;
      this.#askedAtRest = atRest;
      this.#askedBefore = this.#pending !== pending;
      return true;
    };
  }

  /**
   * The file's entries after `after` (a window read `since` it), in place of what is shown after it: as `setWindow` with
   * the whole window, but only what is new came over the link. False when `after` is no longer shown (read it whole).
   */
  extendWindow(after: string, entries: readonly SessionEntry[]): boolean {
    const shown = this.fileEntries;
    const at = shown.findIndex((entry) => entry.id === after);
    if (at === -1) return false;
    this.setWindow([...shown.slice(0, at + 1), ...entries], this.#hasOlder, true);
    return true;
  }

  /**
   * Replaces the transcript with the newest window of the session file (or a branch's), oldest first. Older entries
   * shown already in front of its first entry stay in front of it: a window read again after a turn ended keeps what the
   * reader loaded above it, and nothing is read twice (#2768). The entries in front of a shown entry are its ancestors
   * in the file, so they stay true whichever branch is read.
   *
   * `keepLive`, for the newest window (not a branch's): messages that came by events, newer than every message the
   * window holds and not in it, stay after it. omp writes the file after its events: a turn's end read back at once, or a
   * new chat's file not written yet, would otherwise take a reply already shown off the screen until the next read. A
   * branch's changes nothing once the chat is shown going on from its end.
   */
  setWindow(entries: readonly SessionEntry[], hasOlder: boolean, keepLive = false): void {
    noteStep("newest messages landed", { n: entries.length });
    if (!keepLive && this.#goesOnFrom(entries.at(-1)?.id)) return;
    this.#entries = this.#entries.filter((entry) => !this.#untilRead.includes(entry));
    this.#untilRead = [];
    if (keepLive) {
      this.#waitsNoMore(entries, this.#goesOn(entries));
      this.#isBehind = false;
    }
    const cuts = this.#cuts();
    const unanswered = this.#unanswered(entries, hasOlder);
    if (unanswered !== null) this.#sentOver(unanswered);
    // (Another branch: its reply is not of this one.)
    if (!keepLive) this.#leftStream = null;
    if (!keepLive || this.#askedAtRest) this.#dropLeft();
    this.#askedAtRest = false;
    const before = this.#entries;
    const live = this.#liveAfter(entries).filter(
      ({ id }) => keepLive || this.#ofOtherBranch?.has(id) === false,
    );
    const first = entries[0]?.id;
    const at = first === undefined ? -1 : this.#entries.findIndex((entry) => entry.id === first);
    // (Not the message shown since Send, which is put in its place below: in a new chat the file may begin behind it.)
    const kept = this.#entries
      .slice(0, Math.max(at, 0))
      .filter((entry) => entry !== this.#pending?.entry);
    const ahead = at < 0 && keepLive && hasOlder ? this.#liveBefore(entries) : [];
    const pictures = picturesShown(this.#entries);
    const copy = this.#pendingCopy(entries);
    if (copy !== null) pictures.set(copy, this.#pending?.sent.images ?? []);
    this.#entries = [...kept, ...ahead, ...asShown(entries, pictures), ...live];
    this.#putCuts(cuts);
    // The message shown since Send stays below the window while no file holds it (omp writes it with its turn). Its turn
    // can be over before this page follows the chat (sent while the link was down, a page just loaded): the server then
    // sends no word of it, and the file's copy takes its place here.
    const inFile = copy !== null;
    if (inFile) {
      // Its turn began unheard: the file says when.
      if (!this.#pendingBegan) this.#sawTurnBegin = false;
      this.#dropPending();
    }
    this.#keys = new Set(this.#entries.map(keyOfEntry).filter((key) => key !== null));
    // (Its key is not among them: omp may stamp its copy with the same millisecond, and that one is to take its place.)
    const pending = this.#pending?.entry;
    if (pending !== undefined) this.#entries = this.#withPending(before, this.#entries, pending);
    if (this.onTailLost !== null) {
      const lost = tailLost(before, this.#entries, pending);
      if (lost > 0)
        this.onTailLost({
          lost,
          before: before.length,
          after: this.#entries.length,
          window: entries.length,
          liveKept: live.length,
        });
    }
    // Answered while the line was away.
    if (this.#proposalCall !== null && isAnswered(this.#entries, this.#proposalCall))
      this.clearProposal();
    // A plan waiting for review is in the file too, which a page opened after the server restarted has to go by.
    if (this.#proposal === null) {
      const waiting = waitingProposal(this.#entries);
      if (waiting !== null && waiting.call !== this.#setAside) {
        this.#proposal = waiting.proposal;
        this.#proposalCall = waiting.call;
      }
    }
    // What was printed while a chat's messages were still on their way came after them.
    if (before.length === 0 && this.#notices.some((notice) => notice.after === FIRST))
      this.#notices = this.#notices.map((notice) =>
        notice.after === FIRST ? { ...notice, after: this.#newest() } : notice,
      );
    this.#hasOlder = kept.length > 0 ? this.#hasOlder : hasOlder;
    if (keepLive) this.#landed ??= newMessages(before, entries);
    this.#dateTurn();
    // A window read again came over a working link: an older window that failed may be read again.
    if (this.#olderLoad === "failed") this.#olderLoad = "idle";
    this.#beyondWindow = live.length > 0;
    this.#dropWritten();
    // Its end was told to nobody, as omp ended with the server, and the file, which does not have it, has the chat at rest
    // or going on with what was said later.
    const cut = this.#shownStream();
    if (cut !== null) {
      const later = entries.filter((entry) => (timeOf(entry) ?? 0) > cut.timestamp);
      // (Further up than the window begins, the file may have it.)
      const isAbove = hasOlder && entries[0] !== undefined && entries.length === later.length;
      const isAnswered = later.some(isReply);
      if (isAnswered || (!isAbove && (!this.#working || later.some(isSaid)))) {
        this.#stream = null;
        this.#leftStream = null;
        // (Gone back since, on another device: what it answered is not of this branch.)
        const answered = before.findLast(
          (entry) => this.#isInFile(entry) && (timeOf(entry) ?? 0) <= cut.timestamp,
        );
        if (!isAbove && (answered === undefined || this.#keys.has(entryKey(answered))))
          this.#cutOff(cut);
      }
    }
    this.#dropFurtherUp();
    this.#publish();
    if (inFile) this.onSentFound?.();
    if (unanswered !== null) this.onSentOver?.();
  }

  /** `entries` with the message shown since Send after them, but ahead of what was chosen since then. */
  #withPending(
    before: readonly SessionEntry[],
    entries: readonly SessionEntry[],
    pending: SessionEntry,
  ): readonly SessionEntry[] {
    const above = new Set(before.slice(0, before.indexOf(pending)).map((entry) => entry.id));
    const at = entries.findLastIndex((entry) => !isChoice(entry) || above.has(entry.id)) + 1;
    return [...entries.slice(0, at), pending, ...entries.slice(at)];
  }

  /** The replies shown that were cut off, each with the key of the message it stands under. */
  #cuts(): readonly CutReply[] {
    return this.#entries.flatMap((entry, at) => {
      if (!entry.id.startsWith(CUT_ID)) return [];
      const above = this.#entries.slice(0, at).findLast((each) => this.#isInFile(each));
      return above === undefined ? [] : [{ entry, under: entryKey(above) }];
    });
  }

  /** A message the file has, or is about to have. */
  #isInFile(entry: SessionEntry): boolean {
    return (
      entry !== this.#pending?.entry &&
      !entry.id.startsWith(CUT_ID) &&
      keyOfEntry(entry) !== null &&
      !isRun(entry)
    );
  }

  /**
   * Puts the replies that were cut off where they were written, above what the chat was told then: no file has them, and
   * each went from under its reader's eyes as the file was read. Not one that the chat has in full, nor one whose place is
   * not shown or belongs to another reply.
   */
  #putCuts(cuts: readonly CutReply[]): void {
    for (const { entry, under } of cuts) {
      const key = keyOfEntry(entry);
      const others = this.#entries.filter((other) => other !== entry);
      if (others.some((other) => keyOfEntry(other) === key)) {
        this.#entries = others;
        continue;
      }
      const at = others.findIndex((other) => entryKey(other) === under);
      const next = others.slice(at + 1).find((other) => this.#isInFile(other));
      const isOver = next?.type === "message" && next.message.role === "assistant";
      this.#entries = others;
      if (at === -1 || isOver) continue;
      this.#entries = [...others.slice(0, at + 1), entry, ...others.slice(at + 1)];
      if (key !== null) this.#keys.add(key);
    }
  }

  /** The reply being written was cut off: it stands as far as it came, under what it answered. */
  #cutOff(reply: AssistantMessage): void {
    const key = keyOfMessage(reply);
    if (saidLength(reply) === 0 || key === null || this.#keys.has(key)) return;
    // By the time: what was said since may stand there already, read from the file.
    const above = this.#entries.findLast(
      (entry) =>
        this.#isInFile(entry) && (timeOf(entry) ?? Date.parse(entry.timestamp)) <= reply.timestamp,
    );
    if (above === undefined) return;
    const entry = {
      type: "message",
      id: `${CUT_ID}${reply.timestamp}`,
      parentId: above.id,
      timestamp: new Date(reply.timestamp).toISOString(),
      message: reply,
    } as unknown as SessionEntry;
    this.#putCuts([{ entry, under: entryKey(above) }]);
  }

  /** What looked cut off goes on, or is told in full: it makes way. */
  #dropCut(message: SessionMessage | AssistantMessage): void {
    const key = keyOfMessage(message);
    const cut = this.#entries.find(
      (entry) => entry.id.startsWith(CUT_ID) && keyOfEntry(entry) === key,
    );
    if (cut === undefined || key === null) return;
    this.#entries = this.#entries.filter((entry) => entry !== cut);
    this.#keys.delete(key);
  }

  /** What the chat shows beyond its file, for its next open on this device (`takeUp`); null when that is nothing. */
  get left(): ChatLeft | null {
    const after = this.newestFileId;
    const rows = this.#entries
      .slice(this.#entries.findLastIndex((entry) => this.#ofFile(entry)) + 1)
      .filter(
        (entry) =>
          entry !== this.#pending?.entry &&
          !entry.id.startsWith(LIVE_SHELL_ID) &&
          !entry.id.startsWith(CUT_ID),
      );
    const cuts = this.#cuts().filter(
      ({ entry }) => Date.now() - Date.parse(entry.timestamp) < CUT_KEPT_MS,
    );
    const begins =
      this.#pending === null ? this.#going.find((going) => going.begins === true) : undefined;
    // One the server does not have yet is kept to be sent, and shown by whoever sends it.
    const pending =
      this.#pending !== null && this.#pendingTaken
        ? {
            ...this.#pending.sent,
            at: this.#pendingAt,
            after: this.#pendingAfter,
            ...(this.#pendingStopped ? { stopped: true as const } : {}),
          }
        : begins === undefined
          ? null
          : {
              text: begins.text,
              images: begins.images,
              at: begins.sentAt ?? Date.now(),
              after,
              ...(begins.stopped === true ? { stopped: true as const } : {}),
            };
    const waits = (queue: GoingMessage["queue"], sent: SentMessage): WaitedBefore => ({
      at: Date.now(),
      after,
      ...sent,
      queue,
    });
    const { taken, steering, followUp, images } = this.#queue;
    const queue = [
      ...taken.map((sent) => waits("steering", sent)),
      ...steering.map((text, at) => waits("steering", { text, images: images.steering[at] ?? [] })),
      ...followUp.map((text, at) => waits("followUp", { text, images: images.followUp[at] ?? [] })),
      ...this.#going
        .filter((going) => going.taken && going !== begins)
        .map(({ queue, text, images, before, begins: isNext, stopped, at = Date.now() }) => ({
          ...(before ?? { ...waits(queue, { text, images }), at }),
          ...(isNext === true ? { begins: isNext } : {}),
          ...(stopped === true ? { stopped } : {}),
        })),
      ...this.#held.map((text) => waits("steering", { text, images: [] })),
    ];
    const stream = this.#shownStream();
    const working = this.#working && this.#pendingTaken;
    const planMode = this.#planMode?.enabled === true ? this.#planMode : null;
    if (
      rows.length + queue.length + cuts.length === 0 &&
      pending === null &&
      stream === null &&
      !working &&
      planMode === null &&
      this.#agentList.length === 0
    )
      return null;
    return {
      after,
      rows: lightRows(rows),
      pending,
      queue,
      stream: stream === null ? null : lightReply(stream),
      cuts,
      working,
      planMode,
      agents: lightAgents(this.#agentList, this.#agentsUnread ?? 0),
    };
  }

  /**
   * Shows the chat as an earlier run of the app left it (`left`). `entries`, the copy kept of its file, come first, then
   * the rows that came by events, the message shown since Send, the reply being written, and above the box what waited
   * for its end. Each goes as this run's own would: a row and the message once the file or an event has them, the reply
   * once omp's own is as far, what waited with omp's first word of its queue. What nothing took the place of goes with
   * the first read of the file asked for while the chat is at rest, or of another branch (`#dropLeft`). The marks around
   * the chat stand until the server says how it is with each. With no `left`, the chat showed nothing beyond its file.
   */
  takeUp(left: ChatLeft | null, entries: readonly SessionEntry[], hasOlder: boolean): void {
    this.#agentsKnown = true;
    if (left === null) {
      this.setWindow(entries, hasOlder);
      return;
    }
    this.#entries = left.rows;
    this.#keys = new Set(left.rows.map(entryKey));
    if (left.pending !== null) {
      const { text, images, at, after } = left.pending;
      const before = entries.slice(0, entries.findIndex((entry) => entry.id === after) + 1);
      this.#showPending({ text, images }, at, { at, after });
      this.#pendingBeside = new Set([...before, ...left.rows].map(entryKey));
    }
    this.#leftIds = new Set(this.#entries.map((entry) => entry.id));
    this.#leftStream = left.stream;
    this.#going = left.queue.map((before, index) => ({
      sendId: `${LIVE_ID}waits-${index}`,
      text: before.text,
      images: before.images,
      queue: before.queue,
      taken: true,
      before,
      ...(before.begins === true ? { begins: before.begins, sentAt: before.at } : {}),
    }));
    // Of a message without a copy only the chat's state says whether its turn is to come.
    if (left.working || left.pending !== null) this.#startWorking();
    this.#planMode = left.planMode;
    if (left.agents.known.length > 0) this.setAgents(left.agents.known, left.agents.unread);
    this.setWindow(entries, hasOlder, true);
    // Judged by the file, not by the copy: no box is there yet for its words.
    this.#pendingStopped = this.#pending !== null && left.pending?.stopped === true;
    this.#putCuts(left.cuts ?? []);
    // The copy was brought up to date since, and has the end of the reply.
    if (
      left.after !== this.newestFileId &&
      this.#entries.at(-1) === entries.at(-1) &&
      this.#shownStream() === null &&
      endsWithReply(entries)
    )
      this.#stopWorking();
    // What the file has beyond this is still to be read.
    this.#landed = null;
    this.#publish();
  }

  /**
   * A message that the file has and the chat did not show yet has left omp's queue, though nobody told of that: the line
   * was down, or the server ended. It stood in both until the chat's state was read.
   */
  #waitsNoMore(window: readonly SessionEntry[], known: ReadonlySet<string>): void {
    const newest = this.newestFileId;
    for (const entry of window.slice(window.findLastIndex(({ id }) => id === newest) + 1)) {
      if (entry.type !== "message" || entry.message.role !== "user") continue;
      const key = keyOfEntry(entry) ?? "";
      if (this.#keys.has(key) || known.has(key)) continue;
      const said = entry.message as unknown as SessionMessage;
      const text = messageText(said);
      if (this.#arrived(text) || this.#commandCame(said, true)) continue;
      this.#queue = withoutMessage(this.#queue, text);
      this.#shownQueue = withoutMessage(this.#shownQueue, text);
      // It was on its way from the queue into the chat as the line went: what omp has told of its queue since counts now.
      this.#comesIn();
    }
  }

  /** The chat went on by `entries` since an earlier run left it: what waited and is among them (the keys of these) waits no more. */
  #goesOn(entries: readonly SessionEntry[]): ReadonlySet<string> {
    const sentBefore = ({ before, text, sentAt }: GoingMessage) =>
      before ?? (sentAt === undefined ? null : { text, at: sentAt, after: null });
    if (this.#going.every((message) => sentBefore(message) === null)) return new Set();
    const pending = this.#pendingCopy(entries);
    const found = new Set(pending === null ? [] : [pending]);
    const all = this.#going;
    const others = all.filter((message) => {
      const before = sentBefore(message);
      // Each copy is one message's: the same words may be sent twice.
      const isShown = (key: string): boolean => this.#keys.has(key) || found.has(key);
      const copy = before === null ? null : this.#copyOf(entries, before, isShown);
      if (copy !== null) found.add(copy);
      return copy === null;
    });
    const last = all.findLastIndex((message) => !others.includes(message));
    this.#going = others.map((message) =>
      message.before?.stopped === true && all.indexOf(message) < last
        ? { ...message, passed: true }
        : message,
    );
    return found;
  }

  /** The file has all there is: a row an earlier run left and the file does not have, the chat does not have either. */
  #dropLeft(): void {
    if (this.#leftIds.size === 0) return;
    if (this.#pending !== null && this.#leftIds.has(this.#pending.entry.id)) this.#dropPending();
    this.#entries = this.#entries.filter(
      (entry) => !this.#leftIds.has(entry.id) || entry.id.startsWith(CUT_ID),
    );
    this.#leftIds = new Set();
  }

  /**
   * The reply being written. The server tells a running one from its start when the chat is opened: until that has come
   * as far as what stood there before, that stays, also while the replies before it are told.
   */
  #shownStream(): AssistantMessage | null {
    const left = this.#leftStream;
    if (left === null) {
      // Told again at the open up to its middle, while the file read beside has it whole.
      const own = this.#stream === null ? null : keyOfMessage(this.#stream);
      return own !== null && this.#keys.has(own) ? null : this.#stream;
    }
    const key = keyOfMessage(left);
    const over =
      (key !== null && this.#keys.has(key)) ||
      (this.#stream !== null &&
        (keyOfMessage(this.#stream) === key
          ? saidLength(this.#stream) >= saidLength(left)
          : this.#stream.timestamp > left.timestamp));
    if (!over) return left;
    this.#leftStream = null;
    return this.#stream;
  }

  /**
   * The reply being written goes once the file's entries hold it, or go on past it with omp idle: its end was sent while
   * the link was down, for longer than the server keeps events, and it stood under its whole copy as one still being
   * written.
   */
  #dropWritten(): void {
    const stream = this.#stream;
    if (stream === null) return;
    const key = keyOfMessage(stream);
    const isPast =
      this.#streamDone &&
      this.fileEntries.some((entry) => (timeOf(entry) ?? -Infinity) > stream.timestamp);
    if (!isPast && (key === null || !this.#keys.has(key))) return;
    this.#stream = null;
    if (isPast) this.#cutOff(stream);
  }

  /** The rows shown as the chat went back to an earlier message: what comes by events since is said from there. */
  #ofOtherBranch: ReadonlySet<string> | null = null;

  /** What stands below `end` has come since the chat went back to it. */
  #goesOnFrom(end: string | undefined): boolean {
    const other = this.#ofOtherBranch;
    const at = this.#entries.findLastIndex(({ id }) => id === end);
    if (other === null || at === -1) return false;
    const since = this.#entries.slice(at + 1).filter((entry) => entry !== this.#pending?.entry);
    return since.length > 0 && since.every(({ id }) => !other.has(id));
  }

  /** The chat goes on from another entry, whose window is read now; `shown`: the rows as omp stood there, if not now. */
  leavesBranch(shown = this.#entries): void {
    this.#ofOtherBranch = new Set(shown.map(({ id }) => id));
  }

  /** Whether any of these rows still stands here though the file has it behind `leaf`, where omp said it goes on. */
  showsPast(leaf: string | null, shown: readonly SessionEntry[]): boolean {
    const past = shown.slice(shown.findLastIndex(({ id }) => id === leaf) + 1);
    const ids = new Set(past.filter((entry) => this.#ofFile(entry)).map(({ id }) => id));
    return this.#entries.some(({ id }) => ids.has(id));
  }

  /**
   * The messages shown that came by events, not in `window` and none of its messages newer, oldest first. The
   * message shown since Send is not among them: it has its own place, below them.
   */
  #liveAfter(window: readonly SessionEntry[]): SessionEntry[] {
    const held = new Set(window.map(keyOfEntry).filter((key) => key !== null));
    // Of the messages: a run or a choice made since one was sent may be in the file before it.
    const newest = Math.max(
      -Infinity,
      ...window.map((entry) => (isRun(entry) ? -Infinity : (timeOf(entry) ?? -Infinity))),
    );
    const pending = this.#pending?.entry;
    const oldest = window.map((entry) => timeOf(entry) ?? -Infinity)[0] ?? -Infinity;
    // A run shows from its end as this device's clock has it, always a little later than omp's copy of it has. Of one
    // that ended while a reply was written there is no copy before the next message: it went with that reply's end, and
    // came back a turn later.
    const isUnfiledRun = (entry: SessionEntry): boolean => {
      const { role, command, code, output } = (entry as { message?: unknown }).message as Record<
        "role" | "command" | "code" | "output",
        string
      >;
      const startedAt = Number(entry.id.slice(LIVE_SHELL_ID.length));
      const run = { role, input: command ?? code, output };
      return (timeOf(entry) ?? -Infinity) >= oldest && !haveRun(window, run, startedAt);
    };
    // A message that waited in the queue has the time it was sent at, from before the reply it follows.
    const last = window.map(keyOfEntry).findLast((key) => key !== null);
    const behind = this.#entries.findLastIndex((entry) => keyOfEntry(entry) === last);
    return this.#entries.filter((entry, at) => {
      if (entry.id.startsWith(LIVE_SHELL_ID)) return isUnfiledRun(entry);
      if (entry.id.startsWith(CUT_ID)) return false;
      const key = keyOfEntry(entry);
      return (
        entry !== pending &&
        entry.id.startsWith(LIVE_ID) &&
        key !== null &&
        !held.has(key) &&
        ((timeOf(entry) ?? -Infinity) >= newest || (behind !== -1 && at > behind))
      );
    });
  }

  /**
   * The messages shown that came by events, in front of the window's first, which is one of them: a new chat's first turn
   * when it is longer than the window (one picture is). They stay until the older windows bring the file's copies of them:
   * a message with a picture was gone as its reply ended, and came back once the picture was read (2026-12-28).
   */
  #liveBefore(window: readonly SessionEntry[]): SessionEntry[] {
    const first = window.map(keyOfEntry).find((key) => key !== null);
    if (first === undefined) return [];
    const at = this.#entries.findIndex((entry) => keyOfEntry(entry) === first);
    const ahead = this.#entries.slice(0, Math.max(at, 0));
    return ahead.every((entry) => entry.id.startsWith(LIVE_ID)) ? ahead : [];
  }

  /**
   * Whether messages came in by events since the file's window was set that the window did not hold: they show without
   * omp's entry ids (which Edit needs) until the window is read again.
   */
  get beyondWindow(): boolean {
    return this.#beyondWindow;
  }

  /**
   * Adds an older window of the session file, read before entry `before`, in front of the transcript; the read of it has
   * ended. Whether it did: not when another entry is the oldest shown by now (the file read again after a long time away,
   * another branch), as the two would not join: after entry 49 came entry 400, with no sign of those between (2026-12-24).
   */
  prependWindow(before: string, older: readonly SessionEntry[], hasOlder: boolean): boolean {
    if (this.oldestId !== before) {
      this.setOlderLoad("idle");
      return false;
    }
    const shown = new Set(this.#entries.map((entry) => entry.id));
    // Each once: a part the phone kept may hold entries twice (two reads at once each added them, until Dec 23).
    const fresh = older.filter((entry) => {
      if (shown.has(entry.id)) return false;
      shown.add(entry.id);
      return true;
    });
    noteStep("older messages landed", { n: fresh.length });
    // Messages that came by events and stood in front of the file's (`#liveBefore`) go as its copies of them come.
    const from = this.#entries.findIndex((entry) => entry.id === before);
    let ahead = hasOlder ? this.#entries.slice(0, from) : [];
    if (ahead.length > 0) {
      const oldest = Math.min(Infinity, ...fresh.map((entry) => timeOf(entry) ?? Infinity));
      const held = new Set(fresh.map(keyOfEntry));
      ahead = ahead.filter(
        (entry) => !held.has(keyOfEntry(entry)) && (timeOf(entry) ?? Infinity) < oldest,
      );
    }
    for (const entry of fresh) {
      const key = keyOfEntry(entry);
      if (key !== null) this.#keys.add(key);
    }
    const read = asShown(fresh, picturesShown(this.#entries.slice(0, from)));
    this.#entries = [...ahead, ...read, ...this.#entries.slice(from)];
    this.#hasOlder = hasOlder;
    this.#olderLoad = "idle";
    this.#publish();
    return true;
  }

  /** The read of the next older window started, or failed. */
  setOlderLoad(state: OlderLoad): void {
    if (this.#olderLoad === state) return;
    this.#olderLoad = state;
    this.#publish();
  }

  setPhase(phase: ConnectionPhase): void {
    if (this.#phase === phase) return;
    if (this.#phase === "connecting" || phase !== "live") this.setLine(phase === "live");
    this.#phase = phase;
    const queue = this.#queueToldAgain;
    this.#queueToldAgain = null;
    if (queue !== null) this.#setQueue(queue);
    this.#dropWaited();
    if (phase === "live") this.#handBackPassed();
    this.#letBegin();
    // In a chat at work it goes as one sent from here does.
    if (phase === "live")
      for (const { before, sendId } of this.#going)
        if (before !== undefined) this.goingAnswered(sendId);
    this.#publish();
  }

  /**
   * Whether the line of the chat's events is up, and has brought what was missed. Another turn may be under way by the time
   * it is back.
   */
  setLine(isUp: boolean): void {
    if (!isUp && !this.#hearsLate) this.#lineWentAt = Date.now();
    this.#hearsLate = !isUp;
    if (isUp) return;
    this.#sawTurnBegin = false;
    this.#queueIsOld = true;
    this.#going = this.#going.map((going) => ({ ...going, missed: true }));
  }

  /** When the app continues this chat after its usage limit (#2781); null when it will not. */
  setContinuesAt(continuesAt: number | null): void {
    if (this.#continuesAt === continuesAt) return;
    this.#continuesAt = continuesAt;
    this.#publish();
  }

  /** The chat's usage pause as the server has it now (#2781 part 3); null when the chat is not marked. */
  setUsagePause(usagePause: ChatUsagePause | null): void {
    if (usagePauseKey(this.#usagePause) === usagePauseKey(usagePause)) return;
    this.#usagePause = usagePause;
    this.#publish();
  }

  /**
   * Counts what this store has taken of each point of the chat's state, apart. A state read is asked at one mark and
   * answers at a later one: a count that moved in between is newer than the read, on its own point only.
   */
  get activityMark(): ActivityMark {
    return this.#mark;
  }

  /** How many turns were heard to begin. */
  get turnsHeard(): number {
    return this.#turnsHeard;
  }

  #moved(what: keyof ActivityMark): number {
    this.#mark = { ...this.#mark, [what]: this.#mark[what] + 1 };
    return this.#mark[what];
  }

  /**
   * The chat's state as `get_state` read it: its model, thinking level, queue and (when given) todo list, whether omp
   * works and whether it compacts, for a page that opened in the middle of a turn or missed events in a reconnect. `asked`
   * is `activityMark` when the read was asked: a point that changed since is not taken from the read, which is older. A
   * message sent as the link came back stood in the queue already when that link's first read came, asked before it: the
   * queue read empty, and the message was nowhere until its turn came (68 s, Dec 22). Kept apart, a read asked before the
   * replay of a long turn still says omp works when the replay holds a compaction but not the turn's start (#2768).
   */
  setState(
    state: Pick<ChatHostState, "model" | "thinkingLevel" | "queuedMessages"> &
      Partial<
        Pick<
          ChatHostState,
          | "configuredThinkingLevel"
          | "todoPhases"
          | "isStreaming"
          | "isCompacting"
          | "isSettled"
          | "pausedAt"
        >
      >,
    asked: ActivityMark,
  ): void {
    this.#hears();
    // As it was before this read: its queue may take back the message shown since Send, which is no newer word on the turn.
    const mark = this.#mark;
    const same = (what: keyof ActivityMark): boolean => asked[what] === mark[what];
    if (same("model")) this.#model = state.model === undefined ? null : toChatModel(state.model);
    if (same("thinking"))
      this.#thinkingLevel = state.configuredThinkingLevel ?? state.thinkingLevel ?? null;
    if (same("queue")) this.#setQueue(state.queuedMessages);
    if (state.todoPhases !== undefined && same("todos")) this.#todos = state.todoPhases;
    if (same("pause")) {
      // A full read: no `pausedAt` is a chat that runs.
      this.#pausedAt = state.pausedAt ?? null;
      if (this.#pausedAt === null) this.#held = [];
    }
    if (same("turn")) {
      // (It also works by its state while it prepares a turn. A Stop ends that with the word that it rests, and no other.)
      if (state.isStreaming === true && same("rests")) {
        this.#turnRuns = true;
        // Stop was answered, which is with the end of the turn it was for: that end was not heard, and this is the next.
        if (!this.#queueStays) this.#stopping = false;
        this.#startWorking();
      }
      if (state.isStreaming === false) {
        // No reply is being written: a half one shown is what a lost link left of one that ended.
        this.#streamDone = true;
        this.#dropWritten();
        // A message still on its way begins a reply yet: the chat goes on saying so. So does one without a copy until
        // what the server tells again at the open is through: its copy or its result may be among it.
        const mayCome = this.#pending !== null && this.#phase === "connecting";
        if (this.#pendingTaken && !mayCome) this.#stopWorking();
        if (state.isSettled === true && this.#pendingTaken && same("taken"))
          this.#pendingOver = this.#pending !== null;
      }
      this.#dropFurtherUp();
    }
    if (same("compaction") && state.isCompacting !== undefined)
      this.#setCompacting(state.isCompacting);
    this.#publish();
  }

  /**
   * A Stop gave these messages back: they wait here no more, though the queue may never have had them on this page. Those
   * whose words are not back yet: omp may have said by itself that the one shown since Send gets no turn.
   */
  givenBack<Message extends { readonly text: string }>(
    messages: readonly Message[],
  ): readonly Message[] {
    const back = messages.map(({ text }) => text);
    // One on its way as well, whose own answer comes after this one: it stood in the chat as begun, and in the box.
    this.#going = this.#going.filter(({ text }) => !back.includes(text));
    const { text: pending } = this.#pending?.sent ?? {};
    if (pending !== undefined && back.includes(pending)) {
      this.#dropPending();
      this.#stopWaiting();
    }
    this.#held = this.#held.filter((text) => {
      const at = back.indexOf(text);
      if (at !== -1) back.splice(at, 1);
      return at === -1;
    });
    // What is kept of a chat left meanwhile has them still.
    if (messages.length > 0) this.onSentOver?.();
    this.#publish();
    const had = this.#handedBack;
    return messages.filter(({ text }) => {
      const at = had.indexOf(text);
      if (at !== -1) had.splice(at, 1);
      return at === -1;
    });
  }

  /** A message was sent while the chat is paused: it waits, and the paused row says so unless the queue shows it. */
  holdMessage(text: string, sendId?: string): void {
    if (this.#queued.includes(text)) return;
    // One that was on its way (`sendId`) is so no more, and stood there twice until omp's queue was heard. Is it there no
    // more, omp's queue or the chat has it.
    const going = this.#going.find((message) => message.sendId === sendId);
    if (sendId !== undefined && going === undefined) return;
    this.#going = this.#going.filter((message) => message !== going);
    this.#held = [...this.#held, text];
    this.#publish();
  }

  /** omp turned out to be in a turn this page did not see start: what is sent now steers it. */
  markWorking(): void {
    this.#moved("turn");
    this.#startWorking();
    this.#publish();
  }

  /**
   * omp admitted a message that starts a turn (#2828): it shows at once, and the chat works. omp may take seconds before
   * the turn starts (its first turn recalls memories: 4 s on a memory server's CPU), and only then sends the message back,
   * which takes this copy's place (`#dropPending`). A copy that is not done (`live-`) offers no Edit. `taken`: the
   * server has it already; one it has not says that it is sending, once that takes long (`sentTaken`). `at`: when it
   * was sent, for one of an earlier run of the app.
   */
  sendStarted(
    text: string,
    images: readonly ChatHostImage[],
    { taken = false, at = Date.now() }: { readonly taken?: boolean; readonly at?: number } = {},
  ): void {
    // What was told in an open chat until now is of earlier messages.
    if (!taken && this.#phase === "live") this.#toldAgain = null;
    this.#showPending({ text, images }, Date.now(), { at, after: this.newestFileId });
    this.#pendingTaken = taken;
    // Stopped before the server's answer to it: whose the result is, the file says.
    if (taken && this.#ofNone !== null && this.#ofNone.at >= at) {
      this.#toldAgain ??= this.#ofNone.result;
      this.#told = "now";
      this.#toldAt = this.#ofNone.at;
    }
    clearTimeout(this.#sayTimer);
    this.#sayTimer = setTimeout(() => {
      if (!this.#pendingTaken) this.#publish();
    }, SAID_AFTER_MS);
    this.#moved("turn");
    this.#sinceSent = !this.#working;
    this.#startWorking(true);
    this.#publish();
  }

  /** A message sent from here stands at the chat's end until its copy comes; `at` and `after`: when it was sent. */
  #showPending(sent: SentMessage, shownAt: number, when: Pick<SaidBefore, "at" | "after">): void {
    // One that Stop, or a result, said to have no turn while its copy was still looked for: its words are nowhere else.
    if (this.#pendingTaken && (this.#pendingStopped || this.#toldAgain?.status === "aborted"))
      this.#sentOver(STOPPED_UNBEGUN);
    this.#leavePending();
    const { text, images } = sent;
    const entry = {
      type: "message",
      id: `${LIVE_ID}pending-${shownAt}`,
      parentId: this.#entries.at(-1)?.id ?? null,
      timestamp: new Date(shownAt).toISOString(),
      message: {
        role: "user",
        content: images.length === 0 ? text : [{ type: "text", text }, ...images],
        timestamp: shownAt,
      },
    } as unknown as SessionEntry;
    this.#pending = { entry, sent };
    this.#pendingAfter = when.after;
    this.#pendingBeside = new Set(this.#keys);
    this.#pendingAt = when.at;
    this.#pendingBegan = false;
    this.#pendingStopped = false;
    this.#pendingSettled = false;
    this.#pendingOver = false;
    this.#entries = [...this.#entries, entry];
  }

  /** The file's copy of the message shown since Send, in a window: its words, after what was shown when it was sent. */
  #pendingCopy(window: readonly SessionEntry[]): string | null {
    if (this.#pending === null) return null;
    const { text } = this.#pending.sent;
    const sent = { text, at: this.#pendingAt, after: this.#pendingAfter };
    return this.#copyOf(window, sent, (key) => this.#pendingBeside.has(key));
  }

  /** The key of the chat's own copy of a message sent from here, in a window of the file; null without one. */
  #copyOf(
    window: readonly SessionEntry[],
    sent: Omit<SaidBefore, "images">,
    isOther: (key: string) => boolean,
  ): string | null {
    const after = window.findIndex((entry) => entry.id === sent.after);
    // Without that entry (nothing was shown yet, or it is older than the window) the message's time tells it from the
    // same words said before; the two clocks may differ a little.
    const since = after === -1 ? sent.at - CLOCKS_DIFFER_MS : Number.NEGATIVE_INFINITY;
    const isOne = isCommand(sent.text);
    const isIt = (words: string): boolean => (isOne ? !isNotice(words) : words === sent.text);
    const copy = window
      .slice(after + 1)
      .find(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "user" &&
          (timeOf(entry) ?? 0) >= since &&
          !isOther(entryKey(entry)) &&
          isIt(messageText(entry.message as unknown as SessionMessage)),
      );
    return copy === undefined ? null : entryKey(copy);
  }

  /**
   * Whether the chat's own messages hold one the person sent from `at` on, by its words as they were typed: what was open
   * beside them may be another thing now. The clocks may differ a little. The one shown since Send counts only when an
   * earlier run left it there (`takeUp`), where it has the time it was sent at. So does one that waits already, in what
   * that run left or in omp's queue.
   */
  showsSaid(text: string, at: number): boolean {
    const typed = splitHostContext(text).text;
    const isIt = (words: string): boolean => splitHostContext(words).text === typed;
    if (this.#queued.some(isIt) || this.#going.some((going) => going.before && isIt(going.text)))
      return true;
    return this.#entries.some(
      (entry) =>
        entry.type === "message" &&
        entry.message.role === "user" &&
        (entry === this.#pending?.entry
          ? timeOf(entry) === at
          : (timeOf(entry) ?? 0) >= at - CLOCKS_DIFFER_MS) &&
        isIt(messageText(entry.message as unknown as SessionMessage)),
    );
  }

  /**
   * Whether the chat has what an earlier run of the app sent at `at`. A command stands there in other words: the first
   * said since is taken for it.
   */
  hasSent(text: string, at: number): boolean {
    if (this.showsSaid(text, at)) return true;
    return (
      isCommand(text) &&
      this.#entries.some(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "user" &&
          entry !== this.#pending?.entry &&
          (timeOf(entry) ?? 0) >= at - CLOCKS_DIFFER_MS &&
          !isNotice(messageText(entry.message as unknown as SessionMessage)),
      )
    );
  }

  /**
   * The message shown since Send goes once all the chat shows was said later: its own copy is further up, in a part not
   * read yet. It stood under what came after it, its own long reply too, and a second time once the reader got to that
   * part. One sent just now stays while the chat works, whatever the two clocks say; so does one that may have got no
   * turn (`#unanswered`), which is known once all is through that the server tells again at the open.
   */
  #dropFurtherUp(): void {
    if (this.#pending === null || !this.#pendingTaken || !this.#hasOlder) return;
    if (this.#phase === "connecting" || (this.#toldAgain?.status ?? "completed") !== "completed")
      return;
    const since = this.#pendingAt + CLOCKS_DIFFER_MS;
    if (this.#working && Date.now() <= since) return;
    if ((this.#oldestShown() ?? 0) > since) this.#dropPending();
  }

  /** The message shown since it was sent goes: omp sent it back, or the turn it started is over or never came. */
  #dropPending(): void {
    const pending = this.#pending;
    if (pending === null) return;
    this.#pending = null;
    this.#pendingTaken = true;
    this.#toldAgain = null;
    clearTimeout(this.#sayTimer);
    this.#entries = this.#entries.filter((entry) => entry !== pending.entry);
  }

  /**
   * The next message's turn begins, and this one, which Stop was meant for, had none: an open chat has read the file and
   * hears all since in its order. (A command's turn may have come in other words.)
   */
  #wasPassed(sent: SentMessage | undefined): boolean {
    return (
      sent !== undefined &&
      this.#pendingStopped &&
      this.#phase === "live" &&
      !this.#hearsLate &&
      !this.#isBehind &&
      !isCommand(sent.text)
    );
  }

  /**
   * The chat goes on past the message shown since Send, whose own word was not heard. While the line is just back, the
   * file is read next and says where it stands: until then it stays where it is, rather than be gone and come again.
   */
  #leavePending(): void {
    const { entry } = this.#pending ?? {};
    const shown = this.#entries;
    const stays = this.#hearsLate && this.#pendingTaken;
    this.#dropPending();
    if (entry === undefined || !stays) return;
    this.#entries = shown;
    this.#untilRead = [...this.#untilRead, entry];
  }

  /**
   * The result of the message shown since Send, once a read of the file (`window`) has no copy of it and is of a chat at
   * rest, or of one that goes on without it: the last one told again at the open was its own, and it never got its turn.
   * Null where it says that it had one, where the window does not reach back to when it was sent, and while omp holds it
   * for later.
   */
  #unanswered(
    window: readonly SessionEntry[],
    hasOlder: boolean,
  ): Pick<PromptResultEvent, "status" | "error"> | null {
    if (this.#pending === null) return null;
    // At rest, or gone on with another one after the Stop that was meant for this.
    const isPast = (entry: SessionEntry): boolean =>
      isSaid(entry) && !isRestart(entry) && !this.#pendingBeside.has(entryKey(entry));
    const sentAfter = window.findIndex((entry) => entry.id === this.#pendingAfter);
    const isPassed = this.#pendingStopped && window.slice(sentAfter + 1).some(isPast);
    if ((!this.#askedAtRest || this.#askedBefore) && !isPassed) return null;
    // Its own result, which a pause since changes nothing of.
    const isTold = this.#toldAgain !== null && this.#told !== "again";
    // The server may have ended with the word of it, or a page that is gone had it: a Stop asked for here since says as
    // much, or that nothing runs a command twice, or that omp has nothing under way (unless others were said meanwhile, of
    // which one may be it in other words).
    const isLost =
      this.#pendingTaken &&
      (this.#pendingStopped ||
        (isCommand(this.#pending.sent.text) && this.#anewAt > this.#pendingAt) ||
        (this.#pendingOver && !window.slice(sentAfter + 1).some(isPast)));
    // (Of those told again the last is not its own, with another message said since.)
    const isOthers = isPassed && isLost && this.#told === "again";
    const told = (isOthers ? null : this.#toldAgain) ?? (isLost ? STOPPED_UNBEGUN : null);
    if (told === null || told.status === "completed") return null;
    if (
      (this.#pausedAt !== null && !isPassed && !isTold) ||
      this.#queued.includes(this.#pending.sent.text)
    )
      return null;
    if (hasOlder && !window.some((entry) => entry.id === this.#pendingAfter)) return null;
    return this.#pendingCopy(window) === null ? told : null;
  }

  /**
   * `result` came while the message shown at Send is still only ours: its turn never started. A command took it
   * (`agentInvoked` false), its setup failed, or Stop came before omp started the turn (`aborted` with no run: omp drops
   * the message and hands it back, as its own editor gets it again), and then it goes back to the box. A setup that failed
   * (`error`: no model yet, a provider refusing) says why, and the message goes back to the box too, so it is neither lost
   * nor shown as sent. A command whose turn failed had one: omp put it into words of its own, which were not known for it.
   */
  #sentOver({
    status,
    error,
    agentInvoked = false,
  }: Pick<PromptResultEvent, "status" | "error"> & { readonly agentInvoked?: boolean }): void {
    const pending = this.#pending;
    if (pending === null) return;
    this.#dropPending();
    this.#moved("turn");
    // A Stop was for this one, though another's turn runs by now.
    this.#stopping = false;
    this.#stopWaiting();
    if (status === "error" && agentInvoked && isCommand(pending.sent.text)) return;
    // Retry's turn was heard to begin, and ended with the server: no copy of it is ever in the file.
    if (this.#pendingBegan && isRetry(pending.sent.text)) return;
    if (status === "aborted" && this.#queueStays) this.#handedBack.push(pending.sent.text);
    if ((status === "aborted" || status === "error") && !this.handBack(pending.sent))
      this.onNoBox?.(pending.sent);
    if (status === "error" && error !== undefined)
      this.#notify(`Could not send the message. ${asSentence(error.message)}`, "error");
  }

  /** A result, or that omp is at rest, was told before the server's answer to the message shown since Send, or the news
   * was lost since it was sent (`at`): its turn may be over. */
  mayBeOver(at: number): boolean {
    if (this.#pending === null) return false;
    return this.#toldAgain !== null || this.#pendingSettled || this.#anewAt >= at;
  }

  /** The chat rests, and a message the server has stands there without a copy: the file says whether it has one. (Of one
   * still on its way the chat says that it works.) */
  get restsUnanswered(): boolean {
    return this.#pending !== null && !this.#working;
  }

  /** Stop was pressed (or did not get through): the chat says so until its reply ends. */
  setStopping(stopping: boolean): void {
    // (Pressed again with the first on its way, it is meant for what was sent since.)
    if (stopping) this.#going = this.#going.map((going) => ({ ...going, stopped: true }));
    if (this.#stopping === stopping || !(this.#working || this.#compacting)) return;
    this.#stopping = stopping;
    this.#stopMissed = false;
    this.#pendingStopped = stopping && this.#pending !== null;
    this.#publish();
  }

  /** The server has the message shown since Send. */
  sentTaken(): void {
    if (this.#pendingTaken) return;
    this.#pendingTaken = true;
    this.#moved("taken");
    if (this.#told !== "again" && this.#isOfEarlier(this.#pendingAt)) this.#toldAgain = null;
    this.#wasOver();
    this.#publish();
  }

  /** Its result came before the server's answer, which the line had lost: stopped by then, it gets no turn. */
  #wasOver(): void {
    const told = this.#toldAgain;
    if (told === null || told.status === "completed" || this.#told !== "late") return;
    this.#sentOver(told);
    this.#publish();
    this.onSentOver?.();
  }

  /** A message goes into the reply that runs: the queue shows it from Send on. */
  addGoing(message: GoingMessage): void {
    this.#going = [...this.#going, { at: Date.now(), ...message }];
    this.#publish();
  }

  /** The server took it, or did not (`failed`). Taken, it stays until omp's queue or the chat has it, a moment later. */
  goingAnswered(sendId: string, failed = false): void {
    const heard = this.#heard;
    const turns = this.#turnsHeard;
    const longest = Date.now() + PREPARING_STAYS_MS;
    const over = (): void => {
      const going = this.#going.find((message) => message.sendId === sendId);
      // (Of a chat that is closed, the next open of it goes by its file: `left`.)
      if (going === undefined || (this.#isClosed && !failed)) return;
      // The line stands still: the news of it is on its way, as is all else. It goes a while after the next that comes.
      if (!failed && this.#heard === heard) {
        this.#onHeard.push(over);
        return;
      }
      // The chat works, and no turn was heard to begin: omp may be preparing this one's, for some seconds at times.
      if (
        !failed &&
        going.begins &&
        this.#working &&
        this.#turnsHeard === turns &&
        Date.now() < longest
      ) {
        setTimeout(over, GOING_STAYS_MS);
        return;
      }
      this.#going = this.#going.filter((message) => message !== going);
      // Its own turn, stopped before it began, while the chat still showed the one before.
      if (going.begins && !this.#working && this.#phase === "live" && !this.handBack(going))
        this.onNoBox?.(going);
      this.#publish();
    };
    if (failed) {
      over();
      return;
    }
    this.#going = this.#going.map((message) =>
      message.sendId === sendId ? { ...message, taken: true } : message,
    );
    setTimeout(over, GOING_STAYS_MS);
  }

  /**
   * A message sent into a reply that was over by the time the server had it: it begins one of its own, and shows as any
   * that does. It left the queue's place a moment later, and stood nowhere until its turn came; stopped before that, its
   * words were lost. `at`: when it was sent.
   */
  goingBegins(sendId: string, at = 0): void {
    const going = this.#going.find((message) => message.sendId === sendId);
    if (going === undefined) return;
    this.#going = this.#going.map((message) =>
      message === going ? { ...going, begins: true } : message,
    );
    // Answered in an open chat, it had no result yet as that was opened.
    if ((this.#told === "again" || this.#isOfEarlier(at)) && this.#phase === "live")
      this.#toldAgain = null;
    this.#letBegin();
  }

  /** A result told a while before the server's answer to a message is of a turn before it: that answer waited for a
   * summary's end, say. So is one told late before the answer to a message sent (`at`) while the line was down: the
   * server had not heard of that one before, and tells no result ahead of its answer. */
  #isOfEarlier(at: number): boolean {
    if (this.#told === "late" && at > this.#lineWentAt) return true;
    const beside = this.#told === "late" ? LATE_RESULT_MS : RESULT_BESIDE_MS;
    return Date.now() - this.#toldAt > beside;
  }

  /**
   * A result of no turn that was heard to begin, while no message of ours stands at the chat's end for it: it is that of
   * the one the server took first of those that begin a turn (a command, which stands with the queue). Stopped, its words
   * go to the box now: a turn after it kept them from going there later.
   */
  #goingOver({ status }: Pick<PromptResultEvent, "status">): boolean {
    if (status !== "aborted" || this.#pending !== null || this.#working) return false;
    const going = this.#going.find(({ begins, taken }) => begins && taken);
    if (going === undefined) return false;
    this.#going = this.#going.filter((message) => message !== going);
    if (this.#queueStays) this.#handedBack.push(going.text);
    if (!this.handBack(going)) this.onNoBox?.(going);
    return true;
  }

  #handBackPassed(): void {
    for (const going of this.#going.filter(({ passed }) => passed)) {
      this.#going = this.#going.filter((message) => message !== going);
      if (!this.#queued.includes(going.text) && !this.handBack(going)) this.onNoBox?.(going);
    }
  }

  #letBegin(): void {
    // A chat that opens still hears what came before the server's answer.
    if (this.#working || this.#phase === "connecting") return;
    const going = this.#going.find(({ begins }) => begins);
    if (going === undefined) return;
    this.#going = this.#going.filter((message) => message !== going);
    this.sendStarted(going.text, going.images, { taken: true, at: going.sentAt ?? Date.now() });
    this.#pendingStopped = going.before?.stopped === true;
    this.#wasOver();
  }

  /**
   * The message stands in the chat, so the queue is without it. omp tells of the queue first: between the two the message
   * stood nowhere, for a moment, and until the line was back when it dropped there.
   */
  #comesIn(text?: string): void {
    const queue = this.#landing?.queue ?? null;
    this.#landing = null;
    if (queue !== null) this.#setQueue(queue);
    if (text === undefined) return;
    if (this.#queueIsOld) this.#queue = withoutMessage(this.#queue, text);
    // Nor does it stay there for a Stop under way.
    if (this.#queueIsOld || this.#queueStays)
      this.#shownQueue = withoutMessage(this.#shownQueue, text);
  }

  /** What waits in omp's queue now; a message that came there is on its way no more. */
  #setQueue(queue: Parameters<typeof queueOf>[0]): void {
    this.#landing = null;
    const was = this.#queue;
    this.#queue = queueOf(queue);
    if (!this.#queueStays || queue.steering.length + queue.followUp.length > 0)
      this.#shownQueue = withNotices(this.#queue, this.#waitingNotices);
    const before = [...this.#queued];
    this.#queued = [...queue.steering, ...queue.followUp];
    this.#queueHeard = true;
    this.#queueIsOld = false;
    this.#dropWaited();
    for (const [index, text] of this.#queued.entries()) {
      const at = before.indexOf(text);
      if (at !== -1) before.splice(at, 1);
      else if (this.#arrived(text)) continue;
      // Shown in the chat at Send, before this page knew that the chat is paused: it waits, and stood in both.
      else if (this.#pending?.sent.text === text) this.takeBackSent();
      else if (!isNotice(text))
        this.#commandWaits(index < queue.steering.length ? "steering" : "followUp");
    }
    // (A Stop on its way empties it, and has what waited stand there.)
    if ((this.#hearsLate || this.#isBehind) && !this.#queueStays) this.#leftQueue(was);
    // (Or it is about to begin a turn, which omp may prepare for some seconds. A paused chat begins none: another device
    // took it back.)
    else if (this.#isAnew && !this.#queueStays && this.#pausedAt === null)
      this.#leftQueue(was, PREPARING_STAYS_MS);
  }

  /**
   * What an earlier run left waiting goes with omp's first word of its queue. While the chat opens it stays until all is
   * read: the queue may be without it since the chat has it by now, which is read beside, and it stood nowhere between.
   * What may have begun a turn is in no queue: stopped before that turn, its words are in the chat's file neither.
   */
  #dropWaited(): void {
    if (this.#queueHeard && this.#phase !== "connecting")
      this.#going = this.#going.filter((going) => going.before === undefined || going.begins);
  }

  /**
   * Stop empties the queue into the message box, but omp tells of the empty queue some time before it hands the messages
   * over: they were nowhere meanwhile. While `stays`, they stand where they stood.
   */
  letQueueStay(stays: boolean): void {
    if (this.#queueStays === stays) return;
    this.#queueStays = stays;
    if (stays) this.#handedBack = [];
    if (stays) return;
    // The answer comes once the turn it was for is over: a chat still at work is in the next, if that end was among it.
    if (this.#stopMissed) this.#stopping = false;
    this.#shownQueue = withNotices(this.#queue, this.#waitingNotices);
    this.#publish();
  }

  /** omp has one message with these words: one of those on their way, as the same words may be sent twice. */
  #arrived(text: string): boolean {
    const held = this.#held.indexOf(text);
    if (held !== -1) this.#held = this.#held.filter((_text, index) => index !== held);
    const sent = this.#going.findIndex((going) => going.text === text);
    if (sent !== -1) this.#going = this.#going.filter((_going, index) => index !== sent);
    return held !== -1 || sent !== -1;
  }

  /**
   * A command stands with omp in words of omp's own: what comes to its queue, and is none of the others, is taken for the
   * likeliest of those on their way. The queue is told of ahead of the server's answer.
   */
  #commandWaits(queue: GoingMessage["queue"]): void {
    const isIt = this.#dropCommand(
      (going) => (going.taken ? 1 : 3) + (going.queue === queue ? 1 : 0),
    );
    // It was answered before the page knew of the queue, in a paused chat.
    const held = isIt ? -1 : this.#held.findIndex(isCommand);
    if (held !== -1) this.#held = this.#held.filter((_text, index) => index !== held);
  }

  /**
   * So is a message that comes into the chat, unless it is a notice or was said long before. What the file has, or is
   * told again (`isPast`), was said before the command was sent, unless the line went since, or an earlier run sent it.
   */
  #commandCame(said: SessionMessage, isPast: boolean): boolean {
    if (isNotice(messageText(said))) return false;
    return this.#dropCommand(({ taken, sentAt, before, missed, at = 0 }) => {
      const since = (sentAt ?? before?.at ?? at) - CLOCKS_DIFFER_MS;
      const isOlder = missed === true || sentAt !== undefined || before !== undefined;
      if ((said.timestamp ?? since) < since || (isPast && !isOlder)) return 0;
      return taken ? 2 : 1;
    });
  }

  /** Takes the likeliest command off those on their way; one it cannot be has 0. */
  #dropCommand(likely: (command: GoingMessage) => number): boolean {
    let most = 0;
    let it: GoingMessage | null = null;
    for (const going of this.#going) {
      const how = isCommand(going.text) ? likely(going) : 0;
      if (how > most) [most, it] = [how, going];
    }
    if (it !== null) this.#going = this.#going.filter((going) => going !== it);
    return it !== null;
  }

  /**
   * The line was down, and what waited in omp's queue then (`before`) waits there no more: it stands there until the file
   * has been read, which says where it went. It stood nowhere in between.
   */
  #leftQueue(before: ChatQueue, stays = GOING_STAYS_MS): void {
    const waits = [...this.#queued];
    const left = (text: string, image: readonly ChatHostImage[] = [], follows = false): void => {
      const at = waits.indexOf(text);
      if (at !== -1) {
        waits.splice(at, 1);
        return;
      }
      if (this.showsSaid(text, 0)) return;
      const sendId = `${LEFT_ID}${this.#heard}-${this.#going.length}`;
      const queue = follows ? "followUp" : "steering";
      this.#going = [...this.#going, { sendId, text, images: image, queue, taken: true }];
      setTimeout(() => {
        this.#going = this.#going.filter((going) => going.sendId !== sendId);
        this.#publish();
      }, stays);
    };
    for (const { text, images } of before.taken) left(text, images);
    before.steering.forEach((text, index) => {
      left(text, before.images.steering[index]);
    });
    before.followUp.forEach((text, index) => {
      left(text, before.images.followUp[index], true);
    });
  }

  /** The person took a waiting message back: it is in the box, and stands no longer where it waited (`#leftQueue`). */
  tookBack(text: string): void {
    const left = this.#going.find(
      (going) => going.text === text && going.sendId.startsWith(LEFT_ID),
    );
    if (left === undefined) return;
    this.#going = this.#going.filter((going) => going !== left);
    this.#publish();
  }

  /** The notices that wait here for the next reply. */
  setWaitingNotices(notices: readonly SentMessage[]): void {
    this.#waitingNotices = notices;
    this.#shownQueue = withNotices(this.#queue, notices);
    this.#publish();
  }

  /** A message that did not go is given to the box, with why; false when no box is there to take it. */
  giveBack(sent: SentMessage, why: string): boolean {
    if (!this.handBack(sent)) return false;
    this.#notify(`Could not send the message. ${asSentence(why)}`, "error");
    this.#publish();
    return true;
  }

  /** Gives a message to the box on the screen; false when none is there to take it. */
  handBack(sent: SentMessage): boolean {
    for (const listener of this.#sendDropped) listener(sent);
    return this.#sendDropped.size > 0;
  }

  /**
   * The message shown at Send goes again, and the chat stops working: shown before omp took it (a new chat still
   * starting), its send failed or started no reply. False when it is not shown any more: omp has it by now.
   */
  takeBackSent(): boolean {
    if (this.#pending === null) return false;
    this.#dropPending();
    this.#moved("turn");
    this.#stopWaiting();
    this.#publish();
    return true;
  }

  /** Hears a sent message whose turn never started because Stop came first, for the box; returns the stop. */
  onSendDropped(listener: (sent: SentMessage) => void): () => void {
    this.#sendDropped.add(listener);
    return () => this.#sendDropped.delete(listener);
  }

  /** `begins`: the turn begins now, and the chat was not found at work. */
  #startWorking(begins = false): void {
    if (this.#working) return;
    this.#working = true;
    this.#begunAt = Date.now();
    // What is said while the chat is summed up waits for that: the clock stays the summary's until it is through.
    if (!this.#compacting) this.#workingSince = this.#begunAt;
    this.#sawTurnBegin = begins;
    this.#dateTurn();
  }

  /** Whether the turn that begins now writes the chat's last reply again, which failed or was stopped. */
  get #triesAgain(): boolean {
    const pending = this.#pending;
    if (pending !== null && this.#pendingBegan && !isRetry(pending.sent.text)) return false;
    return wasCutShort(
      this.#entries.findLast(
        (entry) =>
          entry.type === "message" && !isRun(entry) && !isResult(entry) && entry !== pending?.entry,
      ),
    );
  }

  /** A chat found at work says since when it is, once what its file has is among its rows. */
  #dateTurn(): void {
    if (!this.#working || this.#sawTurnBegin || this.#landed === null) return;
    // One that waits for its own turn is no part of the one that runs, and Retry says nothing to omp.
    const pending = this.#pending;
    const isApart = pending !== null && (this.#turnRuns || isRetry(pending.sent.text));
    const began = turnBegan(
      isApart ? this.#entries.filter((entry) => entry !== pending.entry) : this.#entries,
      this.#stream?.timestamp ?? this.#begunAt,
    );
    if (began !== undefined) this.#workingSince = Math.min(began, Date.now());
  }

  /** The message shown since Send is over, and with it the working that it began: not that of a turn that runs. */
  #stopWaiting(): void {
    if (!this.#turnRuns) {
      this.#stopWorking();
      return;
    }
    if (!this.#sinceSent) return;
    // Sent before this page knew that the chat works: the turn that runs began earlier.
    this.#sinceSent = false;
    this.#sawTurnBegin = false;
    this.#dateTurn();
  }

  /**
   * omp has nothing at work or waiting. It said that it worked while it prepared a turn that was stopped before it began,
   * and nothing told of an end: the chat worked on for good.
   */
  #settles(): void {
    this.#moved("rests");
    this.#turnRuns = false;
    if (this.#pending === null) this.#stopWorking();
    else if (!this.#pendingTaken) this.#pendingSettled = true;
  }

  #stopWorking(): void {
    this.#endTurn();
    this.#working = false;
    // A summary that goes on without a turn has its own clock.
    if (this.#compacting) this.#workingSince = this.#compactingSince;
    this.#sinceSent = false;
    this.#stopping = false;
  }

  /** The turn is over. A message that waits for its own may still say that the chat works. */
  #endTurn(): void {
    this.#turnRuns = false;
    this.#failing = false;
    this.#activeTools = new Map();
    this.#retry = null;
    this.#continuing = false;
  }

  #setCompacting(compacting: boolean): void {
    if (compacting !== this.#compacting) {
      const now = Date.now();
      if (compacting) this.#compactingSince = now;
      const waits = this.#working && !this.#turnRuns;
      if (compacting ? !this.#working : waits) this.#workingSince = now;
    }
    // The Stop was for the summary, though a message waits for its end.
    if (!compacting && !this.#turnRuns) this.#stopping = false;
    this.#compacting = compacting;
    if (compacting) this.#failing = false;
  }

  /**
   * Shows what the person picked from the press on: the model, its thinking level, the role, plan mode. `answer` asks omp
   * and puts its word into the store; until then what omp tells waits under the choice, and one it refuses gives way to
   * what it said last. Before, the box kept the old model until omp had answered, twice there and back for a role on a
   * phone.
   */
  async choose(choice: ChatChoice, answer: () => Promise<void>): Promise<void> {
    const { model } = choice;
    // The role goes with the model: the old one never stands beside a new model.
    const chosen =
      model === undefined || choice.role !== undefined
        ? choice
        : {
            ...choice,
            role:
              this.#roles.find(
                ({ provider, modelId }) => provider === model.provider && modelId === model.id,
              )?.role ?? null,
          };
    const { promise: answered, resolve } = Promise.withResolvers<void>();
    const picked = { choice: chosen, answered };
    this.#choices = [...this.#choices, picked];
    this.#publish();
    try {
      await answer();
    } finally {
      this.#choices = this.#choices.filter((other) => other !== picked);
      this.#publish();
      resolve();
    }
  }

  /**
   * Settles once omp has answered all that was picked so far. omp starts a message as soon as it reads one, whatever it is
   * still setting: sent behind a pick, it ran on the model of before, or without plan mode.
   */
  async chosen(): Promise<void> {
    await Promise.all(this.#choices.map(({ answered }) => answered));
  }

  setModel(model: ChatModel): void {
    this.#model = model;
    this.#moved("model");
    this.#publish();
  }

  setThinkingLevel(level: string | null): void {
    this.#thinkingLevel = level;
    this.#moved("thinking");
    this.#publish();
  }

  /** The live model's role and the roles Ctrl+P switches between, as omp reports them (`get_role_models`). */
  setRole(role: string | null, roles: readonly RoleModel[]): void {
    this.#role = role;
    this.#roles = roles;
    this.#publish();
  }

  /**
   * After Ctrl+P: the role switched to, its model and the thinking level it names (null keeps the level), all at once,
   * and the roles in order with that one marked until `hideRoleTrack` with its id. The model is not left to omp's later
   * report, so the chip never names the new role with the old model.
   */
  switchRole(
    order: readonly string[],
    role: string,
    model: ChatModel,
    thinkingLevel: string | null,
  ): void {
    this.#role = role;
    this.#model = model;
    this.#moved("model");
    if (thinkingLevel !== null) {
      this.#thinkingLevel = thinkingLevel;
      this.#moved("thinking");
    }
    if (order.length > 0)
      this.#roleTrack = { order, current: role, id: (this.#roleTrack?.id ?? 0) + 1 };
    this.#publish();
  }

  hideRoleTrack(id: number): void {
    if (this.#roleTrack?.id !== id) return;
    this.#roleTrack = null;
    this.#publish();
  }

  setPlanMode(status: PlanModeStatus): void {
    this.#planMode = status;
    this.#publish();
  }

  /** The proposal was approved, or the person keeps planning: the review goes. */
  clearProposal(): void {
    this.#setAside = this.#proposalCall;
    this.#proposal = null;
    this.#proposalCall = null;
    this.#publish();
  }

  setGoal(goal: GoalAnswer["goal"]): void {
    this.#goal = goal;
    this.#publish();
  }

  /** The sign-in ended (signed in, refused or failed): its page is not shown any more. */
  clearSignIn(): void {
    this.#signIn = null;
    this.#publish();
  }

  /**
   * omp's roster as `get_subagents` read it, with the ended ones that were read and how many were not (`unread`); the
   * lifecycle and progress events keep it current from then on. What was heard of one since they were asked for (`asked`,
   * the `activityMark` then) is newer.
   */
  setAgents(agents: readonly KnownAgent[], unread = 0, asked?: ActivityMark): void {
    const newer =
      asked === undefined
        ? []
        : [...this.#agents].filter(([id]) => (this.#agentHeard.get(id) ?? 0) > asked.agents);
    this.#agents = new Map([
      ...byStart(agents).map((agent) => [agent.id, agent] as const),
      ...newer,
    ]);
    this.#agentsUnread = unread;
    this.#agentsKnown = true;
    this.#listAgents();
    this.#publish();
  }

  #putAgent(agent: KnownAgent): void {
    this.#agents = new Map(this.#agents).set(agent.id, agent);
    this.#listAgents();
  }

  #listAgents(): void {
    this.#agentList = agentsInOrder([...this.#agents.values()]);
  }

  /**
   * The dialogs the server still holds open when the chat opens, or comes back after a time away (a replayed history
   * cannot tell them from answered ones), followed by any that arrived live since. `asked`: the ones shown when the
   * server was asked; of those, one it no longer holds was answered meanwhile and goes.
   */
  restoreRequests(
    open: readonly HostDialogRequest[],
    asked: readonly HostDialogRequest[] = [],
  ): void {
    const known = new Set([...open, ...asked].map((request) => request.id));
    this.#requests = [...open, ...this.#requests.filter((request) => !known.has(request.id))];
    this.#publish();
  }

  /**
   * What the chat's extensions show as the server keeps it when the chat opens (its `uiState`: the latest of each),
   * read once the subscription holds, so a change since comes as an event.
   */
  restoreUiState(state: readonly UiStateEvent[]): void {
    this.#widgets = state.reduce<readonly ExtensionWidget[]>(
      (widgets, event) => (event.type === "ui_widget" ? withWidget(widgets, event) : widgets),
      [],
    );
    this.#publish();
  }

  addRequest(request: HostDialogRequest): void {
    if (this.#requests.some((open) => open.id === request.id)) return;
    this.#requests = [...this.#requests, request];
    this.#publish();
  }

  removeRequest(id: string): void {
    if (!this.#requests.some((open) => open.id === id)) return;
    this.#requests = this.#requests.filter((open) => open.id !== id);
    this.#publish();
  }

  /** Takes a notice away. Its events' numbers come back: the server is told, or the next opening brings it again. */
  dismissNotice(id: number): readonly number[] {
    const closed = this.#notices.find((notice) => notice.id === id);
    this.#notices = this.#notices.filter((notice) => notice.id !== id);
    this.#publish();
    return closed?.seqs ?? [];
  }

  /** A row from the page itself that explains the chat: it could not open, or a part of it is not shown. */
  addNotice(text: string, level: ChatNotice["level"], action?: ChatNotice["action"]): void {
    this.#notify(text, level, { after: null });
    if (action !== undefined)
      this.#notices = this.#notices.map((notice) =>
        notice.text === text && notice.level === level ? { ...notice, action } : notice,
      );
    this.#publish();
  }

  /**
   * The services this chat started that are shared by themselves (#2788, `followChatServices`): one row for all of them.
   * It comes under what is newest when one more starts, stays there as their links change, and goes with the last one.
   */
  setServices(services: readonly ChatService[]): void {
    const shown = this.#notices.find((notice) => notice.services !== undefined);
    const known = new Set(shown?.services?.map(({ id }) => id));
    const text = servicesWords(services);
    if (shown !== undefined && services.length > 0 && services.every(({ id }) => known.has(id)))
      this.#notices = this.#notices.map((notice) =>
        notice === shown ? { ...shown, text, services } : notice,
      );
    else {
      const id = (this.#notices.at(-1)?.id ?? 0) + 1;
      const others = this.#notices.filter((notice) => notice !== shown);
      this.#notices =
        services.length === 0
          ? others
          : [...others, { id, text, after: this.#newest(), level: "info", services }];
    }
    this.#publish();
  }

  /** One of omp's status lines, or the page's own (an action that failed): it replaces the toast shown; a long one is a row. */
  toast(text: string, tone: ChatToast["tone"]): void {
    this.#showToast(text, tone);
    this.#publish();
  }

  /** The toast's time is up (its id: a newer one stays). */
  dismissToast(id: number): void {
    if (this.#toast?.id !== id) return;
    this.#toast = null;
    this.#publish();
  }

  /** A missing sign-in stays as a row, which offers it (`SignedOutRow`); answers whether the text says one is missing. */
  #keptSignedOut(text: string, seq?: number): boolean {
    if (signedOutOf(text) === null) return false;
    this.#notify(text, "warning", { seq });
    return true;
  }

  #showToast(text: string, tone: ChatToast["tone"], seq?: number): void {
    if (text.length > TOAST_MAX_CHARACTERS || text.includes("\n")) {
      // Too long for a toast: a status line stays a dim line in the chat, as in omp's terminal (a list of mounted
      // tools at each start); a warning or an error is a notice to read.
      this.#notify(text, tone === "info" || tone === "success" ? "status" : tone, { seq });
      return;
    }
    this.#toastSeq += 1;
    this.#toast = { id: this.#toastSeq, text, tone };
  }

  /** A run this browser is about to send, so its box can say whether omp keeps it out of context. */
  expectShell(input: string, excludeFromContext: boolean): void {
    if (excludeFromContext) this.#excluded.add(input);
  }

  /**
   * What omp has at work now, asked for since news of the chat was lost: a tool that is not among it has ended. It stood
   * there until the turn was over.
   */
  worksOn(live: readonly ChatEvent[]): void {
    // What ended while the answer was on its way was told before it.
    const events = live.filter((event) => !this.#hasEnded(event));
    const runs = new Set(
      events.flatMap((event) => (event.type === "tool_execution_start" ? [event.toolCallId] : [])),
    );
    const known = new Map([...this.#activeTools].filter(([id]) => runs.has(id)));
    this.#activeTools = known;
    if (events.length > 0) {
      this.#turnRuns = true;
      this.#startWorking();
    }
    // A reply without a word yet that omp writes no more, as another one took its place: it stood there until the next.
    if (
      this.#stream !== null &&
      saidLength(this.#stream) === 0 &&
      !events.some(({ type }) => type === "message_start")
    )
      this.#stream = null;
    this.#publish();
    for (const event of events)
      if (event.type !== "tool_execution_start" || !known.has(event.toolCallId))
        this.apply({ kind: "event", event });
  }

  #hears(): void {
    this.#heard += 1;
    for (const over of this.#onHeard.splice(0)) setTimeout(over, GOING_STAYS_MS);
  }

  #hasEnded(event: ChatEvent): boolean {
    if (event.type === "message_start")
      return this.#keys.has(keyOfMessage(event.message as unknown as SessionMessage) ?? "");
    if (event.type !== "tool_execution_start") return false;
    return this.#entries.some(
      (entry) =>
        entry.type === "message" &&
        entry.message.role === "toolResult" &&
        entry.message.toolCallId === event.toolCallId,
    );
  }

  /**
   * What the server told of the chat was lost: another one took its place, or so much went by that it has it no more. The
   * end of a `!` run is told once, so one shown as running stood there for good. One that runs on shows with its end. The
   * wait before another try is over by then as likely as not, and its end is told once too.
   */
  newsLost(): void {
    this.#anewAt = Date.now();
    this.#stopMissed = this.#stopping;
    this.#isBehind = true;
    if (this.#shell === null && this.#retry === null) return;
    this.#shell = null;
    this.#retry = null;
    this.#publish();
  }

  /**
   * Applies an event or status of the chat. `replayed`: it is history the server replays at the chat's open, shown with
   * the rest of it at the next frame rather than drawn on its own; drawing each one cost an open about 75 draws of the
   * chat, 5 to 7 ms each in WebKit. `seq`: the event's number on the chat's stream, by which a notice is closed.
   */
  apply(payload: ChatSessionEvent, replayed = false, seq?: number): void {
    this.#hears();
    switch (payload.kind) {
      case "event":
        if (this.#applyEvent(payload.event, seq, replayed) || replayed) {
          this.#publishSoon();
          return;
        }
        break;
      case "process":
        this.#process = payload.status;
        if (
          payload.status === "exited" ||
          payload.status === "stopped" ||
          payload.status === "error"
        ) {
          this.#moved("turn");
          this.#moved("compaction");
          // Told again, it is of a process from before, which says nothing of a message sent since. Nor does one that
          // ended before the turn of the message began: the server starts omp again for it, and gives it the message if the
          // one before had it. It was gone until its turn.
          const waits = this.#pending !== null && (replayed || !this.#pendingBegan);
          if (waits && !replayed) this.#endTurn();
          // (A command is not run a second time: its words go back to the box.)
          if (waits && !replayed && this.#pendingTaken && isCommand(this.#pending?.sent.text ?? ""))
            this.#sentOver({ status: "aborted" });
          else if (!waits) this.#stopWorking();
          this.#isAnew = !replayed;
          // (Of a process from before: what an earlier run left may be of a later one.)
          const cut = replayed ? this.#stream : this.#shownStream();
          this.#stream = null;
          if (!replayed) this.#leftStream = null;
          if (cut !== null) this.#cutOff(cut);
          this.#compacting = false;
          // Its subagents ended with it, which nothing else tells: they ran on until the chat was opened again.
          if (!replayed)
            for (const agent of this.#agents.values())
              if (agent.status === "running") this.#putAgent({ ...agent, status: "aborted" });
          // A process that has ended waits on nothing, and its extensions show nothing.
          this.#requests = [];
          this.#widgets = [];
          this.#hasEndedOnce = true;
        } else if (this.#hasEndedOnce) {
          // What was under way as this one began was so in the process before it. (One that lived through the server's end
          // begins anew for the next server, which tells of no end.)
          const began = payload.startedAt ?? 0;
          this.#anewAt = Math.max(this.#anewAt, began);
          const cut = this.#leftStream;
          if (cut !== null && began > cut.timestamp) {
            this.#leftStream = null;
            this.#cutOff(cut);
          }
        }
        break;
      case "shell":
        if (payload.status === "running") {
          this.#shell = {
            method: payload.method,
            input: payload.input,
            startedAt: payload.startedAt,
            excludeFromContext: this.#excluded.delete(payload.input),
          };
        } else {
          const excluded =
            this.#shell?.startedAt === payload.startedAt
              ? this.#shell.excludeFromContext
              : this.#excluded.delete(payload.input);
          this.#shell = null;
          // omp's result is the run as omp records it; a new chat's file is not written until omp's first reply.
          if (payload.result !== undefined)
            this.#appendShellRun(payload.method, payload.input, payload.startedAt, replayed, {
              ...payload.result,
              excludeFromContext: excluded,
            });
        }
        break;
      default:
        // Host requests come through the controller, which tells live ones from replayed history.
        return;
    }
    if (replayed) this.#publishSoon();
    else this.#publish();
  }

  /** Applies one chat-host event; true when it may wait for the next frame to be shown. */
  #applyEvent(event: ChatEvent, seq?: number, replayed = false): boolean {
    const justEnded = this.#justEnded;
    const isMore = this.#moreResults;
    this.#moreResults = event.type === "prompt_result" && (justEnded || isMore);
    this.#justEnded = false;
    switch (event.type) {
      case "message_start":
        if (event.message.role === "assistant") {
          const next = event.message as unknown as AssistantMessage;
          // The end of the one before was not heard: it stays until the file is read, where it was gone meanwhile.
          const before = this.#stream;
          if (before !== null && keyOfMessage(before) !== keyOfMessage(next)) {
            this.#cutOff(before);
          } else if (before !== null && saidLength(before) > saidLength(next)) {
            // The same one told again, from its start.
            this.#leftStream = before;
          }
          this.#dropCut(next);
          this.#stream = next;
          this.#streamDone = false;
          this.#failing = false;
          // omp goes on with one that looked cut off: the turn is the one it was begun in.
          this.#dateTurn();
        } else if (event.message.role === "user") {
          this.#landing = { queue: null };
        }
        return false;
      case "message_update":
        if (event.message.role !== "assistant") return true;
        if ("content" in event.message) {
          this.#stream = event.message as unknown as AssistantMessage;
        } else if ("messageId" in event && this.#stream !== null) {
          this.#stream = applyDelta(this.#stream, event.assistantMessageEvent);
        }
        this.#streamDone = false;
        return true;
      case "message_end": {
        let message = event.message as unknown as SessionMessage;
        let isCopy = false;
        // omp's copy of the message just sent takes the place of the one shown as it was sent (#2828): the prompt, or a
        // skill's prompt omp sends as a message of its own in the person's name.
        if (
          message.role === "user" ||
          (message.role === "custom" && message.attribution === "user")
        ) {
          const said = [{ type: "message", id: "", message } as unknown as SessionEntry];
          isCopy = this.#pendingCopy(said) !== null;
          if (isCopy) message = withPictures(message, this.#pending?.sent.images ?? []);
          // Replayed history is also of messages from before it, which leave it where it is, and so does one sent on
          // another device that came before the server had this one.
          if (isCopy) this.#dropPending();
          // The app's own word that omp was started anew stands before those the new omp is given.
          else if (!replayed && this.#pendingTaken && !isRestart(said[0])) {
            // The next message's turn, while a result came that says that this one had none.
            const told =
              this.#toldAgain ?? (this.#wasPassed(this.#pending?.sent) ? STOPPED_UNBEGUN : null);
            if (told === null || told.status === "completed") this.#leavePending();
            else this.#sentOver(told);
          }
        }
        if (message.role === "user") {
          this.#isAnew = false;
          const text = messageText(message);
          // Said on any device in place of a press on the plan's card, which offered the old plan while omp wrote another.
          if (!isNotice(text) && this.#proposal !== null) this.clearProposal();
          const isKnown = isCopy || this.#queued.includes(text);
          this.#comesIn(text);
          if (!this.#arrived(text) && !isKnown) this.#commandCame(message, replayed);
        }
        this.#settleCut(message);
        this.#dropCut(message);
        this.#append(message, event.messageId);
        this.#dateTurn();
        if (message.role === "assistant") {
          this.#stream = null;
          this.#streamDone = false;
          this.#failing = "stopReason" in message && message.stopReason === "error";
        }
        return false;
      }
      case "tool_execution_start": {
        const tool: ActiveTool = {
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          args: event.args,
          startedAt: Date.now(),
          ...(typeof event.intent === "string" ? { intent: event.intent } : {}),
        };
        this.#activeTools = new Map(this.#activeTools).set(event.toolCallId, tool);
        return false;
      }
      case "tool_execution_update": {
        const existing = this.#activeTools.get(event.toolCallId);
        // A call that returned with its command still running in the background reports on that call as the job goes
        // on: the call's own card shows it, rather than the call coming back as one running at the chat's end (#2800).
        if (existing === undefined && isJobFrame(event.partialResult)) {
          this.#jobs = new Map(this.#jobs).set(event.toolCallId, event.partialResult);
          return true;
        }
        const tool: ActiveTool = existing
          ? { ...existing, partialResult: event.partialResult }
          : {
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              args: event.args,
              partialResult: event.partialResult,
              startedAt: Date.now(),
            };
        this.#activeTools = new Map(this.#activeTools).set(event.toolCallId, tool);
        return true;
      }
      case "tool_execution_end": {
        const started = this.#activeTools.get(event.toolCallId);
        const next = new Map(this.#activeTools);
        next.delete(event.toolCallId);
        this.#activeTools = next;
        // In plan mode the model submits its plan with `propose` (a `bash` command, or a tool without `bash`); omp's
        // answer names the file. Before the error check: a `bash` run is judged by the `propose` record's own exit.
        const proposed = proposalOf(
          event.toolName,
          event.result,
          event.isError === true,
          started?.args,
        );
        if (proposed !== null) {
          this.#proposal = proposed;
          this.#proposalCall = event.toolCallId;
        }
        if (event.isError === true) return false;
        // omp's todo tool answers every change with the whole list.
        if (event.toolName === "todo") {
          const phases = (
            event.result as { readonly details?: { readonly phases?: unknown } } | undefined
          )?.details?.phases;
          if (Array.isArray(phases)) {
            this.#todos = phases as ChatHostState["todoPhases"];
            this.#moved("todos");
          }
        }
        return false;
      }
      case "agent_start":
        this.#turnsHeard += 1;
        // The server answers a message before its turn begins: until then this is another's, sent on another device. A
        // command that begins a turn itself (`/retry`) may be answered only after: sent to a chat at rest, it is its own.
        if (
          !replayed &&
          (this.#pendingTaken || (this.#sinceSent && isCommand(this.#pending?.sent.text ?? "")))
        )
          this.#pendingBegan = true;
        // Retry says nothing in the chat that would take it off those on their way: its turn's beginning does. Left there,
        // it went to the box as words never said, once that turn had failed.
        if (!replayed)
          this.#going = this.#going.filter(({ begins, text }) => !(begins && isRetry(text)));
        this.#failing = false;
        this.#moved("turn");
        this.#begunAt = Date.now();
        if (this.#triesAgain) {
          // The clock is the rows' to say (`turnBegan`), for a page that finds the chat in this turn as well.
          if (!this.#continuing) this.#workingSince = this.#begunAt;
          this.#sawTurnBegin = false;
        } else {
          this.#workingSince = this.#begunAt;
          this.#sawTurnBegin = !replayed && !this.#hearsLate;
        }
        this.#working = true;
        this.#turnRuns = true;
        this.#sinceSent = false;
        this.#continuing = false;
        this.#retry = null;
        this.#dateTurn();
        // A retried tool batch (omp's tool replay): the calls run again, so their old results go.
        if (event.resumedToolCallIds !== undefined && event.resumedToolCallIds.length > 0)
          this.#dropReplayed(new Set(event.resumedToolCallIds));
        return false;
      case "agent_end": {
        this.#moved("turn");
        this.#comesIn();
        const worked = this.#working;
        // It may be the end of the turn before a message that still waits for its copy: told again, or told as the message
        // was on its way from a page that did not know yet that the chat worked.
        const isEarlier = this.#pending !== null && (replayed || !this.#pendingBegan);
        if (isEarlier) this.#turnRuns = false;
        else this.#stopWorking();
        this.#continuing = event.isTerminal === false && event.awaitingAsyncWork !== true;
        // The next turn begins in a moment: at rest until then, the chat's last line and the Stop button went and came back.
        if (this.#continuing && worked) this.#working = true;
        else if (this.#continuing) this.#startWorking(true);
        this.#justEnded = true;
        if (!isEarlier) this.#leavePending();
        return false;
      }
      case "session_settled":
        if (!replayed) this.#settles();
        return false;
      case "prompt_result": {
        if (!replayed && event.sessionSettled) this.#settles();
        if (!replayed && !justEnded && !isMore && this.#goingOver(event)) return false;
        if (this.#pending === null && this.#going.length === 0) {
          // It may be a command's, which shows only once the server has answered.
          if (!replayed && !justEnded && !isMore) this.#ofNone = { result: event, at: Date.now() };
          return false;
        }
        // The server tells the results of all messages again, however old: whose this is, the file says (`#unanswered`).
        // So it does of one that came before the server's answer to this message: another device's, unless the line dropped
        // between the two. One that follows a turn's end is that turn's.
        if (replayed || !this.#pendingTaken || this.#pending === null) {
          if (replayed || !this.#moreResults) {
            this.#toldAgain = event;
            this.#toldAt = Date.now();
            this.#told = replayed ? "again" : this.#hearsLate ? "late" : "now";
          }
          return false;
        }
        // The result that follows a turn's end is that turn's, and so is one of a reply over before the turn of this
        // message began.
        if (
          justEnded ||
          (event.agentInvoked && event.status === "completed" && !this.#pendingBegan)
        )
          return false;
        this.#sentOver(event);
        this.onSentOver?.();
        return false;
      }
      case "thinking_level_changed":
        this.#thinkingLevel = event.configured ?? event.thinkingLevel ?? null;
        this.#moved("thinking");
        return false;
      case "queue_update": {
        if (replayed && this.#phase === "connecting") this.#queueToldAgain = event;
        else {
          // It is newer than what was told again before the chat is open.
          this.#queueToldAgain = null;
          if (this.#landing === null) this.#setQueue(event);
          else this.#landing = { queue: event };
        }
        this.#moved("queue");
        return false;
      }
      case "auto_compaction_start":
        this.#moved("compaction");
        this.#setCompacting(true);
        return false;
      case "auto_compaction_end":
        this.#moved("compaction");
        this.#setCompacting(false);
        return false;
      case "auto_retry_start":
        this.#retry = { attempt: event.attempt, maxAttempts: event.maxAttempts };
        this.#failing = false;
        return false;
      case "auto_retry_end":
        this.#retry = null;
        if (!event.success && this.#continuing) this.#stopWorking();
        return false;
      case "ui_cancel":
      case "ui_answered":
        // omp closed the dialog itself (its signal aborted or its timeout passed), or another page that shows the chat
        // answered it (#2809).
        this.#requests = this.#requests.filter((open) => open.id !== event.requestId);
        return false;
      case "command_output":
        if (event.text !== RETRYING) this.#notify(event.text, "output", { seq });
        return false;
      case "goal_updated":
        this.#goal = event.goal;
        return false;
      case "plan_mode_changed":
        // Switched here, by another device, a typed `/plan`, or omp (an approved plan). One told again at an open is of a
        // moment before what omp says there.
        if (!replayed) {
          const { type: _, ...status } = event;
          this.#planMode = status;
        }
        return false;
      case "ui_notify":
        // An extension's or omp's notification: a status line in omp's TUI, a toast here (a long one stays as a row).
        if (!this.#keptSignedOut(event.message, seq))
          this.#showToast(event.message, event.notifyType ?? "info", seq);
        return false;
      case "notice": {
        if (this.#keptSignedOut(event.message, seq)) return false;
        // omp's out-of-band notices, as its TUI shows them: an error (the session or a side answer could not be saved)
        // stays in the transcript until dismissed; anything else passes as a toast, unless it is too long for one.
        const text = event.source ? `${event.source}: ${event.message}` : event.message;
        if (event.level === "error") this.#notify(text, "error", { seq });
        else this.#showToast(text, event.level, seq);
        return false;
      }
      case "ui_open_url":
        this.#signIn = {
          url: event.url,
          ...(event.instructions === undefined ? {} : { instructions: event.instructions }),
        };
        return false;
      case "ui_widget":
        this.#widgets = withWidget(this.#widgets, event);
        return false;
      case "subagent_lifecycle": {
        const { payload } = event;
        const known = this.#agents.get(payload.id);
        this.#putAgent({
          ...known,
          id: payload.id,
          index: payload.index,
          agent: payload.agent,
          agentSource: payload.agentSource,
          ...(payload.description === undefined ? {} : { description: payload.description }),
          ...(payload.sessionFile === undefined ? {} : { sessionFile: payload.sessionFile }),
          ...(payload.parentToolCallId === undefined
            ? {}
            : { parentToolCallId: payload.parentToolCallId }),
          status: LIFECYCLE_STATUS[payload.status],
          lastUpdate: Date.now(),
        });
        if (!replayed) this.#agentHeard.set(payload.id, this.#moved("agents"));
        return true;
      }
      case "subagent_progress": {
        const { payload } = event;
        const { progress } = payload;
        const known = this.#agents.get(progress.id);
        this.#putAgent({
          ...known,
          id: progress.id,
          index: payload.index,
          agent: payload.agent,
          agentSource: payload.agentSource,
          task: payload.task,
          ...(payload.assignment === undefined ? {} : { assignment: payload.assignment }),
          ...(progress.description === undefined ? {} : { description: progress.description }),
          ...(payload.sessionFile === undefined ? {} : { sessionFile: payload.sessionFile }),
          ...(payload.parentToolCallId === undefined
            ? {}
            : { parentToolCallId: payload.parentToolCallId }),
          status: progress.status,
          progress,
          lastUpdate: Date.now(),
        });
        if (!replayed) this.#agentHeard.set(progress.id, this.#moved("agents"));
        return true;
      }
      case "pause_changed":
        this.#pausedAt = event.pausedAt;
        this.#moved("pause");
        if (event.pausedAt === null) this.#held = [];
        return false;
      default:
        return false;
    }
  }

  #notify(
    text: string,
    level: ChatNotice["level"],
    { after = this.#newest(), seq }: { after?: string | null; seq?: number | undefined } = {},
  ): void {
    const same = (notice: ChatNotice): boolean => notice.text === text && notice.level === level;
    // The same words again are one row, which one press closes. What a command printed belongs to its place in the chat;
    // a status, a warning or an error said with every turn stands once, where it was said last.
    const said =
      level === "output"
        ? this.#notices.slice(-1).find((notice) => same(notice) && notice.after === after)
        : this.#notices.find(same);
    const seqs = [...(said?.seqs ?? []), ...(seq === undefined ? [] : [seq])];
    const id = (this.#notices.at(-1)?.id ?? 0) + 1;
    this.#notices =
      said?.after === after
        ? this.#notices.map((notice) => (notice === said ? { ...said, seqs } : notice))
        : [...this.#notices.filter((notice) => notice !== said), { id, text, after, level, seqs }];
  }

  /** The newest entry's key, the reply being written ahead of it. */
  #newest(): string | null {
    const last = this.#entries.at(-1);
    if (this.#stream !== null) return keyOfMessage(this.#stream);
    return last === undefined ? FIRST : entryKey(last);
  }

  /** A reply whose end was not heard as more is said (omp ended, or the line was down) stands above that, not at the end. */
  #settleCut(next: SessionMessage): void {
    if (next.role !== "user" && next.role !== "assistant") return;
    const cut = this.#shownStream();
    // (Or it is told again, from before that reply.)
    if (cut === null || (next.timestamp ?? 0) <= cut.timestamp) return;
    this.#stream = null;
    this.#leftStream = null;
    this.#cutOff(cut);
  }

  /** Adds a finished message from the live stream, unless the transcript already holds it (read from the file). */
  #append(message: SessionMessage, messageId: string): void {
    const entry = {
      type: "message",
      id: `${LIVE_ID}${messageId}-${message.timestamp ?? Date.now()}`,
      parentId: this.#entries.at(-1)?.id ?? null,
      timestamp: new Date(message.timestamp ?? Date.now()).toISOString(),
      message,
    } as unknown as SessionEntry;
    const key = keyOfEntry(entry);
    if (key !== null) {
      if (this.#keys.has(key)) return;
      // From before what is shown (the server's replay reaches further back than the file's window): the older windows
      // bring it, in its place, as the reader scrolls up.
      if (this.#hasOlder && (message.timestamp ?? Infinity) < (this.#oldestShown() ?? -Infinity))
        return;
      this.#keys.add(key);
    }
    // Above a message that still waits for its turn: this one was said before it.
    const pending = this.#pending?.entry;
    this.#entries =
      pending !== undefined && this.#entries.at(-1) === pending
        ? [...this.#entries.slice(0, -1), entry, pending]
        : [...this.#entries, entry];
    this.#beyondWindow = true;
  }

  /** The time of the oldest message shown; null when none is. */
  #oldestShown(): number | null {
    for (const entry of this.#entries) {
      if (entry.type !== "message") continue;
      const time = (entry.message as { readonly timestamp?: number }).timestamp;
      if (time !== undefined) return time;
    }
    return null;
  }

  /**
   * Drops what omp drops when it retries a tool batch (its turn recovery's `toolReplayStart`): after the assistant
   * message that made the calls, their failed results and the aborted end that followed them (an assistant message
   * without calls of its own, which a stop leaves). omp then runs the calls again, so they show as running, not as
   * aborted, and their new results take the old ones' place.
   */
  #dropReplayed(calls: ReadonlySet<string>): void {
    const anchor = this.#entries.findLastIndex(
      (entry) =>
        entry.type === "message" &&
        entry.message.role === "assistant" &&
        entry.message.content.some((block) => block.type === "toolCall" && calls.has(block.id)),
    );
    if (anchor < 0) return;
    const dropped = (entry: SessionEntry): boolean => {
      if (entry.type !== "message") return false;
      const message = entry.message;
      if (message.role === "toolResult") return calls.has(message.toolCallId);
      return (
        message.role === "assistant" &&
        (message.stopReason === "aborted" || message.stopReason === "error") &&
        !message.content.some((block) => block.type === "toolCall")
      );
    };
    const kept = this.#entries.filter((entry, index) => index <= anchor || !dropped(entry));
    if (kept.length === this.#entries.length) return;
    for (const entry of this.#entries.slice(anchor + 1)) {
      if (!dropped(entry)) continue;
      const key = keyOfEntry(entry);
      if (key !== null) this.#keys.delete(key);
    }
    this.#entries = kept;
  }

  /**
   * Adds an ended run as omp records it (its `bashExecution` or `pythonExecution` message), unless the transcript read
   * it from the file already: a run replayed from earlier in the server's run. Nor one replayed from before the newest
   * message of the file: that is further up than the window goes, or in a branch the chat went back from.
   */
  #appendShellRun(
    method: "bash" | "python",
    input: string,
    startedAt: number,
    replayed: boolean,
    result: {
      readonly output: string;
      readonly exitCode: number | undefined;
      readonly cancelled: boolean;
      readonly truncated: boolean;
      readonly excludeFromContext: boolean;
    },
  ): void {
    const role = method === "bash" ? "bashExecution" : "pythonExecution";
    if (haveRun(this.#entries, { role, input, output: result.output }, startedAt)) return;
    if (replayed && this.fileEntries.some((entry) => (timeOf(entry) ?? -Infinity) > startedAt))
      return;
    // Of one told again only its start is known; a window read after it drops it by that.
    const now = replayed ? startedAt : Date.now();
    const message = {
      role,
      ...(method === "bash" ? { command: input } : { code: input }),
      output: result.output,
      exitCode: result.exitCode,
      cancelled: result.cancelled,
      truncated: result.truncated,
      excludeFromContext: result.excludeFromContext,
      timestamp: now,
    };
    const entry = {
      type: "message",
      id: `${LIVE_SHELL_ID}${startedAt}`,
      parentId: this.#entries.at(-1)?.id ?? null,
      timestamp: new Date(now).toISOString(),
      message,
    } as unknown as SessionEntry;
    this.#entries = [...this.#entries, entry];
  }

  /** The working row's line: the step omp is on, most specific first. */
  #activityLabel(): string {
    if (this.#stopping) return "Stopping";
    // Ahead of a message said meanwhile, which omp takes up only after it.
    if (this.#compacting) return COMPACTING;
    if (!this.#pendingTaken && Date.now() - this.#pendingAt >= SAID_AFTER_MS) return "Sending";
    if (this.#retry !== null)
      return `Retrying, attempt ${this.#retry.attempt} of ${this.#retry.maxAttempts}`;
    let tool: ActiveTool | undefined;
    for (const candidate of this.#activeTools.values()) tool = candidate;
    if (tool !== undefined) return tool.intent ?? `Running ${tool.toolName}`;
    const last = this.#stream?.content.at(-1);
    if (last?.type === "thinking") return "Thinking";
    if (last?.type === "text") return "Writing";
    return "Working";
  }

  /** When the frame that draws what came since was asked for (`performance.now()`); null while none waits. */
  #frameAskedAt: number | null = null;

  /** Hands the view everything the chat holds once more: it fell behind though it has it all (`shownReport.ts`). */
  redraw(): void {
    this.#publish();
  }

  /**
   * What waits to be drawn, for a page that checks it shows what came (`ChatController`'s quiet check): how long a frame
   * has been asked for (null: none waits), whether the chat works by what came, drawn or not, and whether a message sent
   * here still waits for omp to take it.
   */
  get pendingDraw(): {
    readonly frameMs: number | null;
    readonly working: boolean;
    readonly sending: boolean;
  } {
    return {
      frameMs:
        this.#frameAskedAt === null ? null : Math.round(performance.now() - this.#frameAskedAt),
      working: this.#working,
      sending: this.#pending !== null,
    };
  }

  #publishSoon(): void {
    if (this.#cancelFrame !== null) return;
    this.#frameAskedAt = performance.now();
    this.#cancelFrame = scheduleFrame(() => {
      this.#cancelFrame = null;
      this.#frameAskedAt = null;
      this.#commit();
    });
  }

  #publish(): void {
    if (this.#cancelFrame !== null) {
      this.#cancelFrame();
      this.#cancelFrame = null;
      this.#frameAskedAt = null;
    }
    this.#commit();
  }

  #commit(): void {
    const previous = this.#snapshot.activity;
    let activity: ChatActivity | null = null;
    if (this.#working || this.#compacting) {
      const label = this.#activityLabel();
      activity =
        previous?.since === this.#workingSince && previous.label === label
          ? previous
          : { since: this.#workingSince, label };
    }
    const chosen: ChatChoice = Object.assign({}, ...this.#choices.map(({ choice }) => choice));
    this.#snapshot = {
      entries: this.#entries,
      stream: this.#shownStream(),
      streamDone: this.#streamDone,
      failing: this.#failing,
      activeTools: this.#activeTools,
      jobs: this.#jobs,
      working: this.#working,
      continuing: this.#continuing,
      pausedAt: this.#pausedAt,
      held: this.#held,
      continuesAt: this.#continuesAt,
      usagePause: this.#usagePause,
      phase: this.#phase,
      process: this.#process,
      landed: this.#landed,
      hasOlder: this.#hasOlder,
      olderLoad: this.#olderLoad,
      model: chosen.model ?? this.#model,
      thinkingLevel: chosen.thinkingLevel ?? this.#thinkingLevel,
      queue: this.#shownQueue,
      going: this.#going,
      stopping: this.#stopping,
      activity,
      requests: this.#requests,
      shell: this.#shell,
      notices: this.#notices,
      toast: this.#toast,
      agents: this.#agentList,
      agentsUnread: this.#agentsUnread,
      agentsKnown: this.#agentsKnown,
      todos: this.#todos,
      planMode:
        chosen.plans === undefined
          ? this.#planMode
          : { available: true, ...this.#planMode, enabled: chosen.plans },
      // Plan mode ends with a plan approved on another device: the card it leaves here would ask for it again.
      proposal: this.#planMode?.enabled === false ? null : this.#proposal,
      goal: this.#goal,
      signIn: this.#signIn,
      widgets: this.#widgets,
      role: chosen.role === undefined ? this.#role : chosen.role,
      roles: this.#roles,
      roleTrack: this.#roleTrack,
    };
    for (const listener of this.#listeners) listener();
  }

  #isClosed = false;

  /** What is on its way stays known: the server's answer to it may still come, and is kept for the next open. */
  dispose(): void {
    clearTimeout(this.#sayTimer);
    this.#isClosed = true;
    this.#onHeard = [];
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    this.#listeners.clear();
  }
}

interface SessionMessage {
  readonly role: string;
  readonly timestamp?: number;
  /** Whose a custom message is: `user` for a skill's prompt omp sends in the person's name. */
  readonly attribution?: string;
}

/** A message's words, as they were sent. */
function messageText(message: SessionMessage): string {
  const { content } = message as { readonly content?: unknown };
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part: { readonly type?: string; readonly text?: string }) =>
      part.type === "text" && part.text !== undefined ? [part.text] : [],
    )
    .join("");
}

/** The reply so far with one streaming increment added (the `delta` form of `message_update`). */
export function applyDelta(message: AssistantMessage, delta: StreamDelta): AssistantMessage {
  switch (delta.type) {
    case "done":
      return delta.message as unknown as AssistantMessage;
    case "error":
      return delta.error as unknown as AssistantMessage;
    case "start":
    case "toolcall_delta":
      return message;
    default:
      break;
  }
  const index = delta.contentIndex;
  const content = [...message.content];
  const block = content[index];
  let next: ContentBlock;
  switch (delta.type) {
    case "text_start":
      next = { type: "text", text: "" };
      break;
    case "text_delta":
      next = { type: "text", text: (block?.type === "text" ? block.text : "") + delta.delta };
      break;
    case "text_end":
      next = {
        ...(block?.type === "text" ? block : { type: "text" as const }),
        text: delta.content,
      };
      break;
    case "thinking_start":
      next = { type: "thinking", thinking: "" };
      break;
    case "thinking_delta":
      next = {
        type: "thinking",
        thinking: (block?.type === "thinking" ? block.thinking : "") + delta.delta,
      };
      break;
    case "thinking_end":
      next = {
        ...(block?.type === "thinking" ? block : { type: "thinking" as const }),
        thinking: delta.content,
      };
      break;
    case "image_end":
      next = delta.content as unknown as ContentBlock;
      break;
    case "toolcall_start":
      // The call's id and name come with its end, for a long file to write only after a minute: until then its card says
      // in the name's place what goes on, or it stood there without a word.
      next = {
        type: "toolCall",
        id: `pending-${index}`,
        name: "writing a tool call…",
        arguments: {},
      } as ContentBlock;
      break;
    case "toolcall_end":
      next = delta.toolCall as unknown as ContentBlock;
      break;
  }
  content[index] = next;
  return { ...message, content };
}
