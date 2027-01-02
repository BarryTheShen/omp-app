import type { AppClient, AppClientSubscription } from "@omp-app/client";
import { notePlace, noteStep, oneAtATime } from "@omp-app/client";
import {
  AppFailure,
  type ChatSessionClient,
  type ChatSessionEvent,
  ChatSessionPort,
  type EntryId,
  type FileSearchCandidate,
  FileSearchPort,
  FolderPath,
  firstPromptTextOf,
  type McpCommandActionResult,
  type McpCommandScope,
  type McpCommandServerSummary,
  McpCommandsPort,
  RunningChatsPort,
  type SessionEntryOutputArgs,
  type SessionEntryWindow,
  SessionFilePath,
  SessionFileStore,
  type TaskWhen,
  type ThreadId,
  type UsageBudgetsResult,
  type UsageSharesResult,
  withHostContext,
} from "@omp-app/contracts";
import type { SessionEntry } from "@omp-app/contracts/chat";
import {
  type AssignModelRoleParams,
  type ChatHostCommand,
  type ChatHostImage,
  type ChatHostMethod,
  type ChatHostMethodMap,
  type ClearModelRoleParams,
  type CompactionPointParams,
  type ExtensionCompletion,
  type GoalParams,
  type HostDialogAnswer,
  type HostToolCall,
  type HostToolDefinition,
  isHostDialogRequest,
  isHostToolCall,
  type JobDetail,
  type JobList,
  type LoginProvider,
  type LoginResult,
  type McpReauthResult,
  type ModelHub,
  type PlanFile,
  type ProviderAccounts,
  type QueuedMessage,
  type QueueName,
  type RoleModel,
  type SearchEngine,
  type SearchEngines,
  type SearchTest,
  type SignedOut,
  ThinkingLevelParams,
  type ToolCallAnswer,
} from "@omp-app/contracts/chat-host";
import { readEnded, wakeFailure } from "../agents/endedRead";
import { type BtwRecord, BtwStore, keptBtw, withBtwCommand } from "../btw/btw";
import { addTask } from "../dashboard/addTask";
import { follow } from "../follow";
import { type Attention, AttentionTracker } from "../inbox/attention";
import { whenLinkQuiet, whenNoneWaits } from "../linkQuiet";
import { embed } from "../lite/embed";
import { isLiteView, pageHost } from "../lite/lite";
import { ModelHubToggle } from "../models/hub";
import { type ModelPreferencesStore, modelPreferencesFor } from "../models/preferences";
import { clientTags, frameMarks, watchFrames } from "../perf/frames";
import { type OpenWatch, watchOpen } from "../perf/openWatch";
import { timedSend } from "../perf/sends";
import { timedWait } from "../perf/waits";
import { isPhone } from "../phone";
import { AddSecretToggle } from "../secrets/secrets";
import { followChatServices } from "../shares/chatServices";
import { slowLink } from "../slowLink";
import { beginPersistent, isNotedAgent, noteAgent } from "../standing/persistentChats";
import { backToBox } from "./backToBox";
import { ChatDraft } from "./drafts";
import { noteFirstPrompt } from "./firstPrompts";
import { type ChatFeature, harnessOf } from "./harness";
import { OMP_ID } from "./newChatsOn";
import {
  chatIsGone,
  lostWithTheLink,
  notOpenOnServer,
  openFailureAction,
  openFailureText,
} from "./openFailure";
import { RunsOn } from "./runsOn";
import { MessageSender, OpensAgain, stopReply, TAKEN_BACK, takeOutOfQueue } from "./sender";
import { askOnce, newSendId } from "./sendOnce";
import { ShownSaid } from "./shownReport";
import { signBackIn, stillSignedOut } from "./signBackIn";
import {
  type ChatModel,
  type ChatSnapshot,
  ChatStore,
  keptTail,
  type PlanProposal,
  roleChoice,
  toChatModel,
} from "./store";
import type { ShellRun } from "./triggers";
import {
  askedBack,
  leftChat,
  newChatHome,
  threadHome,
  type UnsentHome,
  unsentMessages,
} from "./unsent";
import { readStep } from "./wholeStep";
import { asPageGoes, cachedWindow, keepLeft, keepWindow, leftOf, openInPage } from "./windowCache";
import { windowCuts } from "./windowCuts";

/** The first window read from a session file: enough for the newest screens, small enough to parse at once. */
const FIRST_WINDOW_BYTES = 512 * 1024;
/**
 * A phone's first window: a phone shows a dozen messages, older ones load as the reader scrolls up, and its connection is
 * often slow and relayed, where the window is most of what an open waits for (#2785). Another app's side panel (the
 * lite view) is as narrow: its windows were half of what it downloaded at start on a slow link.
 */
const PHONE_FIRST_WINDOW_BYTES = 128 * 1024;

/** A phone or another app's side panel: a dozen messages on screen, windows read small. */
const smallWindows = (): boolean => isPhone() || isLiteView();

/**
 * Below this measured speed nothing is read ahead at a chat's open: a 128 KB read ahead takes 60 ms at 2 MB/s, but over
 * the phone's 3.5 KB/s link (2026-12-22) it held the next open half a minute. The phone app draws the same line.
 */
const READ_AHEAD_LEAST_KB_PER_S = 30;
/**
 * The first window on a line below that speed, a screen or two: 128 KB of a chat are 24 KB on the way, eight seconds at
 * the owner's 3 KB a second (Dec 26), and each chat on the screen reads one after a time away.
 */
const CRAWL_FIRST_WINDOW_BYTES = 32 * 1024;

/**
 * After events were missed the states of the chats on the screen have the line for themselves, for this long at most,
 * before a chat's newest messages are asked for. A state is a few hundred bytes and says what the chat does now. Behind
 * the messages it came 8 s later on a slow line: the chat stood as working, its clock running, an hour after a usage rule
 * had paused it (Dec 26).
 */
const STATE_FIRST_MS = 3_000;
/** The states asked for whose answer is not here yet, of every chat on the screen. */
const statesAsked = new Set<Promise<void>>();

/**
 * A chat heard nothing of for longer than this asks for its state as soon as a new link is there. Whether events were
 * missed is known only a round trip later, two seconds on a slow line; after a moment without the line they come again.
 */
const STATE_AT_ONCE_MS = 60_000;

/** Once those states are here, or have had their time. */
const afterStates = (): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, STATE_FIRST_MS);
    void Promise.allSettled(statesAsked).then(() => {
      clearTimeout(timer);
      resolve();
    });
  });

/** The chats no pane shows are read again one after the other, each once nothing else waits for its answer. */
let turns: Promise<unknown> = Promise.resolve();
const inTurn = (client: AppClient, read: () => Promise<unknown>): void => {
  turns = turns
    .then(() => whenNoneWaits(client))
    .then(read)
    .catch(() => undefined);
};

/**
 * How much of a chat's file its first window reads on this device and link. A light window (`windowCuts`) holds several
 * times the rows of one that is not, so a computer's is as small as a phone's.
 */
export function firstWindowBytes(
  client: Pick<AppClient, "roundTripMs" | "welcomeMs" | "kbPerSecond" | "hasCapability">,
): number {
  if ((client.kbPerSecond ?? Number.POSITIVE_INFINITY) < READ_AHEAD_LEAST_KB_PER_S)
    return CRAWL_FIRST_WINDOW_BYTES;
  return client.hasCapability("host.window-light") || smallWindows() || slowLink(client)
    ? PHONE_FIRST_WINDOW_BYTES
    : FIRST_WINDOW_BYTES;
}

/** An older window, read as the reader nears the top: a phone's as small as its first, for the same reason (#2768). */
const OLDER_WINDOW_BYTES = 1024 * 1024;
/** The same as light (`windowCuts`): a few hundred entries, as many as 1 MB held before. */
const LIGHT_OLDER_WINDOW_BYTES = 256 * 1024;
const PHONE_OLDER_WINDOW_BYTES = 128 * 1024;
/**
 * How many windows are read by themselves between what is shown and the chat's end, after a time away in which more came
 * than one window holds: some 1,500 entries.
 */
const GAP_WINDOWS = 5;

/** A chat's usage for the side panel: omp's session statistics (its `/session` numbers) and the last reply's speed. */
export interface ChatUsage {
  readonly stats: ChatHostMethodMap["get_session_stats"]["result"];
  /** Output tokens per second of the last reply; null when omp has none to tell. */
  readonly tokensPerSecond: number | null;
}

/** A thinking level by its name, as omp's `set_thinking_level` takes it ("off", "low", …). */
export type ThinkingLevelName = ChatHostMethodMap["set_thinking_level"]["params"]["level"];

/**
 * What a chat asks of its pane. One that could not open: to open it afresh, after Try again (`person`) or once the link
 * to the server was back (`link`); or a new chat in its place, with the text typed in the chat it replaces (`draft`).
 */
export type PaneAsk =
  | { readonly kind: "reopen"; readonly by: "person" | "link" }
  | { readonly kind: "new-chat"; readonly draft?: string }
  /** To show one of the chat's helpers in its place. */
  | { readonly kind: "helper"; readonly id: string; readonly file: SessionFilePath | null }
  /** To have this new chat run on another of the server's programs, with what its box holds. */
  | { readonly kind: "run-on"; readonly program: string };

export type ChatTarget =
  | {
      readonly kind: "existing";
      readonly threadId: ThreadId;
      /** Null for a chat whose first reply still runs: omp writes its file once that reply is done. */
      readonly sessionFile: SessionFilePath | null;
      /** The folder it runs in when that is not the list's: a running chat opened from another folder (D1). */
      readonly folder?: FolderPath;
    }
  /** `harness`: the program it is to run on, by its id on the server; omp without. */
  | { readonly kind: "new"; readonly folder: FolderPath; readonly harness?: string };

/** How long a chat shown working may hear no event before the page asks omp whether its turn still runs. */
const QUIET_MS = 20_000;
/** How often the quiet check looks. */
const QUIET_EVERY_MS = 5_000;
/**
 * A chat's subscription and setup on their way (`ChatController.#goLive`): its events wait in `held` while that is a
 * list, and are dropped once `dropped` is set.
 */
interface OpenLive {
  readonly threadId: ThreadId;
  readonly subscribing: Promise<AppClientSubscription<ChatSessionEvent>>;
  readonly setup: Promise<unknown>;
  held: [payload: ChatSessionEvent, seq: number][] | null;
  dropped: boolean;
}

/** How long an open's times wait, once live, for the chat's rows to paint before they are sent without them. */
const DRAWN_WAIT_MS = 3_000;

/** How long the models' names are kept for those that only look one up (`models`): a new model is a rare thing. */
const MODELS_KEPT_MS = 10 * 60_000;

/** Whether the page's frames run: an animation frame comes within a second (a page whose frames stopped draws nothing). */
function framesRun(): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 1_000);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/**
 * One open chat: its store, its chat host and its event stream. Opening paints the newest entries of the session file
 * before omp is up, then starts or joins the chat's host and follows its events, asking for streaming deltas.
 */
export class ChatController {
  readonly store = new ChatStore();
  /** omp's `/btw` side questions of the chat, and their sheet; omp's status lines about them show as toasts. */
  readonly btw = new BtwStore((text) => this.store.toast(text, "info"));
  /** Whether this pane's Models dialog (omp's Alt+M) is open. */
  readonly modelHubToggle = new ModelHubToggle();
  /** Whether this pane's "Add a secret" dialog is open: its message box's key button, ＋ row, or the palette. */
  readonly addSecretToggle = new AddSecretToggle();
  /** Reads this chat's live events for what its runs settle with (the inbox's rows). */
  readonly #attention = new AttentionTracker();
  readonly #attentionListeners = new Set<(attention: Attention) => void>();
  /** Who hears the calls of the tools the embedding page gave this chat (`setHostTools`), and omp giving one up. */
  readonly #toolCallListeners = new Set<{
    readonly call: (request: HostToolCall) => void;
    readonly cancel: (requestId: string) => void;
  }>();
  #threadId: ThreadId | null;
  #sessionFile: SessionFilePath | null;
  #subscription: AppClientSubscription<ChatSessionEvent> | null = null;
  /** The subscription and setup sent beside the open (`host.open-early`), until the open takes them or lets them go. */
  #early: OpenLive | null = null;
  #loadingOlder = false;
  #draft: ChatDraft;
  #disposed = false;
  /**
   * When this chat's open began (its first `#open`), for the times it reports (`#mark`). Not when the controller was
   * made: one that waited to be opened counted its wait as the first step, or as an open stuck before it.
   */
  #openStartedAt: number | null = null;
  /** Each step of the open, in milliseconds since `#openStartedAt`; reported into the server's log once it is live. */
  readonly #marks: Record<string, number> = {};
  /** What started the window read the store is taking in now, named in a `rows-dropped` trace. */
  #windowCause = "open";
  /** The open's times, live, waiting a while for the chat's rows to paint (`drawn_ms`) before they are sent. */
  #timesHeld: { readonly timer: ReturnType<typeof setTimeout>; readonly send: () => void } | null =
    null;
  /** The page's frames while the chat opens, from the start of `#open` until the chat is live. */
  #openFrames: ReturnType<typeof watchFrames> | null = null;
  /** The page was hidden at some moment of the open (its frames then say nothing about how it draws). */
  #hiddenDuringOpen = false;
  /** What the pane does for a chat that could not open: open it afresh, or start a new chat in its place. */
  readonly #paneListeners = new Set<(ask: PaneAsk) => void>();
  /** Stops waiting for the link to come back, for a chat whose open the link dropped under. */
  #stopReopenWait: (() => void) | undefined;
  /** Stops waiting for the link to come back, for an older window whose read the link dropped under. */
  #stopOlderWait: (() => void) | undefined;
  /**
   * The next older window, read ahead of the reader: for the entry it is read before (the oldest shown then). A window
   * shown in the meantime from elsewhere (the file read again, an edit's branch) has another oldest entry, and the read
   * is left unused.
   */
  #ahead: { readonly before: string; readonly read: Promise<SessionEntryWindow> } | null = null;
  /** The reader reads further up in the chat, not its end (`noteFollows`). */
  #readerAbove = false;
  #stopFirstAhead: (() => void) | undefined;
  /** Whole entries read for opened parts that came cut (`wholeEntry`), by entry id. */
  readonly #wholeEntries = new Map<string, Promise<Record<string, unknown> | undefined>>();
  /**
   * Where the transcript's branch ends after an edit rewound the chat: an entry, or null for the chat's very start.
   * Undefined while the branch ends at the file's last entry, as it does again once omp writes the next turn.
   */
  #leaf: string | null | undefined = undefined;
  /**
   * Live turn starts and ends since the open (the replay of earlier turns not counted): a state read across one says
   * nothing current about the leaf, since every turn writes on from it.
   */
  #liveTurns = 0;
  /** Whether the file's window has been read: what this browser kept is shown only until then. */
  #windowRead = false;
  /** Its messages are on the screen, or it could not be opened: what it has on its way shows after them. */
  readonly #shown = Promise.withResolvers<void>();
  /** The file the window was read from: a chat omp moved opens as its newest copy, another file, read again. */
  #windowFile: string | null = null;
  /** The folder an empty chat opened by its id runs in, when the server's running list said; else the pane's folder. */
  #chatFolder: FolderPath | null = null;
  /**
   * Whether this pane's open took a view of the chat: the server counts it until it is closed, and stops omp once nobody
   * views the chat and its idle time has passed.
   */
  #viewTaken = false;
  /** The server instance the view was taken on: a link back to it joins the chat again at once (`#holdAcrossLinks`). */
  #viewInstance: string | undefined;
  /** Another number for each link that came and went: what was asked on one says nothing of the view on the next. */
  #link = 0;
  /** The open's own `open` call has answered: from then on a view let go is taken back with a call of its own. */
  #openAnswered = false;
  /** The page keeps this chat while no pane shows it, holding no view (see `park`). */
  #parked = false;
  /** Events were missed and not read again yet: at once, or, while no pane shows it, in its turn. */
  #missed: { readonly instanceChanged: boolean } | null = null;
  /** The state asked for as the link `link` came (`STATE_AT_ONCE_MS`): events found missing then need no second one. */
  #stateOfLink: {
    readonly link: number;
    readonly threadId: ThreadId | null;
    readonly read: Promise<void>;
  } | null = null;
  /** Events before the subscription is acknowledged are the server's replay: history, not new requests. */
  #live = false;
  /**
   * The server's replay at the open, for the open's trace (#2768): how many events came before the subscription was
   * acknowledged, and their size as JSON. A slow link shows the subscription waiting on them.
   */
  #replayEvents = 0;
  #replayBytes = 0;
  /** The replay held a turn's end: its turn may be newer than the file's window (see `#open`). */
  #replayEndedTurn = false;
  /** When the last live event came (`Date.now()`), how many came, and of which kind the last was: the quiet check's. */
  #lastEventAt = Date.now();
  #liveEvents = 0;
  #lastEventKind = "none";
  /** The quiet check's timer while the chat is live (`#checkQuiet`), and whether a check is on its way. */
  #quietTimer: ReturnType<typeof setInterval> | undefined;
  #checkingQuiet = false;
  #commands: Promise<readonly ChatHostCommand[]> | null = null;
  /** The roles Ctrl+P walks, in omp's `cycleOrder`, as last read; empty until read. */
  #roleOrder: readonly string[] = [];
  /** The server answers no role methods (it predates them): Ctrl+P says so instead of failing. */
  #noRoles = false;
  readonly #stopResync: () => void;
  /** Stops following the link for what a dropped link lets go (`#holdAcrossLinks`). */
  readonly #stopRelink: () => void;
  /** Told each time this chat is open for this page on the server (`onHeld`): the embed gives its tools then. */
  readonly #heldListeners = new Set<() => void>();
  /**
   * Whether the server has answered this page's open of the chat on the current link: not before that open answers,
   * nor once the link drops (which lets go of the view), the chat is kept unshown, or the chat is found gone. The server
   * takes a page's tools only for a chat the page holds open.
   */
  #held = false;
  /** Stops following when the app continues this chat after a usage limit (#2781). */
  #stopContinue: (() => void) | null = null;
  /** Stops following this chat's usage pause (#2781 part 3). */
  #stopUsagePause: (() => void) | null = null;
  /** The services this chat started that are shared by themselves (#2788), followed. */
  #services: ReturnType<typeof followChatServices> | null = null;
  /** The chat's own folder on the server (`localFolder`), with the chat it was asked for. */
  #localFolder: { readonly threadId: ThreadId; readonly folder: Promise<FolderPath> } | null = null;
  /** The app's client: the pane opens a page the chat wrote through its shares (#2836). */
  readonly client: AppClient;
  readonly target: ChatTarget;
  readonly #program: RunsOn;
  /** The folder the chat works in: `@` mentions search it, and a new chat's welcome names it. */
  readonly folder: FolderPath;

  /** An open not live within 2 minutes of its start is reported stuck, with the steps it reached (the slow-load alarm). */
  #openWatch: OpenWatch | null = null;
  /** The models' names as last read (`models`), and when. */
  #models: { readonly at: number; readonly read: Promise<readonly ChatModel[]> } | null = null;
  /** Ends this chat's place among the page's open chats (`openInPage`), at `dispose`. */
  readonly #closeInPage: () => void;
  readonly #stopLeaving: () => void;
  /** Whether this browser keeps what the chat showed beyond its file; undefined until that is read. */
  #leftKept: boolean | undefined;
  /** The newest entry of the copy this browser keeps of the chat's file; null for none. */
  #copyEnd: string | null = null;

  /** The pane's name for the chat: what a new one has on its way is kept under it until it has an id. */
  #paneChat: string;
  /** Nobody sees it any more, and it goes on until its first message is sent (`leaves`). */
  #isLeft = false;
  #beginsPersistent: boolean;
  readonly #sender: MessageSender;
  /** The open's answer, for what waits for it (`#whenTaken`). */
  #openTaken = (): void => undefined;
  #openFailed: (failure: unknown) => void = () => undefined;
  readonly #openAnswer = new Promise<void>((resolve, reject) => {
    this.#openTaken = resolve;
    this.#openFailed = reject;
  });

  /** `paneChat` names the pane's chat: a new chat's unsent text is kept under it until the chat has an id. */
  constructor(client: AppClient, target: ChatTarget, folder: FolderPath, paneChat: string) {
    this.client = client;
    this.#paneChat = paneChat;
    this.newChatKey = paneChat;
    this.#openAnswer.catch(() => undefined);
    this.#sender = this.#newSender();
    this.target = target;
    this.#beginsPersistent = target.kind === "new" && isNotedAgent(paneChat);
    this.folder = folder;
    this.#threadId = target.kind === "existing" ? target.threadId : null;
    this.#sessionFile = target.kind === "existing" ? target.sessionFile : null;
    if (this.#sessionFile === null) this.#shown.resolve();
    this.#program = new RunsOn(
      client,
      this.store,
      target.kind === "new" ? target.harness : harnessOf(target.threadId),
    );
    this.#closeInPage = openInPage(this);
    this.#stopLeaving = asPageGoes(() => this.#keepAsLeft());
    this.#draft =
      target.kind === "existing"
        ? new ChatDraft(client, target.threadId)
        : ChatDraft.forNewChat(client, paneChat);
    // A window that takes the newest rows off the screen says so, with what read it (the phone's newest messages vanished
    // after it came back, 2026-12-22; the web reads windows the same way).
    this.store.onTailLost = (lost) =>
      this.client.noteTrace({
        marks: {
          lost: lost.lost,
          before: lost.before,
          after: lost.after,
          window: lost.window,
          live_kept: lost.liveKept,
          working: this.store.getSnapshot().working ? 1 : 0,
        },
        gaps: [],
        supported: ["rows-dropped", this.#windowCause, ...clientTags()],
      });
    // Not with the message's first showing: one that comes back is in the box of a chat that no list has.
    if (target.kind === "new")
      this.store.subscribe(() => {
        if (!this.store.hasMessages) return;
        this.#draft.leaveNewChatKey();
        this.#program.fix();
      });
    this.store.onNoBox = (sent) => backToBox(this, [sent]);
    this.store.onSentFound = () => void this.#refreshState().catch(() => undefined);
    this.store.onSentOver = () => this.#keepAsLeft(true);
    // A gap in the event stream: the file holds what was missed, and omp's state says whether a turn started or ended.
    // A server that restarted without the chat's omp (its omp ended with the old server) no longer has the chat open:
    // the pane opens it afresh from its file, as after an open the link dropped under, so no reply shows as still going;
    // a new chat with nothing in it yet starts again in its place, keeping what is typed. One that kept it (a chat whose
    // omp outlived the old server) is joined again (`#holdAcrossLinks`). The subagents are read again too: a subagent
    // whose end was sent while the link was down showed as running until the page was reloaded.
    this.#stopResync = client.onResync((event) => {
      const instanceChanged = event.reason === "instance-changed";
      // The chat may still be opening: what it asked may be answered by now, and is of before.
      const opening = this.#subscription === null && this.#early?.threadId;
      if (
        opening
          ? !event.stream?.endsWith(`/${opening}`)
          : event.stream !== this.#subscription?.stream
      )
        return;
      if (instanceChanged || event.reason === "stale-resume") this.store.newsLost();
      // The server had the events after the last one heard no more, and the stream is followed anew only now: the state
      // asked for as the link came is from before that, and what omp told between the two was in neither, for good.
      if (event.reason === "stale-resume" && (this.#subscription?.lastSeq ?? 0) > 0)
        this.#stateOfLink = null;
      if (opening) this.#missedAtOpen = { instanceChanged };
      else this.#readAgain(instanceChanged);
    });
    this.shown = new ShownSaid({
      client,
      device: clientTags().join("-"),
      now: () =>
        this.#threadId === null || !this.#live || this.#subscription === null
          ? null
          : { threadId: this.#threadId, arrived: this.#subscription.lastSeq },
      drawn: () =>
        this.#drawn === this.store.getSnapshot() && this.store.pendingDraw.frameMs === null,
      rests: () => !this.store.getSnapshot().working,
      catchUp: (where) => {
        if (this.#disposed) return;
        if (where === "not-drawn") this.store.redraw();
        else if (where === "lost") this.#readAgain(false);
        else this.#openAfresh();
      },
    });
    this.#stopRelink = this.#holdAcrossLinks();
  }

  /**
   * Events of this chat were missed: its newest messages, its state, its agents and what omp asks are read again. A
   * question asked meanwhile showed nowhere while omp waited for it, and one answered on another device stayed.
   */
  #readAgain(instanceChanged: boolean): void {
    this.#missed = {
      instanceChanged: instanceChanged || this.#missed?.instanceChanged === true,
    };
    if (this.#parked) inTurn(this.client, () => this.#readMissed());
    else this.#readMissedSoon();
  }

  readonly #readMissedSoon = oneAtATime(() => this.#readMissed());

  async #readMissed(): Promise<void> {
    const missed = this.#missed;
    this.#missed = null;
    if (missed !== null && !this.#disposed) await this.#readNow(missed.instanceChanged);
  }

  #readNow(instanceChanged: boolean): Promise<void> {
    const asked = this.#stateOfLink?.link === this.#link ? this.#stateOfLink : null;
    this.#stateOfLink = null;
    const { model } = this.store.getSnapshot();
    const of = asked === null ? this.#threadId : asked.threadId;
    const state = asked?.read ?? this.#stateFirst();
    this.#catchUpLive();
    void afterStates().then(() => {
      if (!this.#disposed) this.#refreshWindow("resync");
    });
    return state.then(
      async () => {
        if (instanceChanged) {
          await this.#holdAgain();
          this.#asksNextLink();
        }
        const threadId = this.#threadId;
        if (threadId === null || this.#disposed) return;
        this.#readRequests(threadId).catch(() => undefined);
        this.#readModes().catch(() => undefined);
        // Picked elsewhere meanwhile, a model stood there under the role of the one before.
        if (this.store.getSnapshot().model?.id !== model?.id)
          this.#refreshRole().catch(() => undefined);
        await this.#followAgents(threadId).catch(() => undefined);
      },
      async (failure: unknown) => {
        // One begun again meanwhile is another chat to the server.
        if (this.#disposed || of === null || of !== this.#threadId) return;
        if (!notOpenOnServer(failure)) {
          if (instanceChanged) this.#asksNextLink();
          return;
        }
        this.#viewTaken = false;
        this.#held = false;
        if (await this.#renewEmpty(of).catch(() => false)) return;
        if (this.#disposed) return;
        this.#openAfresh();
      },
    );
  }

  /**
   * The new server went with its link before it gave the view: nothing tells of that server once more, so the next link
   * asks it (`#holdAcrossLinks`).
   */
  #asksNextLink(): void {
    if (this.#viewInstance !== this.client.instanceId) this.#missed = { instanceChanged: true };
  }

  #openAfresh(): void {
    // Ended here, so the pane's fresh open makes a new controller instead of taking this one back from its cache.
    this.store.setPhase("ended");
    this.#askPane({ kind: "reopen", by: "link" });
  }

  /** What the view drew last, and what this chat says of it to the server (`shownReport.ts`). */
  #drawn: ChatSnapshot | null = null;
  readonly shown: ShownSaid;

  /** The view follows the chat's end, or its reader is further up. */
  readonly noteFollows = (follows: boolean): void => {
    this.#readerAbove = !follows;
  };

  readonly #sendingListeners = new Set<() => void>();

  /** Hears each message sent from here, at the press: whoever sends one wants to see it, and its reply. */
  readonly onSending = (listener: () => void): (() => void) => {
    this.#sendingListeners.add(listener);
    return () => this.#sendingListeners.delete(listener);
  };

  /** The view has `snapshot` on the screen. */
  readonly noteShown = (snapshot: ChatSnapshot): void => {
    this.#drawn = snapshot;
    this.shown.note();
  };

  /** The chat's unsent text. A new chat's is kept from the start, under its pane, and under its id once it has one. */
  get draft(): ChatDraft {
    return this.#draft;
  }

  readonly #insertListeners = new Set<(text: string) => void>();

  /** Puts `text` into the chat's message box at its caret (the Files panel's Mention in chat, #2782). */
  insertText(text: string): void {
    for (const listener of this.#insertListeners) listener(text);
  }

  /** The message box hears text asked into it; returns the stop. */
  onInsertText(listener: (text: string) => void): () => void {
    this.#insertListeners.add(listener);
    return () => this.#insertListeners.delete(listener);
  }

  get threadId(): ThreadId | null {
    return this.#threadId;
  }

  /** The program that runs the chat, by its name on the server; undefined for omp. */
  get harness(): string | undefined {
    return this.#program.harness;
  }

  /** Whether the chat's program can do this of what the app offers: what it cannot is not offered, nor asked for. */
  can(feature: ChatFeature): boolean {
    return this.#program.can(feature);
  }

  /** Whether the chat is open for this page on the server (`#held`): the embed gives its tools only then. */
  get held(): boolean {
    return this.#held;
  }

  /** The chat's session file once omp named it; a new chat's is named when it opens, and written with omp's first reply. */
  get sessionFile(): SessionFilePath | null {
    return this.#sessionFile;
  }

  /** A chat started here from nothing (New chat), as against a saved one opened again. */
  get isNew(): boolean {
    return this.target.kind === "new";
  }

  /** What a new chat's box is kept under until something is said in it. */
  readonly newChatKey: string;

  /** Whether this new chat becomes a persistent agent with its first message (`NewChatChoices`); the tab keeps it. */
  get beginsPersistent(): boolean {
    return this.#beginsPersistent;
  }
  set beginsPersistent(is: boolean) {
    this.#beginsPersistent = is;
    noteAgent(this.#paneChat, is);
  }

  /** Once something is asked in it: one left with nothing said is no agent. */
  #becomesPersistent(): void {
    const threadId = this.#threadId;
    if (!this.beginsPersistent || threadId === null) return;
    this.beginsPersistent = false;
    beginPersistent(this.client, threadId, this.store);
  }

  /** What this chat's live runs settle with that may need you: a turn done or failed, omp gone. */
  onAttention(listener: (attention: Attention) => void): () => void {
    this.#attentionListeners.add(listener);
    return () => {
      this.#attentionListeners.delete(listener);
    };
  }

  /**
   * Opens the chat for this pane. A failure is said in the transcript, with what to do: Try again, or New chat for a
   * chat the server no longer has or whose omp stopped as it started. An open the link to the server dropped under is
   * made afresh by itself once the link is back. A pane that went away meanwhile says nothing. `newChatIfGone`: for a
   * chat a page was asked to open by its id, when the server says the chat is not there at all (`chatIsGone`) nothing is
   * said and the pane is asked for a new chat in its place; any other failure is said as above.
   */
  async open({ newChatIfGone = false }: { readonly newChatIfGone?: boolean } = {}): Promise<void> {
    this.#sender.resume();
    try {
      await this.#open();
    } catch (failure) {
      this.#shown.resolve();
      this.#dropEarly();
      this.#openFailed(lostWithTheLink(failure) || this.#isLeft ? new OpensAgain() : failure);
      this.#isGone = chatIsGone(failure);
      if (this.#disposed) return;
      if (newChatIfGone && chatIsGone(failure)) {
        // What was typed in the chat just before its tab was left (this browser's copy is read first, as the box reads it)
        // goes into the new chat's box: the server may not have had it yet.
        const typed = await this.#draft.load().catch(() => "");
        if (this.#disposed) return;
        this.store.setPhase("ended");
        this.startNewChat(typed);
        return;
      }
      this.store.addNotice(openFailureText(failure), "error", openFailureAction(failure));
      this.store.setPhase("ended");
      if (lostWithTheLink(failure)) this.#reopenWhenLinked();
    }
  }

  /** The pane hears what to do for a chat that could not open; returns the stop. */
  onPaneAsk(listener: (ask: PaneAsk) => void): () => void {
    this.#paneListeners.add(listener);
    return () => this.#paneListeners.delete(listener);
  }

  /** Try again on a chat that could not open: the pane opens it afresh, with a new controller. */
  reopen(): void {
    this.#askPane({ kind: "reopen", by: "person" });
  }

  /** The pane opened this chat afresh by itself often enough (`LinkReopens`): the chat says so, with Try again. */
  notReopened(): void {
    if (this.store.getSnapshot().notices.some((notice) => notice.action === "reopen")) return;
    this.store.addNotice("This chat stopped, and could not be opened again.", "error", "reopen");
  }

  /** New chat in place of a chat that could not open; `draft`: the text typed in this one, for the new chat's box. */
  startNewChat(draft?: string): void {
    this.#askPane({ kind: "new-chat", ...(draft === undefined || draft === "" ? {} : { draft }) });
  }

  /** Whether this new chat can still run on another program (`runOn`): its first message fixes it. */
  get programOpen(): boolean {
    return this.isNew && !this.#program.fixed;
  }

  /** This new chat, nothing said in it yet, runs on another program: it is opened again there. */
  runOn(program: string): void {
    this.#askPane({ kind: "run-on", program });
  }

  /** Shows one of the chat's helpers in the chat's place; without an id the first of its list: one that works, else the last. */
  openHelper(id = this.store.getSnapshot().agents[0]?.id): void {
    if (id === undefined) return;
    const file = this.store.getSnapshot().agents.find((agent) => agent.id === id)?.sessionFile;
    this.#askPane({ kind: "helper", id, file: SessionFilePath.safeParse(file).data ?? null });
  }

  #askPane(ask: PaneAsk): void {
    for (const listener of [...this.#paneListeners]) listener(ask);
  }

  /** Once the link to the app's server is open again (at once when it already is), the pane opens the chat afresh. */
  #reopenWhenLinked(): void {
    let heard = false;
    const stop = this.client.onConnectionState((event) => {
      if (heard || event.state !== "open") return;
      heard = true;
      // The state may be said while `onConnectionState` is still being set up: the stop is called after it returns.
      queueMicrotask(() => {
        stop();
        this.#stopReopenWait = undefined;
        if (!this.#disposed) this.#askPane({ kind: "reopen", by: "link" });
      });
    });
    this.#stopReopenWait = stop;
  }

  async #open(): Promise<void> {
    noteStep("opens chat");
    notePlace({ chat: this.target.kind === "existing" ? this.target.threadId : null });
    if (this.#openStartedAt === null) {
      this.#openStartedAt = performance.now();
      this.#openWatch = watchOpen(this.client, clientTags(), () => this.#marks);
    }
    this.#openFrames = watchFrames(() => {
      if (document.visibilityState === "hidden") this.#hiddenDuringOpen = true;
    });
    const chat = this.client.port(ChatSessionPort);
    // The server's open goes out at once, beside the read of the file's window: the chat's omp starts, or the running
    // one is joined, while its file is read (#2768). The subscription still waits for the window, so live events follow
    // it. Awaited below; a failure meanwhile is not left unhandled.
    const opening = this.#program.open((asked) =>
      chat.open(
        this.target.kind === "existing"
          ? { threadId: this.target.threadId, ...asked }
          : {
              folderPath: this.target.folder,
              start: "new",
              ...(this.target.harness === undefined ? {} : { harness: this.target.harness }),
              ...asked,
            },
      ),
    );
    opening.catch(() => undefined);
    // A chat opened by its id goes live in one round trip where the server lets the chat's requests go beside its open
    // (`host.open-early`): the subscription and the setup go now; their events wait for the window (`#early.held`).
    if (this.target.kind === "existing" && this.client.hasCapability("host.open-early"))
      this.#early = this.#goLive(this.target.threadId, true);
    if (this.#sessionFile !== null) {
      // A chat opened before shows what this browser kept of it at once; then only what the file has after it is read
      // (`host.window-since`), or its whole window on an older server.
      const threadId = this.#threadId;
      const [kept, left] =
        threadId === null ? [] : await Promise.all([cachedWindow(threadId), leftOf(threadId)]);
      this.#leftKept = left !== undefined;
      this.#copyEnd = kept?.entries.at(-1)?.id ?? null;
      if ((kept !== undefined || left !== undefined) && !this.#disposed) {
        const { entries, hasOlder } = kept ?? { entries: [], hasOlder: false };
        this.store.takeUp(left ?? null, entries, hasOlder);
        this.#shown.resolve();
        this.#mark("kept_window_ms");
      }
      const fromFile = this.#reloadWindow();
      try {
        await fromFile;
      } catch (failure) {
        // The open went out already: the view it took goes with the failure.
        opening.then(
          (opened) => {
            this.#viewTaken = true;
            return this.#releaseView(opened.threadId);
          },
          () => undefined,
        );
        throw failure;
      }
      this.#shown.resolve();
      this.#mark("file_window_ms");
    }
    const opened = await opening;
    this.#viewTaken = true;
    this.#viewInstance = this.client.instanceId;
    this.#openAnswered = true;
    this.#mark("open_ms");
    if (this.#disposed) {
      await this.#releaseView(opened.threadId);
      return;
    }
    // Kept by the page before its open answered: it holds no view while no pane shows it.
    if (this.#parked) void this.#releaseView(opened.threadId);
    this.#threadId = opened.threadId;
    if (!this.#isLeft) notePlace({ chat: opened.threadId });
    if (this.target.kind === "new") {
      if (!this.#isLeft) this.#draft.keepFor(opened.threadId);
      unsentMessages.begun(
        newChatHome(this.#paneChat),
        threadHome(opened.threadId),
        this.target.harness,
      );
    }
    this.#sessionFile = opened.sessionFile;
    this.#openTaken();
    if (!this.#parked) this.#tellHeld();
    // Opened by its id alone (a chat from the list of what runs in every folder, a link on the dashboard): the open named
    // the file, whose window is read now, before the subscription, as when the file was known at the start. Without it a
    // saved chat that was not running showed no messages. A chat omp moved to another file opens as its newest copy,
    // whose window is read in place of the old file's.
    if (
      this.target.kind === "existing" &&
      opened.sessionFile !== null &&
      (!this.#windowRead || this.#windowFile !== opened.sessionFile)
    ) {
      try {
        await this.#reloadWindow();
      } catch (failure) {
        await this.#releaseView(opened.threadId);
        throw failure;
      }
      if (this.#disposed) {
        await this.#releaseView(opened.threadId);
        return;
      }
    }
    // A chat opened by its id that holds nothing yet (a host's panel keeps the id of a chat nothing was written in): the
    // folder it runs in is asked of the server's list of running chats, for a new chat to start there if it is lost.
    if (this.target.kind === "existing" && this.store.getSnapshot().entries.length === 0)
      void this.#learnFolder(opened.threadId);
    // What went beside the open serves when the open kept the chat's id; a chat the open found moved goes live now, under
    // its new id, and what went early is let go.
    const early = this.#early;
    const kept = early !== null && early.threadId === opened.threadId;
    if (early !== null && !kept) this.#dropEarly();
    const { subscribing, setup } = kept ? early : this.#goLive(opened.threadId, false);
    if (kept) {
      // The window is in the store: the events heard meanwhile follow it, in order, and the next ones go straight on.
      const held = early.held ?? [];
      early.held = null;
      for (const [payload, seq] of held) this.#onEvent(payload, seq);
      this.#marks.early_events = held.length;
    }
    this.#subscription = await subscribing;
    this.#early = null;
    if (this.#disposed) {
      await this.#subscription.unsubscribe();
      return;
    }
    this.#live = true;
    this.#quietTimer ??= setInterval(() => {
      this.#checkQuiet().catch(() => undefined);
    }, QUIET_EVERY_MS);
    this.#mark("subscribed_ms");
    // A turn that ended after the file's window was read came in the replay with no omp entry ids: the window is read
    // once more for it. Turns the window held already need nothing (#2768). A long chat's history is gone from the
    // server's replay (it keeps the last events only): what was written between the window's read and this subscription
    // (a reply that ended just then) came neither in the window nor in a replay, so the window is read once more too.
    if (this.#subscription.historyLost) this.#catchUpLive();
    if (this.#subscription.historyLost || (this.#replayEndedTurn && this.store.beyondWindow))
      this.#refreshWindow("history-lost");
    await setup;
    if (this.#disposed) return;
    this.store.setPhase("live");
    this.#mark("live_ms");
    const missed = this.#missedAtOpen;
    this.#missedAtOpen = null;
    if (missed !== null) this.#readAgain(missed.instanceChanged);
    // A message the chat has no copy of yet, after the turns the server told again: only the state read now says
    // whether its own turn is to come. And with the history gone, what the server told between the state's first read and
    // the subscription reached nobody: a message put in the queue then stood nowhere.
    else if (this.#subscription.historyLost || this.store.pendingDraw.sending)
      this.#refreshState().catch(() => undefined);
    this.#sender
      .takeBackLeft(opened.threadId, (messages) => {
        backToBox(this, messages);
        this.store.toast(TAKEN_BACK, "info");
      })
      .catch(() => undefined);
    this.#reportTimes();
    // The next older window is read ahead once the open's own work is through, so scrolling up shows it at once; and
    // what the file holds after the newest entry shown is read once more (`#catchUp`).
    this.#stopFirstAhead = whenLinkQuiet(this.client, () => {
      // Not on a link measured slow (`READ_AHEAD_LEAST_KB_PER_S`): a chat opened and left made the next open wait behind
      // its read ahead. Scrolling up still reads ahead (`loadOlder`).
      if ((this.client.kbPerSecond ?? Number.POSITIVE_INFINITY) >= READ_AHEAD_LEAST_KB_PER_S)
        this.#readAhead();
      void this.#catchUp();
    });
    const unshown = (what: string) => (failure: unknown) => {
      if (this.#disposed) return;
      this.store.addNotice(
        `${what}: ${failure instanceof Error ? failure.message : String(failure)}`,
        "warning",
      );
    };
    // A read the link dropped under (the phone locked right after the chat opened, its link dead on waking) is made once
    // more on the new link, which it waits for, as the window's is (#2813).
    const onTheLink = async <T>(read: () => Promise<T>): Promise<T> => {
      try {
        return await read();
      } catch (failure) {
        if (
          this.#disposed ||
          !(failure instanceof AppFailure && failure.appError.code === "unavailable")
        )
          throw failure;
        return read();
      }
    };
    // The dialogs the server still holds open, read once the subscription holds, so one opened since comes as an event
    // (a replayed history cannot tell open dialogs from answered ones). They come beside the box, not before it (#2768).
    onTheLink(() => this.#readRequests(opened.threadId)).catch(
      unshown("The questions waiting in this chat are not shown"),
    );
    // What the chat's extensions show beside the box (#2842): the server keeps the latest of each, and a change since the
    // read comes as an event, as the dialogs' do.
    onTheLink(() => chat.uiState({ threadId: opened.threadId }))
      .then((state) => {
        if (!this.#disposed) this.store.restoreUiState(state.map((item) => item.event));
      })
      .catch(unshown("What this chat's extensions show is not shown"));
    onTheLink(() => this.#followAgents(opened.threadId)).catch(
      unshown("This chat's subagents are not shown"),
    );
    onTheLink(() => this.#readModes()).catch(unshown("Plan mode and the goal are not shown"));
    onTheLink(() => this.#refreshRole()).catch(() => undefined);
    this.#followContinue();
    this.#followUsagePause();
    this.#followServices();
  }

  /** The services this chat starts that are shared by themselves (#2788): the chat's one row of them. */
  #followServices(): void {
    this.#services ??= followChatServices(
      this.client,
      () => this.#threadId,
      (services) => this.store.setServices(services),
    );
  }

  /** A service's link in the chat was followed: its ticket is taken, so a new one is made. */
  shareLinkUsed(shareId: string): void {
    this.#services?.used(shareId);
  }

  /** The questions omp waits on now, in place of the ones shown. */
  async #readRequests(threadId: ThreadId): Promise<void> {
    const shown = this.store.getSnapshot().requests;
    const open = await this.client.port(ChatSessionPort).openRequests({ threadId });
    if (this.#disposed) return;
    this.store.restoreRequests(open.map((item) => item.request).filter(isHostDialogRequest), shown);
  }

  /** omp's plan mode and the chat's goal, as they are when the chat opens and after events were missed. */
  async #readModes(): Promise<void> {
    const [plan, goal] = await Promise.all([
      this.can("plan") ? this.#request("get_plan_mode", {}) : null,
      this.can("goal") ? this.#request("goal", { op: "get" }) : null,
    ]);
    if (this.#disposed) return;
    if (plan !== null) this.store.setPlanMode(plan);
    if (goal !== null) this.store.setGoal(goal.goal);
  }

  /**
   * When the app continues this chat by itself after a usage limit (#2781): read, then followed, and read again after an
   * outage, as a limit reached meanwhile stood without its time. A change heard while it is read is newer than the
   * answer. A server older than this has neither, and the row offers Retry alone.
   */
  #followContinue(): void {
    let changes = 0;
    const stopChanges = follow(
      this.client.subscribe(SessionFileStore, "continueChanged"),
      (change) => {
        if (change.id !== this.#threadId) return;
        changes += 1;
        this.store.setContinuesAt(change.continuesAt);
      },
    );
    const read = (): void => {
      const before = changes;
      this.client
        .port(SessionFileStore)
        .listContinuing({ folder: this.folder })
        .then((listed) => {
          if (this.#disposed || changes !== before) return;
          const mine = listed.chats.find((chat) => chat.id === this.#threadId);
          this.store.setContinuesAt(mine?.continuesAt ?? null);
        })
        .catch(() => undefined);
    };
    const stopOutages = this.#afterOutage(read);
    this.#stopContinue = () => {
      stopChanges();
      stopOutages();
    };
    read();
  }

  /** Runs `read` after each outage: for a chat no pane shows, once nobody waits for anything. Returns the stop. */
  #afterOutage(read: () => void): () => void {
    return this.client.onOutage(() => {
      const free = this.#parked ? whenNoneWaits(this.client) : Promise.resolve();
      void free.then(read);
    });
  }

  /**
   * This chat's usage pause (#2781 part 3): read, then followed, as the continue above, and read again after an outage:
   * a pause that came meanwhile stood without its reason. A chat a usage rule or its own budget holds has no mark (#2836,
   * #14), so its hold is read from the held chats' queue. A server older than this has neither, and the chat's menu does
   * not offer it.
   */
  #followUsagePause(): void {
    if (!this.can("limits")) return;
    const stopChanges = follow(
      this.client.subscribe(SessionFileStore, "usagePauseChanged"),
      (change) => {
        if (change.id !== this.#threadId) return;
        this.#usagePauseChanges += 1;
        // A chat a usage rule holds has a hold and no mark (#2836); neither, and it has no usage pause.
        this.store.setUsagePause(
          change.percent === null && change.hold === null
            ? null
            : { percent: change.percent, hold: change.hold },
        );
      },
    );
    const stopOutages = this.#afterOutage(() => this.#readUsagePause());
    this.#stopUsagePause = () => {
      stopChanges();
      stopOutages();
    };
    this.#readUsagePause();
  }

  /** The link was lost while the chat opened, and events with it (`onResync`): all is read again once it is open. */
  #missedAtOpen: { readonly instanceChanged: boolean } | null = null;

  /** How often this chat's usage pause changed: a change heard while it is read is newer than the answer. */
  #usagePauseChanges = 0;

  #readUsagePause(): void {
    const changes = this.#usagePauseChanges;
    this.client
      .port(SessionFileStore)
      .listUsagePauses({ folder: this.folder })
      .then(async (listed) => {
        if (this.#disposed || changes !== this.#usagePauseChanges) return;
        const mine = listed.chats.find((chat) => chat.id === this.#threadId);
        if (mine !== undefined) {
          this.store.setUsagePause({ percent: mine.percent, hold: mine.hold });
          return;
        }
        const queued = await this.client
          .port(ChatSessionPort)
          .usageQueue({})
          .catch(() => null);
        if (this.#disposed || changes !== this.#usagePauseChanges) return;
        const held = queued?.chats.find((chat) => chat.id === this.#threadId);
        this.store.setUsagePause(held === undefined ? null : { percent: null, hold: held.hold });
      })
      .catch(() => undefined);
  }

  /** × on a notice: it goes, and the server brings it to no page that opens the chat again (an older one still does). */
  closeNotice(id: number): void {
    if (this.store.getSnapshot().notices.find((notice) => notice.id === id)?.services !== undefined)
      this.#services?.close();
    const seqs = this.store.dismissNotice(id);
    if (this.#threadId === null || seqs.length === 0) return;
    this.client
      .port(ChatSessionPort)
      .closeNotice({ threadId: this.#threadId, seqs: [...seqs] })
      .catch(() => undefined);
  }

  /** "Don't continue": the app leaves this chat stopped after its usage limit (#2781). */
  async cancelContinue(): Promise<void> {
    const threadId = this.#threadId;
    if (threadId === null) return;
    await this.client.port(ChatSessionPort).cancelContinue({ threadId });
  }

  /**
   * Marks this chat to pause when its provider's 5-hour usage reaches `percent`, or unmarks it (`null`) (#2781 part 3).
   * The server keeps the mark, so every device sees it.
   */
  async setUsagePause(percent: number | null): Promise<void> {
    const threadId = this.#threadId;
    if (threadId === null)
      throw new Error("Send a first message, then set the chat's usage pause.");
    await this.client.port(ChatSessionPort).setUsagePause({ threadId, percent });
  }

  /** Each 5-hour window of the accounts it spends, split among the chats that used it, an estimate (#14). */
  async usageShares(): Promise<UsageSharesResult> {
    const { harness } = this;
    try {
      return await this.client
        .port(ChatSessionPort)
        .usageShares(harness === undefined ? {} : { harness });
    } catch (failure) {
      throw olderServer(failure, "count each chat's part of the window");
    }
  }

  /** The chats' own budgets of their provider's 5-hour window (#14). */
  async usageBudgets(): Promise<UsageBudgetsResult> {
    try {
      return await this.client.port(ChatSessionPort).usageBudgets({});
    } catch (failure) {
      throw olderServer(failure, "keep a chat's budget");
    }
  }

  /**
   * Queues a message for this chat (#14): the server sends it when the chat is free, after its provider's window resets,
   * or at a time, and the dashboard's Tasks list it until then.
   */
  async queueTask(text: string, when: TaskWhen): Promise<void> {
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("Send a first message, then queue more for later.");
    try {
      await addTask(this.client, { text, target: { kind: "chat", threadId }, when });
    } catch (failure) {
      throw olderServer(failure, "queue messages for later");
    }
  }

  /**
   * Gives this chat its own budget (#14): it pauses, as `/pause`, once its part of its provider's 5-hour window reaches
   * `percent`, and goes on when the window resets; null removes it. The server keeps it, so every device sees it.
   */
  async setUsageBudget(percent: number | null): Promise<void> {
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("Send a first message, then give the chat a budget.");
    try {
      await this.client.port(ChatSessionPort).setUsageBudget({ threadId, percent });
    } catch (failure) {
      throw olderServer(failure, "keep a chat's budget");
    }
  }

  /**
   * The chat's subscription and setup, sent together for `threadId`. The setup goes out with the subscription, not after
   * its answer (#2768): none of it needs the subscription, so the chat is live a round trip sooner, and the store's marks
   * judge a state read asked before the replay (`setState`). The answers come together: the chat is live after the
   * slowest, not after their sum (#2760). omp's ask tool then sends all its questions in one request, with their
   * checkboxes and typed answers; without the ask dialog, omp asks each question as a plain choice, which still works.
   */
  #goLive(threadId: ThreadId, hold: boolean): OpenLive {
    const chat = this.client.port(ChatSessionPort);
    // Events wait while `held` is a list (sent beside the open, before the window is in the store); a subscription let go
    // (`dropped`) hears nothing more.
    const heard: { held: [payload: ChatSessionEvent, seq: number][] | null; dropped: boolean } = {
      held: hold ? [] : null,
      dropped: false,
    };
    const subscribing = this.client.subscribe(ChatSessionPort, "event", {
      scope: threadId,
      afterSeq: 0,
      onEvent: (payload, seq) => {
        if (heard.dropped) return;
        if (heard.held === null) this.#onEvent(payload, seq);
        else heard.held.push([payload, seq]);
      },
    });
    const marked = <T>(mark: string, step: Promise<T>): Promise<T> =>
      step.then((value) => {
        this.#mark(mark);
        return value;
      });
    const setup = Promise.all([
      marked("event_options_ms", chat.setEventOptions({ threadId, messageUpdates: "delta" })),
      marked("ask_dialog_ms", this.#askInCards()),
      marked("state_ms", this.#refreshState()),
    ]);
    // Awaited after the subscription; a failure meanwhile is not left unhandled.
    subscribing.catch(() => undefined);
    setup.catch(() => undefined);
    return Object.assign(heard, { threadId, subscribing, setup });
  }

  /**
   * omp's ask tool sends all its questions in one request from now on, and its question form comes as one card (omp
   * 18.18.3); a host that predates that one refuses, and omp asks field by field.
   */
  async #askInCards(): Promise<void> {
    if (!this.can("questions")) return;
    await Promise.all([
      this.#request("set_ask_dialog", { enabled: true }).catch(() => undefined),
      this.#request("set_form_dialog", { enabled: true }).catch(() => undefined),
    ]);
  }

  /** Lets go of what went beside an open that did not take it (the chat moved, or the open failed). */
  #dropEarly(): void {
    const early = this.#early;
    this.#early = null;
    if (early === null) return;
    early.dropped = true;
    void early.subscribing.then(
      (subscription) => subscription.unsubscribe().catch(() => undefined),
      () => undefined,
    );
  }

  #mark(step: string): void {
    this.#marks[step] ??= Math.round(
      performance.now() - (this.#openStartedAt ?? performance.now()),
    );
  }

  /**
   * The steps of this open and when each ended, into the server's log as a `trace` line (numbers only), so a slow
   * open shows where its time went: the browser's copy shown, the file's window, the server's open, the subscription,
   * omp's first answers (`state_ms`: a new omp's start), and the box usable; with the page's frames meanwhile (a long
   * frame is the page busy, so a step that waited on it took long without the server being slow).
   */
  #reportTimes(): void {
    this.#openWatch?.live();
    const frames = this.#openFrames?.stop();
    this.#openFrames = null;
    const send = (): void => this.#sendTimes(frames);
    // A chat with rows not painted yet waits for them a while, so the line says when the reader saw the chat.
    if (this.#marks.drawn_ms !== undefined || this.store.getSnapshot().entries.length === 0) {
      send();
      return;
    }
    const timer = setTimeout(() => {
      this.#timesHeld = null;
      send();
    }, DRAWN_WAIT_MS);
    this.#timesHeld = { timer, send };
  }

  /**
   * The frame this chat's rows first painted in (the pane calls it from the frame after the rows' layout): the open's
   * `drawn_ms`, when the reader first saw the chat, from the browser's copy or from the file's window.
   */
  noteDrawn(): void {
    if (this.#openStartedAt === null || this.#marks.drawn_ms !== undefined) return;
    this.#mark("drawn_ms");
    const held = this.#timesHeld;
    if (held === null) return;
    this.#timesHeld = null;
    clearTimeout(held.timer);
    held.send();
  }

  #sendTimes(frames: ReturnType<ReturnType<typeof watchFrames>["stop"]> | undefined): void {
    const marks = {
      ...this.#marks,
      ...(frames === undefined ? {} : frameMarks(frames)),
      new_chat: this.target.kind === "new" ? 1 : 0,
      replay_events: this.#replayEvents,
      replay_kb: Math.round(this.#replayBytes / 1024),
      hidden: this.#hiddenDuringOpen ? 1 : 0,
      offline_ms: Math.round(this.#openWatch?.offlineMs() ?? 0),
    };
    this.client.noteTrace({
      marks,
      gaps: [...(frames?.longGaps ?? [])],
      supported: ["chat-open", ...clientTags()],
    });
  }

  /**
   * A chat shown working that has heard nothing for `QUIET_MS` asks omp whether its turn still runs. One that ended
   * meanwhile was missed by this page: a Zen side panel kept "thinking…" after the reply had come in every other window,
   * with no error anywhere and the link open. The page logs what it had (a `trace` line tagged `stalled`: the events it
   * heard, the last one's kind, a frame waiting to draw, whether frames run at all, its visibility and focus) and reads
   * the chat again, so the reply shows. A turn that still runs (a long tool) is checked again after another quiet spell.
   */
  async #checkQuiet(): Promise<void> {
    if (this.#disposed || !this.#live || this.#checkingQuiet) return;
    if (!this.store.getSnapshot().working) return;
    const quietMs = Date.now() - this.#lastEventAt;
    if (quietMs < QUIET_MS) return;
    this.#checkingQuiet = true;
    try {
      const drawn = this.store.pendingDraw;
      const frames = await framesRun();
      const asked = this.store.activityMark;
      const state = await this.#request("get_state", {});
      if (this.#disposed) return;
      if (
        state.isStreaming !== false ||
        state.queuedMessageCount > 0 ||
        state.pausedAt !== undefined
      ) {
        this.#lastEventAt = Date.now();
        return;
      }
      this.client.noteTrace({
        marks: {
          quiet_ms: quietMs,
          live_events: this.#liveEvents,
          live_turns: this.#liveTurns,
          frame_waiting_ms: drawn.frameMs ?? -1,
          sending: drawn.sending ? 1 : 0,
          frames_run: frames ? 1 : 0,
          store_working: drawn.working ? 1 : 0,
          hidden: document.visibilityState === "hidden" ? 1 : 0,
          focused: document.hasFocus() ? 1 : 0,
          framed: window.self === window.top ? 0 : 1,
        },
        gaps: [],
        supported: ["stalled", `last-${this.#lastEventKind}`, ...clientTags()],
      });
      // Asked while the line was down, it is of before what was sent since: a message that waits was gone with it.
      this.store.setState(state, asked);
      this.#refreshWindow("stalled");
      this.#lastEventAt = Date.now();
    } finally {
      this.#checkingQuiet = false;
    }
  }

  /** Reads omp's plan mode again. */
  async #readPlanMode(): Promise<void> {
    if (!this.can("plan")) return;
    const status = await this.#request("get_plan_mode", {});
    if (!this.#disposed) this.store.setPlanMode(status);
  }

  /** Every ended agent is wanted, not only the newest: the Subagents panel was opened, or an old one was. */
  #allAgents = false;

  /** Reads the ended agents that were left out, once, and again with each later read. */
  readAllAgents(): void {
    if (this.#allAgents || this.#threadId === null) return;
    this.#allAgents = true;
    if (this.store.getSnapshot().agentsUnread === 0) return;
    this.#endedAgents().then(
      ({ agents, unread }) => {
        if (this.#disposed) return;
        const known = this.store.getSnapshot().agents;
        const ids = new Set(known.map(({ id }) => id));
        this.store.setAgents([...agents.filter(({ id }) => !ids.has(id)), ...known], unread);
      },
      () => {
        // Asked again when they are next wanted.
        this.#allAgents = false;
      },
    );
  }

  /** The read of the agents under way; `link` is the one the server tells of them on, null while it is still asked to. */
  #agentsRead: { link: number | null; done: Promise<void> } | null = null;

  /**
   * As `#readAgents`. As a link comes back, what was lost with the last one and the chat joining again both ask: the
   * second gets the first one's read, unless that has its news over a link that is gone.
   */
  #followAgents(threadId: ThreadId): Promise<void> {
    if (!this.can("subagents")) return Promise.resolve();
    const going = this.#agentsRead;
    if (going !== null && (going.link === null || going.link === this.#link)) return going.done;
    const read = { link: null as number | null, done: Promise.resolve() };
    read.done = this.#readAgents(threadId, read).finally(() => {
      if (this.#agentsRead === read) this.#agentsRead = null;
    });
    this.#agentsRead = read;
    return read.done;
  }

  /**
   * omp's roster of this chat's subagents, kept current by its lifecycle and progress events, with the ones that ended
   * before: omp's roster forgets them when the chat's omp starts again, but their transcripts stay beside its file.
   */
  async #readAgents(threadId: ThreadId, read: { link: number | null }): Promise<void> {
    await this.client
      .port(ChatSessionPort)
      .setSubagentSubscription({ threadId, level: "progress" });
    read.link = this.#link;
    const asked = this.store.activityMark;
    const [{ subagents }, ended] = await Promise.all([
      this.#request("get_subagents", {}),
      this.#endedAgents(),
    ]);
    if (this.#disposed) return;
    const live = new Set(subagents.map((agent) => agent.id));
    const before = ended.agents.filter((agent) => !live.has(agent.id));
    this.store.setAgents([...before, ...subagents], ended.unread, asked);
  }

  #endedAgents() {
    return readEnded(this.client, this.#sessionFile, this.#allAgents);
  }

  /**
   * Whether the chat takes messages and its menus' requests from the first moment: the server lets a saved chat's wait
   * for its open (`host.open-early`). A new chat has no id to ask with before its open answered.
   */
  get takesEarly(): boolean {
    return this.#threadId !== null && this.client.hasCapability("host.open-early");
  }

  /** Waits until the server takes this chat's requests (`takesEarly`), or its open has answered. */
  async #whenTaken(): Promise<void> {
    if (!this.takesEarly) await this.#openAnswer;
  }

  /** Where what this chat has on its way is kept. */
  get #home(): UnsentHome {
    return this.#threadId === null ? newChatHome(this.#paneChat) : threadHome(this.#threadId);
  }

  /** What the message box's pictures and files are kept under (`keptBoxes`): a new chat's pane too, until it is begun. */
  get boxNames(): readonly string[] {
    return [
      ...(this.#threadId === null ? [] : [threadHome(this.#threadId)]),
      ...(this.target.kind === "new" && !this.store.hasMessages
        ? [newChatHome(this.newChatKey)]
        : []),
    ];
  }

  /**
   * Sends a message (`MessageSender`): it shows from the press on, in a chat still opening too, and is kept on this
   * device until the server has it: a reload, or this chat opened again by itself after the link dropped under its
   * open, sends it on.
   */
  async send(
    text: string,
    mode: "auto" | "followUp" = "auto",
    images: readonly ChatHostImage[] = [],
  ): Promise<void> {
    this.#sentAt = Date.now();
    for (const listener of this.#sendingListeners) listener();
    await this.#sender.send(text, mode, images);
  }

  /** Once nothing of this chat is on its way any more. */
  whenSent(): Promise<void> {
    return this.#sender.whenSent();
  }

  /** The last open found no such chat on the server. */
  get isGone(): boolean {
    return this.#isGone;
  }
  #isGone = false;

  #newSender(): MessageSender {
    const controller = this;
    return new MessageSender({
      client: this.client,
      store: this.store,
      // Asked for as a message goes: the sender is made before the chat has its folder.
      get folder() {
        return controller.#chatFolder ?? controller.folder;
      },
      get harness() {
        return controller.harness;
      },
      belongsOn: (harness = OMP_ID) => {
        if (harness !== OMP_ID && !this.client.harnesses.some(({ id }) => id === harness))
          return false;
        this.runOn(harness);
        return true;
      },
      get home() {
        return controller.#home;
      },
      get disposed() {
        return controller.#disposed;
      },
      whenShown: () => this.#shown.promise,
      whenTaken: () => this.#whenTaken(),
      prompt: (message, sendId) => {
        // Named as the server names it: what was typed, or the files' names when only files were sent (#2830). Also in
        // one the page was loaded again on before anything was said, whose row read "New chat" until the server told.
        if (!this.store.hasMessages && this.#threadId !== null)
          noteFirstPrompt(this.#threadId, firstPromptTextOf(message.text));
        this.#becomesPersistent();
        return this.#request("prompt", message, sendId);
      },
      bringBack: (failure) => this.#bringBack(failure).catch(() => false),
      readState: () => this.#refreshState().catch(() => undefined),
      taken: () => this.#keepAsLeft(true),
      // From another app's side panel, the message names that app, for its extensions (`host`, the lite view's), and
      // carries what is open there, unless you took it off (`lite/embed.ts`); a `/` command goes as typed.
      dress: (text) => {
        const host = embed?.getSnapshot().host ?? pageHost;
        const added = text.trimStart().startsWith("/")
          ? null
          : (embed?.contextForMessage() ?? null);
        return {
          text: added === null ? text : withHostContext(text, added.host, added.context),
          ...(host !== null ? { host } : {}),
        };
      },
      // In another app's side panel whose tools act on what is in front there (a browser's tab), a message that begins a
      // reply holds them on what is in front now (`began`, `lite/embed.ts`). One sent into a running reply moves
      // nothing, and a paused chat's message waits, so the reply it starts later holds nothing.
      begins: () => {
        embed?.began(this);
        return () => embed?.letGo(this);
      },
    });
  }

  /**
   * Edit: rewinds the chat to just before one of your messages, as omp's tree does, and returns the message's text and
   * images for the box; the transcript shows the chat up to that point. Sending starts a new branch there; the old one
   * stays in the session.
   */
  async rewind(
    entryId: string,
  ): Promise<{ readonly text: string; readonly images: readonly ChatHostImage[] } | null> {
    const { turn } = this.store.activityMark;
    const result = await this.#request("navigate_tree", { entryId });
    if (result.cancelled) return null;
    // A turn that began since goes on from there already.
    if (this.store.activityMark.turn !== turn) this.#refreshWindow("rewind");
    else if (this.#leaf !== result.leafId) {
      this.#leaf = result.leafId;
      this.store.leavesBranch();
      // The message is out of the chat already: its words come back whether or not this read gets through.
      await this.#reloadWindow("rewind").catch(() => void this.#refreshWindow("rewind-retry"));
    }
    // The host's `leaf_changed` came first and reads the window from there: until it has, the message stands in the chat.
    else await this.#leafRead?.catch(() => undefined);
    return { text: result.editorText ?? "", images: result.editorImages ?? [] };
  }

  /** When this page last sent a message into the chat (`send`), for the stop's trace. */
  #sentAt = 0;

  /**
   * Stops the reply as omp's Escape does: every queued message comes back, in order, with its pictures, for the message
   * box; one that has not left this device yet does not go (`MessageSender.stopped`). In another app's side panel, what the stopped reply held there goes (`letGo`, `lite/embed.ts`). Each stop is
   * logged as a `trace` line tagged `stop` with how long after this page sent a message, so a chat that stopped "by
   * itself" shows where the stop came from. Only the Stop button asks for it.
   */
  async stop(): Promise<readonly QueuedMessage[]> {
    this.#sender.stopped();
    if (this.#threadId === null) return [];
    this.client.noteTrace({
      marks: {
        since_send_ms: this.#sentAt === 0 ? -1 : Date.now() - this.#sentAt,
        focused: document.hasFocus() ? 1 : 0,
        hidden: document.visibilityState === "hidden" ? 1 : 0,
        framed: window.self === window.top ? 0 : 1,
      },
      gaps: [],
      supported: ["stop", ...clientTags()],
    });
    embed?.letGo(this);
    const taken = await stopReply(this.client, this.store, this.#threadId, (messages) => {
      const late = this.#sender.afterStop(messages);
      if (late.length === 0) return;
      backToBox(this, late);
      this.store.toast("Not sent: Stop had taken it out of the queue.", "error");
    });
    return this.#sender.afterStop(taken);
  }

  /**
   * Holds every agent of the chat (main, subagents, advisor) at its next step, as omp's `/pause` does: a reply or tool
   * already under way finishes, nothing new starts. Every viewer hears it (`pause_changed`).
   */
  async pause(): Promise<void> {
    if (this.#threadId === null) return;
    await this.#pauseOrResume("pause");
  }

  /** Releases the pause: held agents go on, and queued messages send. */
  async resume(): Promise<void> {
    if (this.#threadId === null) return;
    await this.#pauseOrResume("resume");
  }

  async #pauseOrResume(method: "pause" | "resume"): Promise<void> {
    try {
      await this.#request(method, {});
    } catch (failure) {
      // A chat still on an omp from before pause (one an update found running) moves to the new omp once its reply ends.
      if (failure instanceof AppFailure && failure.appError.omp?.code === "unknown_method") {
        throw new Error(OLDER_OMP);
      }
      throw failure;
    }
  }

  /** Takes a queued message back out of its queue, with its pictures; null when omp already delivered it. */
  async takeQueued(message: string, queue: QueueName): Promise<QueuedMessage | null> {
    if (this.#threadId === null) throw new Error("The chat is not open yet.");
    const asked = { sendId: newSendId(), at: Date.now(), method: "remove_queued_message" } as const;
    const back = await takeOutOfQueue(this.client, this.#threadId, { ...asked, message, queue });
    if (back !== null) this.store.tookBack(message);
    return back;
  }

  /**
   * The chat's own folder on the server, omp's `local://` (#2830), where files attached to a message go: asked once per
   * chat, and again after a failure; for a chat that still opens, once it is open.
   */
  async localFolder(): Promise<FolderPath> {
    await this.#openThrough();
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("The chat is not open yet.");
    const known = this.#localFolder;
    if (known !== null && known.threadId === threadId) return known.folder;
    const folder: Promise<FolderPath> = this.#request("local_folder", {}).then(
      (answer) => FolderPath.parse(answer.folder),
      (failure: unknown) => {
        if (this.#localFolder?.folder === folder) this.#localFolder = null;
        // The chat's omp started before the update (it moves to the new one once settled), or the server is older.
        if (failure instanceof AppFailure && failure.appError.omp?.code === "unknown_method") {
          throw new Error(OLDER_OMP_FILES);
        }
        throw olderServer(failure, "take files");
      },
    );
    this.#localFolder = { threadId, folder };
    return folder;
  }

  /**
   * The names of omp's models, for the command palette and an agent's row: one read for all that ask, kept
   * `MODELS_KEPT_MS`. Each row of the agents used to read omp's whole catalog for its one name, 1.5 MB a time: seven
   * agents held a slow link for minutes (2026-12-22).
   */
  models(): Promise<readonly ChatModel[]> {
    const kept = this.#models;
    if (kept !== null && Date.now() - kept.at < MODELS_KEPT_MS) return kept.read;
    const list = { at: Date.now(), read: this.modelMenu().then(({ models }) => models) };
    this.#models = list;
    list.read.catch(() => {
      if (this.#models === list) this.#models = null;
    });
    return list.read;
  }

  /**
   * What the model menu lists: omp's models, each provider's newest first, and the ones omp used most recently
   * (`provider/id`, newest first). An app server older than the menu gives omp's models as they come, with none recent.
   */
  async modelMenu(): Promise<{
    readonly models: readonly ChatModel[];
    readonly recent: readonly string[];
  }> {
    try {
      const menu = await this.#request("get_model_menu", {});
      return {
        models: menu.models.map((model) => ({
          provider: model.provider,
          id: model.modelId,
          name: model.name,
        })),
        recent: menu.recent,
      };
    } catch (failure) {
      if (!(failure instanceof AppFailure && failure.appError.code === "invalid_args"))
        throw failure;
      const { models } = await this.#request("get_available_models", {});
      return { models: models.map(toChatModel), recent: [] };
    }
  }

  /** The model menu's stars and hidden models: the server's, the same for every pane and device. */
  get modelPreferences(): ModelPreferencesStore {
    return modelPreferencesFor(this.client);
  }

  /** omp's sign-in providers, and whether each has a sign-in stored; for a chat that still opens, once it is open. */
  async loginProviders(): Promise<readonly LoginProvider[]> {
    await this.#openThrough();
    return (await this.#request("get_login_providers", {})).providers;
  }

  /**
   * Signs in to a provider through this chat's omp. omp sends the page to open (the store's `signIn`) and may ask for
   * a code as one of its questions; this ends when the sign-in does, and answers whether it was cancelled.
   */
  async login(providerId: string): Promise<LoginResult> {
    try {
      return await this.#request("login", { providerId });
    } finally {
      this.store.clearSignIn();
    }
  }

  /** Signs in again to a provider, or an MCP server (`mcp`), a row says is signed out, by its name there (`signBackIn`). */
  signBackIn(name: string, mcp?: boolean): Promise<boolean> {
    return signBackIn(this, name, mcp);
  }

  /** Whether the sign-in a row says is missing still is (`stillSignedOut`). */
  isSignInMissing(what: SignedOut): Promise<boolean> {
    return stillSignedOut(this, what);
  }

  /** Stops the sign-in running in this chat, a provider's or an MCP server's (#2784); answers whether one ran. */
  async cancelSignIn(): Promise<boolean> {
    return (await this.#request("cancel_sign_in", {})).cancelled;
  }

  /** omp's MCP servers as this chat's omp lists them (its `/mcp list`); none before the chat is open. */
  async mcpServers(): Promise<readonly McpCommandServerSummary[]> {
    const threadId = this.#threadId;
    if (threadId === null) return [];
    return (await this.client.port(McpCommandsPort).servers({ threadId })).servers;
  }

  /**
   * Signs in to an MCP server again through this chat's omp (#2779 D6.2): the server's page opens on this device (the
   * store's `signIn`), and the address the browser ends on is asked for as one of the chat's questions.
   */
  async mcpReauth(name: string): Promise<McpReauthResult> {
    try {
      return await this.#request("mcp_reauth", { name });
    } finally {
      this.store.clearSignIn();
    }
  }

  /** Tests an MCP server through this chat's omp (`/mcp test`, #16): it connects and counts the server's tools. */
  async mcpTest(name: string, scope: McpCommandScope): Promise<McpCommandActionResult> {
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("Open a chat first: MCP servers run inside a chat.");
    return await this.client
      .port(McpCommandsPort)
      .action({ threadId, operationId: crypto.randomUUID(), operation: "test", name, scope });
  }

  /** Has this chat's omp read its MCP servers again (`/mcp reload`, #16); null before the chat is open. */
  async mcpReload(): Promise<McpCommandActionResult | null> {
    const threadId = this.#threadId;
    if (threadId === null) return null;
    return await this.client
      .port(McpCommandsPort)
      .action({ threadId, operationId: crypto.randomUUID(), operation: "reload" });
  }

  /** The accounts omp stores for a provider, and another source of its sign-in when there is one. */
  async providerAccounts(providerId: string): Promise<ProviderAccounts> {
    return await this.#request("get_provider_accounts", { providerId });
  }

  /** Signs one stored account out of omp; answers whether it was still stored, and the provider's accounts after. */
  async logoutAccount(
    providerId: string,
    credentialId: number,
  ): Promise<ProviderAccounts & { readonly removed: boolean }> {
    return await this.#request("logout_account", { providerId, credentialId });
  }

  /**
   * omp's search engines, with where each one's key comes from and whether it can search now, and the order a search
   * tries them in (#11, #12).
   */
  async searchEngines(): Promise<SearchEngines> {
    try {
      return await this.#request("get_search_engines", {});
    } catch (failure) {
      throw olderSearch(failure);
    }
  }

  /**
   * Saves a key for a search engine in omp's store, through this chat's omp; it replaces the keys stored before it.
   * Answers the engine as it is after. The page keeps no copy of the key.
   */
  async setSearchKey(engine: string, key: string): Promise<SearchEngine> {
    try {
      return (await this.#request("set_search_key", { engine, key })).engine;
    } catch (failure) {
      throw olderSearch(failure);
    }
  }

  /** Removes the keys stored for a search engine; answers the engine after and how many keys went. */
  async removeSearchKey(
    engine: string,
  ): Promise<{ readonly engine: SearchEngine; readonly removed: number }> {
    try {
      return await this.#request("remove_search_key", { engine });
    } catch (failure) {
      throw olderSearch(failure);
    }
  }

  /** One real search with the engine alone, as a chat's web search runs an engine picked by name. */
  async testSearch(engine: string): Promise<SearchTest> {
    try {
      return await this.#request("test_search", { engine });
    } catch (failure) {
      throw olderSearch(failure);
    }
  }

  async setModel(model: ChatModel): Promise<void> {
    await this.store.choose({ model }, async () => {
      const chosen = await this.#request("set_model", {
        provider: model.provider,
        modelId: model.id,
      });
      this.store.setModel(toChatModel(chosen));
      // With its role: the one from before stood beside the new model until it was read.
      await this.refreshRoles().catch(() => undefined);
    });
  }

  /** The next thinking level omp offers for the model. */
  async cycleThinking(): Promise<void> {
    const result = await this.#request("cycle_thinking_level", {});
    if (result !== null) this.store.setThinkingLevel(result.level);
  }

  /** The thinking levels omp offers for the chat's model: `off`, then the model's own, in their order. */
  async thinkingLevels(): Promise<readonly ThinkingLevelName[]> {
    // omp answers for the model it has, which a pick on its way is not yet.
    await this.store.chosen();
    const { levels } = await this.#request("get_available_thinking_levels", {});
    return levels.map((level): ThinkingLevelName => `${level}`);
  }

  /** Sets omp's thinking level for the chat's model to one of `thinkingLevels`. */
  async setThinking(level: ThinkingLevelName): Promise<void> {
    await this.store.choose({ thinkingLevel: level }, async () => {
      await this.#request("set_thinking_level", { level });
      this.store.setThinkingLevel(level);
    });
  }

  /** The chat's background jobs, running and recent (the Jobs tab); null when omp keeps none for it. */
  async jobs(): Promise<JobList | null> {
    return (await this.#request("get_jobs", {})).jobs;
  }

  /** One background job's command, output and exit code; null once omp no longer keeps it. */
  async inspectJob(jobId: string): Promise<JobDetail | null> {
    return (await this.#request("inspect_job", { jobId })).job;
  }

  /** Cancels one of the chat's own running background jobs; false when it no longer runs. */
  async cancelJob(jobId: string): Promise<boolean> {
    return (await this.#request("cancel_job", { jobId })).cancelled;
  }

  /**
   * Switches the chat to the next or previous role's model, as omp's Ctrl+P and Shift+Ctrl+P do (only this chat; the
   * settings stay), and shows the roles in their order for a moment, the one switched to marked.
   */
  async cycleRole(direction: "forward" | "backward"): Promise<void> {
    if (this.#noRoles) {
      this.store.toast(
        "This app server cannot switch role models yet; it needs an update.",
        "info",
      );
      return;
    }
    const switched = await this.#request("cycle_role_models", { direction });
    if (switched === null) {
      // omp's own words for a cycle with one role, or none, that has a model.
      this.store.toast("Only one role model available", "info");
      return;
    }
    // omp's answer names the role's model: the chip shows both at once, never the new role with the old model.
    this.store.switchRole(
      this.#roleOrder,
      switched.role,
      { provider: switched.provider, id: switched.modelId, name: switched.name },
      switched.thinkingLevel,
    );
  }

  /**
   * Switches the chat to a role's model, with the thinking level the role names, through omp's own role switch (only
   * this chat; the settings stay): the model menu's Roles (#2838). omp records the role, so it stays the chat's role
   * when another role has the same model; the chip changes in one step, as Ctrl+P's does. A server or a chat host from
   * before that switch gets the model and the level as two requests, and omp then tells the role from the model.
   */
  async applyRole(role: RoleModel): Promise<void> {
    await this.store.choose(roleChoice(role), () => this.#useRole(role));
  }

  async #useRole(role: RoleModel): Promise<void> {
    try {
      const used = await this.#request("use_role_model", { role: role.role });
      if (used !== null)
        this.store.switchRole(
          [],
          used.role,
          { provider: used.provider, id: used.modelId, name: used.name },
          used.thinkingLevel,
        );
      await this.#refreshRole();
      return;
    } catch (failure) {
      if (!(failure instanceof AppFailure && failure.appError.code === "invalid_args"))
        throw failure;
    }
    await this.setModel({ provider: role.provider, id: role.modelId, name: role.name });
    const level = ThinkingLevelParams.safeParse({ level: role.thinkingLevel });
    if (level.success && level.data.level !== "inherit") await this.setThinking(level.data.level);
    await this.#refreshRole();
  }

  /** Reads the roles again (the model menu opening): another chat or omp's terminal may have changed them. */
  async refreshRoles(): Promise<void> {
    if (!this.#noRoles) await this.#refreshRole();
  }

  /**
   * The live model's role, the roles Ctrl+P switches between and their order (`get_role_models`); a server that
   * predates them gives none.
   */
  async #refreshRole(): Promise<void> {
    if (!this.can("roles")) return;
    try {
      const roles = await this.#request("get_role_models", {});
      if (this.#disposed) return;
      this.#roleOrder = roles.order;
      this.store.setRole(roles.current, roles.roles);
    } catch (failure) {
      if (!(failure instanceof AppFailure && failure.appError.code === "invalid_args"))
        throw failure;
      this.#noRoles = true;
    }
  }

  /** omp's model hub for this chat (Alt+M): its roles with the model each resolves to, and the models a role takes. */
  async modelHub(): Promise<ModelHub> {
    try {
      return await this.#request("get_model_hub", {});
    } catch (failure) {
      throw olderServer(failure, "change model roles");
    }
  }

  /**
   * Gives a role a model, as omp's hub does: `default` also switches this chat, other roles only change their setting.
   * `applied` is false where omp did not apply it; `status` is the line omp shows.
   */
  async assignRole(
    params: AssignModelRoleParams,
  ): Promise<{ readonly applied: boolean; readonly status: string }> {
    try {
      return await this.#request("assign_model_role", params);
    } catch (failure) {
      throw olderServer(failure, "change model roles");
    }
  }

  /** Clears a role's setting, as omp's hub does; the lines omp shows for it (a second when this chat switched). */
  async clearRole(params: ClearModelRoleParams): Promise<readonly string[]> {
    try {
      const { status, switchedTo } = await this.#request("clear_model_role", params);
      return switchedTo === null ? [status] : [status, `Default model: ${switchedTo}`];
    } catch (failure) {
      throw olderServer(failure, "change model roles");
    }
  }

  /** Sets a role's fallback chain, as omp's hub does (#2838): an empty chain clears it; the line omp shows for it. */
  async setRoleFallbacks(role: string, chain: readonly string[]): Promise<string> {
    try {
      const { status } = await this.#request("set_role_fallbacks", { role, chain: [...chain] });
      return status;
    } catch (failure) {
      throw olderServer(failure, "change fallbacks");
    }
  }

  /**
   * Saves, switches to or deletes one of omp's model presets, or leaves the chat's preset (`clear`, omp 19.6.1), as omp's
   * hub and `/modelpreset` do (#2838): the line omp shows for it, and whether it went through whole (a switch that did
   * not happen, a delete that found nothing to delete, is not).
   */
  async modelPreset(
    action: "save" | "apply" | "delete" | "clear",
    name: string,
  ): Promise<{ readonly status: string; readonly clean: boolean }> {
    try {
      if (action === "save") {
        const { status } = await this.#request("save_model_preset", { name });
        return { status, clean: true };
      }
      if (action === "apply") return await this.#request("apply_model_preset", { name });
      if (action === "clear") return await this.#request("apply_model_preset", { name: null });
      const { status, deleted } = await this.#request("delete_model_preset", { name });
      return { status, clean: deleted };
    } catch (failure) {
      throw olderServer(failure, "keep model presets");
    }
  }

  /** omp's line for a typed compaction limit of a model, as its hub shows it beside the field (#2838); null for text omp does not read. */
  async previewCompactionPoint(
    provider: string,
    modelId: string,
    input: string,
  ): Promise<string | null> {
    try {
      const { preview } = await this.#request("preview_compaction_point", {
        provider,
        modelId,
        input,
      });
      return preview;
    } catch (failure) {
      throw olderServer(failure, "set compaction limits");
    }
  }

  /**
   * Sets or removes a model's own compaction limit, as omp's hub does (#2838): omp's line once saved, or its warning
   * when the limit opens the model's larger window, which is written once sent again `confirmed`.
   */
  async setCompactionPoint(
    params: CompactionPointParams,
  ): Promise<
    | { readonly kind: "saved"; readonly status: string }
    | { readonly kind: "confirm"; readonly message: string }
  > {
    try {
      return await this.#request("set_compaction_point", params);
    } catch (failure) {
      throw olderServer(failure, "set compaction limits");
    }
  }

  /**
   * Answers a dialog omp waits on (an approval, a question). One that waits no longer (answered on another device, or its
   * chat started again) goes as well, and the chat says so.
   */
  async answer(id: string, answer: HostDialogAnswer): Promise<void> {
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("The chat is not open yet.");
    await timedSend(
      this.client,
      "chat answer",
      this.client.port(ChatSessionPort).answer({ threadId, id, answer }),
    ).catch((failure: unknown) => {
      if (!notOpenOnServer(failure)) throw failure;
      this.store.toast("That question no longer waits for an answer.", "info");
    });
    this.store.removeRequest(id);
  }

  /**
   * Gives this chat the tools of the page that embeds the panel (`lite/embed.ts`), under `owner`: only this chat's agent
   * gets them, and only this page may answer their calls (the server checks). An empty list takes them back. Resolves
   * with the names the chat took.
   */
  async setHostTools(
    owner: string,
    tools: readonly HostToolDefinition[],
  ): Promise<readonly string[]> {
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("The chat is not open yet.");
    if (!this.can("appTools")) return [];
    const chat = this.client.port(ChatSessionPort) as ChatSessionClient;
    const result = await chat.request({
      threadId,
      method: "set_host_tools",
      params: { tools: [...tools] },
      registrationOwner: owner,
    });
    return result.toolNames;
  }

  /** Hears the calls of the tools this page gave the chat as they come, and omp giving one up; returns what stops it. */
  onHostToolCall(
    call: (request: HostToolCall) => void,
    cancel: (requestId: string) => void,
  ): () => void {
    const listener = { call, cancel };
    this.#toolCallListeners.add(listener);
    return () => {
      this.#toolCallListeners.delete(listener);
    };
  }

  /**
   * Hears this chat be open for this page on the server: after its open, after a kept chat is shown again, after a link
   * that dropped comes back, and after a new chat starts in its place (`#renewEmpty`). Returns what stops it.
   */
  onHeld(listener: () => void): () => void {
    this.#heldListeners.add(listener);
    return () => {
      this.#heldListeners.delete(listener);
    };
  }

  /** The chat is open for this page on the server: tells `onHeld`. */
  #tellHeld(): void {
    this.#held = true;
    for (const listener of [...this.#heldListeners]) listener();
  }

  /** Answers a call of one of this page's tools with what the host returned. */
  async answerToolCall(id: string, answer: ToolCallAnswer): Promise<void> {
    const threadId = this.#threadId;
    if (threadId === null) return;
    await this.client.port(ChatSessionPort).answer({ threadId, id, answer });
  }

  /** This chat's usage: omp's session statistics and the last reply's speed. */
  async usage(): Promise<ChatUsage> {
    const [stats, state] = await Promise.all([
      this.#request("get_session_stats", {}),
      this.#request("get_state", {}),
    ]);
    return { stats, tokensPerSecond: state.tokensPerSecond };
  }

  /** omp's `/` commands for this chat, read once and then kept current by omp's `available_commands`. */
  commands(): Promise<readonly ChatHostCommand[]> {
    if (!this.can("commands")) return Promise.resolve([]);
    if (this.#commands === null) {
      const read = this.#request("get_available_commands", {}).then(({ commands }) =>
        this.can("asides") ? withBtwCommand(commands) : commands,
      );
      // A failed read is tried again next time.
      read.catch(() => {
        if (this.#commands === read) this.#commands = null;
      });
      this.#commands = read;
    }
    return this.#commands;
  }

  /**
   * Asks a side question about the chat (or a follow-up in topic `recordId`), as omp's `/btw` does: answered beside the
   * chat, also while omp works, and kept out of it. Resolves once omp saved it as running; its answer streams into
   * `btw`.
   */
  async askBtw(question: string, recordId?: string): Promise<BtwRecord> {
    try {
      const { record } = await this.#request("btw", {
        question,
        ...(recordId === undefined ? {} : { recordId }),
      });
      this.btw.asked(record);
      return record;
    } catch (failure) {
      throw olderServer(failure, "answer side questions");
    }
  }

  /** Stops the side question of topic `recordId` while it answers; false when it was not answering. */
  async cancelBtw(recordId: string): Promise<boolean> {
    return (await this.#request("btw_cancel", { recordId })).cancelled;
  }

  /** Reads the chat's side questions again, as omp keeps them (omp's terminal may have asked some). */
  async loadBtw(): Promise<void> {
    const threadId = this.#threadId;
    const last = threadId === null ? undefined : keptBtw(threadId).get();
    if (last !== undefined && this.btw.getSnapshot().records === null) this.btw.setRecords(last);
    try {
      const { records } = await this.#request("get_btw_history", {});
      if (this.#disposed) return;
      this.btw.setRecords(records);
      if (threadId !== null) keptBtw(threadId).set(records);
    } catch (failure) {
      throw olderServer(failure, "answer side questions");
    }
  }

  /** Files and folders of the chat's folder that match an `@` mention. */
  async searchFiles(query: string): Promise<readonly FileSearchCandidate[]> {
    const found = await this.client
      .port(FileSearchPort)
      .search({ folder: this.folder, query, limit: 30 });
    return found.results;
  }

  /**
   * Rows omp's extensions offer for the box's text at the caret, as in omp's terminal menu: none when no extension adds
   * any, and none from a chat or server that predates them (the menu then shows the files alone).
   */
  async extensionCompletions(text: string, caret: number): Promise<readonly ExtensionCompletion[]> {
    if (this.#threadId === null || !this.can("mentions")) return [];
    try {
      return (await this.#request("extension_completions", { text, caret })).items;
    } catch {
      return [];
    }
  }

  /** A `!` or `$` run: omp runs it and records it in the chat; its start and end, with omp's result, come as events. */
  async runShell(run: ShellRun): Promise<void> {
    this.store.expectShell(run.input, run.excludeFromContext);
    const excluded = run.excludeFromContext ? { excludeFromContext: true } : {};
    if (run.method === "bash") await this.#request("bash", { command: run.input, ...excluded });
    else await this.#request("python", { code: run.input, ...excluded });
  }

  /** Stops the running `!` command; omp records it as cancelled. */
  async stopShell(): Promise<void> {
    await this.#request("abort_bash", {});
  }

  /** omp's hard kill of a running subagent; false when it was no longer running. */
  async cancelSubagent(subagentId: string): Promise<boolean> {
    return (await this.#request("cancel_subagent", { subagentId })).cancelled;
  }

  /** Sends a message to a running subagent; resolves once omp has taken it. */
  async steerSubagent(subagentId: string, message: string): Promise<void> {
    await this.#request("steer_subagent", { subagentId, message });
  }

  /** Whether a message can go to a subagent that has finished: not on a server from before it, nor in each harness. */
  get wakesSubagents(): boolean {
    const { lacks } = this.store.getSnapshot();
    return this.client.hasCapability("omp.cmd.wake_subagent") && !lacks.has("wakesSubagents");
  }

  /** Sends a message to a subagent that has finished, which goes on with it; resolves once omp has taken it. */
  async wakeSubagent(subagentId: string, message: string): Promise<void> {
    await this.#request("wake_subagent", { subagentId, message }).catch((failure: unknown) => {
      throw wakeFailure(failure);
    });
  }

  /**
   * Turns omp's plan mode on or off. The chip shows it at once: omp can take seconds to answer the first switch after a
   * chat opens. A refusal (work running, a goal active) shows omp's state again, and the caller shows omp's sentence.
   */
  async setPlanMode(enabled: boolean): Promise<void> {
    await this.store.choose({ plans: enabled }, async () =>
      this.store.setPlanMode(await this.#request("set_plan_mode", { enabled })),
    );
  }

  /** A plan file's text, for the review. */
  readPlan(planFilePath: string): Promise<PlanFile> {
    return this.#request("get_plan", { planFilePath });
  }

  /** omp's "Approve and keep context": plan mode ends, and the run on the plan starts in this chat. */
  async approvePlan(proposal: PlanProposal): Promise<void> {
    await this.#request("approve_plan", {
      planFilePath: proposal.planFilePath,
      title: proposal.title,
    });
    this.store.clearProposal();
    await this.#readPlanMode();
  }

  /** omp's goal mode: create (with its objective, and a token budget if given), pause, resume or drop the chat's goal. */
  async goal(
    op: Exclude<GoalParams["op"], "get">,
    objective?: string,
    tokenBudget?: number,
  ): Promise<void> {
    const answer = await this.#request("goal", {
      op,
      ...(objective === undefined ? {} : { objective }),
      ...(tokenBudget === undefined ? {} : { token_budget: tokenBudget }),
    });
    this.store.setGoal(answer.goal);
  }

  /** A step's call and result as the file holds them, for an opened card the window brought cut. */
  readonly wholeStep = readStep(
    () => this.store.fileEntries,
    (entryId) => this.wholeEntry(entryId),
    (toolCallId) => this.#wholeResult(toolCallId),
  );

  /** A saved entry as the file holds it, once per entry, for a part the window brought cut. */
  wholeEntry(entryId: string): Promise<Record<string, unknown> | undefined> {
    const known = this.#wholeEntries.get(entryId);
    if (known !== undefined) return known;
    const sessionFile = this.#sessionFile;
    if (sessionFile === null) return Promise.resolve(undefined);
    return this.#readWhole(entryId, { sessionFile, entryId: entryId as EntryId });
  }

  /** The result of the call `toolCallId`, once per call: of a turn still running, whose results came light. */
  #wholeResult(toolCallId: string): Promise<Record<string, unknown> | undefined> {
    const known = this.#wholeEntries.get(toolCallId);
    if (known !== undefined) return known;
    const sessionFile = this.#sessionFile;
    if (sessionFile === null || !this.store.hasResult(toolCallId))
      return Promise.resolve(undefined);
    return this.#readWhole(toolCallId, { sessionFile, toolCallId });
  }

  #readWhole(key: string, which: SessionEntryOutputArgs): Promise<Record<string, unknown>> {
    const read = this.client
      .port(SessionFileStore)
      .readEntryOutput(which)
      .then(({ entry }) => entry as Record<string, unknown>);
    // A failed read is not kept: the next open asks again.
    read.catch(() => this.#wholeEntries.delete(key));
    this.#wholeEntries.set(key, read);
    return timedWait(this.client, "chat: an opened step", read, "chat");
  }

  /** A saved `!` run's whole output, read again from the file for one whose output the window brought cut. */
  async wholeShellOutput(entryId: string): Promise<string> {
    const sessionFile = this.#sessionFile;
    if (sessionFile === null) throw new Error("The chat has no file yet.");
    const { entry } = await this.client
      .port(SessionFileStore)
      .readEntryOutput({ sessionFile, entryId: entryId as EntryId });
    const output = (entry as { message?: { output?: unknown } }).message?.output;
    return typeof output === "string" ? output : "";
  }

  /** Resolves once the chat's open is through: live, or ended with the file's messages still shown. */
  #openThrough(): Promise<void> {
    if (this.store.getSnapshot().phase !== "connecting") return Promise.resolve();
    return new Promise((resolve) => {
      const stop = this.store.subscribe(() => {
        if (this.store.getSnapshot().phase === "connecting" && !this.#disposed) return;
        stop();
        resolve();
      });
    });
  }

  /**
   * Reads the next older window of the session file into the transcript. The transcript shows the read under way, and a
   * read that failed with Try again; one the link to the app's server dropped under is read again by the transcript once
   * the link is back (`#olderWhenRelinked`), as the phone's app back from the background has a link that died. It never
   * rejects: the pane calls it from a scroll.
   */
  async loadOlder(): Promise<void> {
    // While the chat opens, its own answers go first: the transcript asks for older entries as soon as the kept copy
    // shows, and that window read beside the open held its answers up on a slow link (50 KB, live 2.7 s later, Dec 20).
    await this.#openThrough();
    if (this.#disposed) return;
    const sessionFile = this.#sessionFile;
    const before = this.store.oldestId;
    if (
      sessionFile === null ||
      before === null ||
      this.#loadingOlder ||
      !this.store.getSnapshot().hasOlder
    )
      return;
    this.#loadingOlder = true;
    this.#stopOlderWait?.();
    this.#stopOlderWait = undefined;
    this.store.setOlderLoad("loading");
    try {
      const ahead = this.#ahead?.before === before ? this.#ahead.read : null;
      this.#ahead = null;
      const window = await (ahead ?? this.#readOlder(sessionFile, before));
      this.#loadingOlder = false;
      if (this.#disposed) return;
      if (
        this.store.prependWindow(
          before,
          window.entries as unknown as SessionEntry[],
          window.hasOlder,
        )
      )
        this.#readAhead();
    } catch (failure) {
      this.#loadingOlder = false;
      if (this.#disposed) return;
      this.store.setOlderLoad("failed");
      if (lostWithTheLink(failure)) this.#olderWhenRelinked();
    }
  }

  #readOlder(sessionFile: SessionFilePath, before: string): Promise<SessionEntryWindow> {
    return this.client.port(SessionFileStore).readEntryWindow({
      sessionFile,
      before: before as EntryId,
      byteBudget: this.#olderBytes(),
      ...windowCuts(this.client),
    });
  }

  #olderBytes(): number {
    if (smallWindows() || slowLink(this.client)) return PHONE_OLDER_WINDOW_BYTES;
    return this.client.hasCapability("host.window-light")
      ? LIGHT_OLDER_WINDOW_BYTES
      : OLDER_WINDOW_BYTES;
  }

  /**
   * Reads the window before the oldest entry shown, ahead of the reader (`#ahead`): one at a time, the next once it is
   * shown. A failed one is dropped; the reader's own scroll then reads it, with its failure shown. None while an older
   * read is under way or failed: a failed read waits for Try again or for the link to come back.
   */
  #readAhead(): void {
    const sessionFile = this.#sessionFile;
    const before = this.store.oldestId;
    const snapshot = this.store.getSnapshot();
    if (
      this.#disposed ||
      sessionFile === null ||
      before === null ||
      this.#loadingOlder ||
      this.#ahead?.before === before ||
      !snapshot.hasOlder ||
      snapshot.olderLoad !== "idle"
    )
      return;
    const read = this.#readOlder(sessionFile, before);
    read.catch(() => {
      if (this.#ahead?.read === read) this.#ahead = null;
    });
    this.#ahead = { before, read };
  }

  /**
   * Once the link to the app's server has dropped and is open again, a failed older window may be read again: the
   * transcript reads it when the reader is near its top. A read that failed while the link stayed open waits for the
   * reader's Try again, so a failing read is never repeated by itself.
   */
  #olderWhenRelinked(): void {
    let away = false;
    const stop = this.client.onConnectionState((event) => {
      if (event.state !== "open") {
        away = true;
        return;
      }
      if (!away) return;
      // The state may be said while `onConnectionState` is still being set up: the stop is called after it returns.
      queueMicrotask(() => {
        stop();
        if (this.#stopOlderWait === stop) this.#stopOlderWait = undefined;
        if (!this.#disposed && this.store.getSnapshot().olderLoad === "failed")
          this.store.setOlderLoad("idle");
      });
    });
    this.#stopOlderWait = stop;
  }

  #request<M extends ChatHostMethod>(
    method: M,
    params: ChatHostMethodMap[M]["params"],
    sendId?: string,
  ): Promise<ChatHostMethodMap[M]["result"]> {
    const threadId = this.#threadId;
    if (threadId === null) return Promise.reject(new Error("The chat is not open yet."));
    // The port's generic client types `request` as unknown; `ChatSessionClient` types it by method.
    const chat = this.client.port(ChatSessionPort) as ChatSessionClient;
    return askOnce(
      this.client,
      method,
      (once) => chat.request({ threadId, method, params, ...once }),
      sendId,
    );
  }

  /** The state, in front of every chat's newest messages (`afterStates`). */
  #stateFirst(): Promise<void> {
    const read = this.#refreshState();
    statesAsked.add(read);
    const end = (): void => void statesAsked.delete(read);
    read.then(end, end);
    return read;
  }

  async #refreshState(): Promise<void> {
    const asked = this.store.activityMark;
    const turns = this.#liveTurns;
    const shown = this.store.getSnapshot().entries;
    const state = await this.#request("get_state", {});
    if (this.#disposed) return;
    this.store.setState(state, asked);
    // An Edit made before this window opened (or before a reload) still decides where the chat continues. A host of
    // before it says nothing of its leaf.
    if (state.leafId !== undefined && state.leafAtEnd !== undefined) {
      if (this.#liveTurns === turns) this.#followLeaf(state.leafId, state.leafAtEnd);
      // A message sent as the chat opened began a turn from there, not from the file's end, whose rows are shown.
      else if (!state.leafAtEnd && this.store.showsPast(state.leafId, shown)) {
        this.store.leavesBranch(shown);
        this.#refreshWindow("left-branch", state.leafId);
      }
    }
    if (this.store.restsUnanswered) this.#refreshWindow("unanswered");
  }

  /**
   * What omp has of a reply so far, when the server's replay no longer held its start (a long reply; a page that opened,
   * or whose link came back, during it): its next updates add to it. Without it the reply showed nothing until it
   * ended. A host from before it has nothing to give.
   */
  #catchUpLive(): void {
    this.#request("live_events", {}).then(
      (answer) => {
        if (this.#disposed) return;
        if (answer?.events !== undefined) this.store.worksOn(answer.events);
      },
      () => undefined,
    );
  }

  /**
   * Shows the chat from where omp continues: the file's last entry, or the entry an Edit moved back to, made in this
   * window or another, so every window shows what the next message continues from.
   */
  #followLeaf(leafId: string | null, atEnd: boolean): void {
    const next = atEnd ? undefined : leafId;
    if (next === this.#leaf) return;
    this.#leaf = next;
    if (next !== undefined) this.store.leavesBranch();
    this.#leafRead = this.#refreshWindow("leaf");
  }

  /** The read of the chat from where an Edit moved it to, once omp told of the move (`#followLeaf`). */
  #leafRead: Promise<void> | null = null;

  #onEvent(payload: ChatSessionEvent, seq: number): void {
    if (!this.#live) {
      this.#replayEvents += 1;
      this.#replayBytes += JSON.stringify(payload).length;
    } else {
      this.#lastEventAt = Date.now();
      this.#liveEvents += 1;
      this.#lastEventKind = payload.kind === "event" ? payload.event.type : payload.kind;
    }
    if (payload.kind === "moved") {
      if (this.#threadId !== null)
        for (const kept of [unsentMessages, askedBack])
          kept.move(threadHome(this.#threadId), threadHome(payload.threadId));
      this.#threadId = payload.threadId;
      this.#sessionFile = payload.sessionFile;
      if (this.target.kind === "new") this.#draft.keepFor(payload.threadId);
      this.btw.reset();
    }
    // A side question's answer redraws its sheet only, not the chat.
    if (payload.kind === "event" && this.btw.apply(payload.event)) return;
    // The server's replay at the open is drawn together, at the next frame.
    this.store.apply(payload, !this.#live, seq);
    // The server's replay of the chat's history is not news.
    if (this.#live) {
      const attention = this.#attention.take(payload);
      if (attention !== null)
        for (const listener of [...this.#attentionListeners]) listener(attention);
    }
    if (payload.kind === "host_request") {
      if (this.#live && isHostDialogRequest(payload.request))
        this.store.addRequest(payload.request);
      // A call of a tool the embedding page gave the chat goes to that page; the others' are not this page's to answer.
      else if (this.#live && isHostToolCall(payload.request))
        for (const listener of [...this.#toolCallListeners]) listener.call(payload.request);
      return;
    }
    if (payload.kind !== "event") return;
    if (this.#live && payload.event.type === "tool_cancel") {
      for (const listener of [...this.#toolCallListeners]) listener.cancel(payload.event.requestId);
    }
    // A new turn is written on from the branch's end, which makes it the file's last entry again. A replayed one is
    // history: where omp continues is what its state says at the open. A replayed turn's start moved the view back to the
    // file's end after an Edit, and the reloaded window showed the messages the Edit took back (mxws39o4drx5fu).
    if (this.#live && payload.event.type === "agent_start") {
      this.#leaf = undefined;
      this.#sender.replyBegan();
      // Its first turn can come of something else than a message (a goal).
      this.#becomesPersistent();
    }
    if (payload.event.type === "available_commands")
      this.#commands = Promise.resolve(withBtwCommand(payload.event.commands));
    // The server's replay at the open is history: the open reads the file's window before it, and omp's state, role and
    // plan mode after it, so its events ask for none of these again. Each replayed turn's end read the window anew, which
    // on a slow link made an open wait for several copies of it (#2768).
    if (!this.#live) {
      if (payload.event.type === "agent_end") this.#replayEndedTurn = true;
      return;
    }
    if (payload.event.type === "agent_start" || payload.event.type === "agent_end")
      this.#liveTurns += 1;
    // A finished turn is read back from the file, so every entry shows with omp's own id.
    if (payload.event.type === "agent_end") this.#refreshWindow("turn-end");
    // No event brings a summary's line. Read at the end of a long turn only, one made within it came in above all that was
    // said since, and pushed it down.
    if (payload.event.type === "auto_compaction_end") {
      // Made after an Edit, it is the branch's end now.
      if (payload.event.result !== undefined) this.#leaf = undefined;
      this.#refreshWindow("compacted");
    }
    // An Edit in any window moved where omp continues.
    if (payload.event.type === "leaf_changed")
      this.#followLeaf(payload.event.leafId, payload.event.atEnd);
    if (payload.event.type === "model_changed") {
      // (Not once the state is read: an Edit may have moved the chat by then.)
      if (this.store.hasMessages) this.#leaf = undefined;
      this.#refreshState()
        .then(() => this.#showChoice(false))
        .catch(() => undefined);
      this.#refreshRole().catch(() => undefined);
    }
    if (payload.event.type === "thinking_level_changed")
      this.#showChoice(payload.event.configured !== "auto");
    if (payload.event.type === "config_update") this.#showChoice(false);
    // omp cleared finished todos on its own; the list it kept comes with the state.
    if (payload.event.type === "todo_auto_clear") this.#refreshState().catch(() => undefined);
    // Plan mode can change outside this pane (another tab, omp's own commands): read it again when omp settles.
    if (payload.event.type === "session_settled") this.#readPlanMode().catch(() => undefined);
  }

  /**
   * Shows the line that says which model or thinking level the chat goes on with, where it stands from now on: read at
   * the turn's end only, it came in above the message sent since, and pushed that and its reply down. omp has written it
   * by the time it tells of a level, and answers for its state after the model is set. `isWritten`: there is one for
   * certain, which after an Edit is the branch's end now.
   */
  #showChoice(isWritten: boolean): void {
    if (!this.store.hasMessages) return;
    if (isWritten) this.#leaf = undefined;
    this.#refreshWindow("chosen");
  }

  /**
   * Reads the newest window again after omp wrote to the file; a new chat's file waits for omp's first reply. A read the
   * link dropped under (a phone asleep, a server restart) is made again on the new link, which it waits for. Returns the
   * first read.
   */
  #refreshWindow(cause: string, from?: string | null, retried = false): Promise<void> {
    const read = this.#reloadWindow(cause, from);
    read.catch((error: unknown) => {
      // Of a chat closed meanwhile nothing is to be read any more.
      if (this.#disposed) return;
      if (error instanceof AppFailure && error.appError.code === "not_found") return;
      if (!retried && error instanceof AppFailure && error.appError.code === "unavailable") {
        this.#refreshWindow(`${cause}-retry`, from, true);
        return;
      }
      throw error;
    });
    return read;
  }

  /**
   * Once a chat is live, what its file holds after the newest entry shown, read once more: nothing on a sound open (a
   * few bytes), the missing messages when the open showed the chat without them. The owner saw a chat "loaded" without
   * the message he had just sent and its reply (Dec 21): the open's replay leaves out turns that ended a while ago, which
   * the file read has only if it was read after they ended. Each time it brings rows the reader did not have, an
   * `open-catchup` trace says how many.
   */
  async #catchUp(): Promise<void> {
    if (this.#disposed || this.store.getSnapshot().working) return;
    if (this.#leaf !== undefined || !this.client.hasCapability("host.window-since")) return;
    const before = this.store.getSnapshot().entries.length;
    try {
      await this.#reloadWindow("catch-up");
    } catch {
      return;
    }
    const added = this.store.getSnapshot().entries.length - before;
    if (added <= 0 || this.#disposed) return;
    this.client.noteTrace({
      marks: {
        added,
        since_open_ms:
          this.#openStartedAt === null ? -1 : Math.round(performance.now() - this.#openStartedAt),
      },
      gaps: [],
      supported: ["open-catchup", ...clientTags()],
    });
  }

  /**
   * The file's entries after `since`, when its newest window `newest` does not reach back to it; null when they are more
   * than a few windows, or another branch's. For a reader further up in the chat: without them the newest window took the
   * place of all that was shown, the message being read among it (773 rows went on Dec 22). A reader at the end has the
   * newest window at once, and what is before it as they scroll up.
   */
  async #readGap(
    sessionFile: SessionFilePath,
    since: string,
    newest: SessionEntry[],
  ): Promise<SessionEntry[] | null> {
    let entries = newest;
    for (let read = 0; read < GAP_WINDOWS; read += 1) {
      const leafId = entries[0]?.parentId ?? null;
      if (leafId === null || this.#disposed) return null;
      const window = await this.client.port(SessionFileStore).readEntryWindow({
        sessionFile,
        leafId: leafId as EntryId,
        since: since as EntryId,
        byteBudget: this.#olderBytes(),
        ...windowCuts(this.client),
      });
      entries = [...(window.entries as unknown as SessionEntry[]), ...entries];
      if (window.since === "found") return entries;
      if (!window.hasOlder) return null;
    }
    return null;
  }

  async #reloadWindow(cause = "open", from?: string | null): Promise<void> {
    const sessionFile = this.#sessionFile;
    if (sessionFile === null) return;
    const leaf = from === undefined ? this.#leaf : from;
    if (leaf === null) {
      this.#windowCause = cause;
      // An answer asked for before is of before.
      if (this.store.windowAsked()()) this.store.setWindow([], false);
      return;
    }
    // The file's newest entry shown already: from the file's end only what is after it comes (a turn's end, a chat
    // opened again), not its whole window again (128 KB took 5-20 s over cross-border links, Dec 20).
    const since =
      leaf === undefined && this.client.hasCapability("host.window-since")
        ? this.store.newestFileId
        : null;
    const isNewest = this.store.windowAsked();
    let window: SessionEntryWindow;
    try {
      window = await this.client.port(SessionFileStore).readEntryWindow({
        sessionFile,
        ...(leaf === undefined ? {} : { leafId: leaf as EntryId }),
        byteBudget: firstWindowBytes(this.client),
        ...windowCuts(this.client),
        // The reader may scroll up from here: the server gets the earlier windows ready meanwhile.
        prepareOlder: true,
        ...(since === null ? {} : { since: since as EntryId }),
      });
    } catch (failure) {
      // omp writes a new chat's file once its first reply is done. Opened again before then (a reload, or the server
      // restarting while it replies) it has no entries yet, and what is live comes with its events; a chat that is gone
      // is said by its open.
      if (!(failure instanceof AppFailure && failure.appError.code === "not_found")) throw failure;
      if (this.#disposed || !isNewest()) return;
      // Nothing written yet: what came by events stays.
      this.#windowCause = `${cause}-not-found`;
      this.store.setWindow([], false, true);
      this.#windowRead = true;
      this.#windowFile = sessionFile;
      return;
    }
    if (this.#disposed || !isNewest()) return;
    // The chat went on from where an Edit had moved to: what was said since is not in this read.
    if (from === undefined && leaf !== this.#leaf) return this.#reloadWindow(cause);
    let entries = window.entries as unknown as SessionEntry[];
    if (since !== null && window.since === "missing" && this.#readerAbove) {
      const joined = await this.#readGap(sessionFile, since, entries);
      if (this.#disposed) return;
      // Read again meanwhile, by a turn's end: what the file has after that is asked for once more.
      if (this.store.newestFileId !== since) return this.#reloadWindow(cause);
      if (joined !== null) {
        entries = joined;
        window = { ...window, since: "found" };
      }
    }
    this.#windowCause = cause;
    const extended =
      since !== null && window.since === "found" && this.store.extendWindow(since, entries);
    // The file's end: what came by events after it stays until the file holds it too.
    if (!extended)
      this.store.setWindow(entries, window.hasOlder, (leaf ?? this.#leaf) === undefined);
    this.#windowRead = true;
    this.#windowFile = sessionFile;
    // The branch the file ends on is what opening the chat shows next time (not a branch an edit went back to).
    if (this.#leaf === undefined && this.#threadId !== null) {
      this.#keepCopy(this.#threadId);
      this.#keepAsLeft();
    }
  }

  /** Keeps the newest of the file's entries shown, for the chat's next open. */
  #keepCopy(threadId: ThreadId): void {
    const { fileEntries } = this.store;
    const shown = keptTail(fileEntries, firstWindowBytes(this.client));
    keepWindow(threadId, {
      entries: shown,
      hasOlder: shown.length < fileEntries.length || this.store.getSnapshot().hasOlder,
    });
    this.#copyEnd = this.store.newestFileId;
  }

  /**
   * Keeps what the chat shows beyond its file (`asLeft.ts`). `sent`: the server just took a message, or it got no turn.
   * After an Edit the chat goes on from there with it, so the copy is of that branch from now on; until then the file's
   * end is what opens.
   */
  #keepAsLeft(sent = false): void {
    const threadId = this.#threadId;
    if (threadId === null || (!sent && this.#leaf !== undefined)) return;
    // Not looked at yet: what is kept is not this page's to replace.
    if (!this.#live && this.#leftKept === undefined) return;
    const { left } = this.store;
    if (left === null && this.#leftKept === false) return;
    if (left !== null && this.#copyEnd !== left.after) this.#keepCopy(threadId);
    this.#leftKept = left !== null;
    keepLeft(threadId, left);
  }

  /**
   * The page moved on from the chat and keeps it no longer. A new chat whose first message waits for it to open goes on
   * until the server has that: closed at once, the message went a minute later, and a new chat begun meanwhile took it
   * for its own.
   */
  async leaves(): Promise<void> {
    if (this.#threadId === null) {
      this.#isLeft = true;
      this.#draft.dispose();
      const waitedIn = this.#home;
      this.#paneChat = leftChat(this.#paneChat);
      unsentMessages.move(waitedIn, this.#home);
      if (this.#sender.isSending)
        await this.#openAnswer.then(
          () => this.whenSent(),
          () => undefined,
        );
    }
    await this.dispose();
  }

  async dispose(): Promise<void> {
    this.#keepAsLeft();
    this.#stopLeaving();
    this.#disposed = true;
    this.#shown.resolve();
    this.#stopFirstAhead?.();
    this.#ahead = null;
    this.#closeInPage();
    this.#sender.dispose();
    // A new chat let go of while it still started: what waits for it stays kept (`deliverUnsent`).
    this.#openFailed(new OpensAgain());
    this.#openWatch?.stop();
    if (this.#timesHeld !== null) clearTimeout(this.#timesHeld.timer);
    this.#dropEarly();
    clearInterval(this.#quietTimer);
    this.#openFrames?.stop();
    this.#stopReopenWait?.();
    this.#stopReopenWait = undefined;
    this.#stopOlderWait?.();
    this.#stopOlderWait = undefined;
    this.#paneListeners.clear();
    this.#openFrames = null;
    this.#stopResync();
    this.#stopRelink();
    this.#heldListeners.clear();
    this.#stopContinue?.();
    this.#stopUsagePause?.();
    this.#services?.stop();
    this.#draft.dispose();
    this.store.dispose();
    // A stream that ended with its chat (a deleted chat) has nothing left to unsubscribe.
    await this.#subscription?.unsubscribe().catch(() => undefined);
    if (this.#threadId !== null) await this.#releaseView(this.#threadId);
  }

  /**
   * The page keeps this chat open while no pane shows it (`chatCache`): its transcript and live events stay, and the
   * view its pane took is let go, so another tab may delete the chat and the server's idle rule decides how long omp
   * stays up. `unpark` takes the view back.
   */
  async park(): Promise<void> {
    this.#parked = true;
    const threadId = this.#threadId;
    if (threadId !== null) await this.#releaseView(threadId);
  }

  /**
   * A pane shows the kept chat again: it takes the view back, unless its first open is still under way and takes it, and
   * asks for its subagents again (letting the view go took what it asked for with it).
   */
  async unpark(): Promise<void> {
    this.#parked = false;
    void this.#readMissed();
    const threadId = this.#threadId;
    if (!this.#openAnswered || threadId === null || this.#viewTaken || this.#disposed) return;
    if (!(await this.#takeViewBack(threadId))) return;
    this.store.setLine(true);
    void this.#followAgents(threadId).catch(() => undefined);
    this.#tellHeld();
  }

  /** Takes this pane's view of the chat back with an open of its own: whether it holds one after. */
  async #takeViewBack(threadId: ThreadId): Promise<boolean> {
    // Taken before the call answers, so a park meanwhile lets it go again (its close follows this open).
    this.#viewTaken = true;
    const link = this.#link;
    try {
      await this.client.port(ChatSessionPort).open({ threadId });
    } catch {
      // The next link's own view, when this link went before the answer; or that of the chat begun again meanwhile.
      if (link === this.#link && threadId === this.#threadId) this.#viewTaken = false;
      return false;
    }
    if (this.#disposed || this.#parked) {
      await this.#releaseView(threadId);
      return false;
    }
    this.#viewInstance = this.client.instanceId;
    return true;
  }

  /**
   * A link that drops lets go of every view it held, with the message updates asked over it and the tools a page gave
   * the chat over it (the server's `releaseConnection`). Once the link is open again to the same server, a chat a pane
   * shows takes its view back, asks for its message updates again and tells `onHeld` (the embed gives its tools
   * again). A server that restarted is first asked whether it still has the chat (the resync's state read), so an open
   * here never starts a chat whose omp ended with the old server: that one the pane opens afresh. A kept chat takes its
   * view back when it is shown (`unpark`); a chat whose first open is still under way takes its view with that open.
   *
   * A spare that takes a silent link's place at once shows no drop: the page went on as if it held its chats, a side
   * panel's chat had lost the tools of the app around it, and a new chat was stopped after half a minute (until
   * 2026-12-24). So each new link is heard, not the state alone.
   */
  #holdAcrossLinks(): () => void {
    const lost = (): void => {
      this.#link += 1;
      if (this.#openAnswered) this.#viewTaken = false;
      this.#held = false;
      this.store.setLine(false);
    };
    const stopState = this.client.onConnectionState(({ state }) => {
      if (state !== "open") lost();
    });
    const stopLinks = this.client.onNewLink(() => {
      lost();
      if (this.client.instanceId !== this.#viewInstance) {
        if (this.#missed !== null && !this.#parked) this.#readMissedSoon();
        return;
      }
      if (
        this.#openAnswered &&
        !this.#parked &&
        !this.#disposed &&
        Date.now() - this.#lastEventAt > STATE_AT_ONCE_MS
      ) {
        this.#stateOfLink = {
          link: this.#link,
          threadId: this.#threadId,
          read: this.#stateFirst(),
        };
      }
      void this.#holdAgain();
    });
    return () => {
      stopState();
      stopLinks();
    };
  }

  async #holdAgain(): Promise<void> {
    const threadId = this.#threadId;
    if (!this.#openAnswered || threadId === null || this.#parked || this.#disposed) return;
    if (this.#viewTaken) return;
    const link = this.#link;
    if (!(await this.#takeViewBack(threadId))) {
      // Gone from the server while the link was down: a new chat with nothing in it yet starts again in its place. When
      // this link went too, the next one asks.
      if (link === this.#link) await this.#renewEmpty(threadId).catch(() => false);
      return;
    }
    // What it heard of its subagents went with the view: after a dropped line, ones that had ended ran on in the list, and
    // new ones never showed (until 2026-12-24).
    void this.#followAgents(threadId).catch(() => undefined);
    const chat = this.client.port(ChatSessionPort) as ChatSessionClient;
    await chat.setEventOptions({ threadId, messageUpdates: "delta" }).catch(() => undefined);
    if (this.#disposed || this.#parked) return;
    // Its answer comes after all that the stream had for this page.
    if (link === this.#link) this.store.setLine(true);
    this.#tellHeld();
  }

  /**
   * The chat a send found gone from the server: its omp stopped while no page held it (the computer slept and the server
   * stopped the chats it held longest, or the server restarted), or, a new chat never saved, stopped and cannot go on.
   * A saved chat is opened again from its file; a new chat with nothing in it yet starts again in its place. Whether the
   * chat is open again, for the send to go there.
   */
  async #bringBack(failure: AppFailure): Promise<boolean> {
    const threadId = this.#threadId;
    if (threadId === null || this.#disposed) return false;
    if (this.#renewing !== null) return this.#renewing;
    if (failure.appError.code === "not_found") {
      // The server holds no view of a chat it no longer has.
      this.#viewTaken = false;
      this.#held = false;
      if (await this.#takeViewBack(threadId)) {
        this.store.setLine(true);
        void this.#followAgents(threadId).catch(() => undefined);
        this.#tellHeld();
        return true;
      }
    }
    return this.#renewEmpty(threadId);
  }

  /**
   * A chat with nothing in it yet that the server no longer has, or whose omp stopped before it was saved (an empty chat
   * leaves no file to open again), starts again in its place, in the same folder, and this window follows it: its view,
   * its stream, the options a chat is opened with, its subagents, and the tools a page gives it (`onHeld`). A new chat is
   * one; so is a chat opened by its id that turned out empty (a host's panel keeps the id of the chat it showed before
   * anything was written). What is typed stays in the box. Whether it was renewed.
   *
   * Once for each chat (`old`) that is gone: the page that finds the server started anew and a message sent at that
   * moment both came here, each began a chat, and the message went to one while the page showed the other.
   */
  #renewEmpty(old: ThreadId): Promise<boolean> {
    if (this.#renewing !== null) return this.#renewing;
    if (this.#threadId !== old) return Promise.resolve(true);
    this.#renewing = this.#startInPlace(old).finally(() => {
      this.#renewing = null;
    });
    return this.#renewing;
  }
  #renewing: Promise<boolean> | null = null;

  async #startInPlace(old: ThreadId): Promise<boolean> {
    if (this.#disposed || this.#parked) return false;
    // A chat opened by its id counts as empty only once its transcript was read and held nothing, and not when an edit
    // rewound it to its start (its messages are in the file, past the leaf): such a chat is never replaced.
    if (this.target.kind !== "new" && !this.#windowRead) return false;
    if (this.#leaf !== undefined) return false;
    if (this.store.getSnapshot().stream !== null || this.store.hasMessages) return false;
    const chat = this.client.port(ChatSessionPort) as ChatSessionClient;
    // In the folder the chat runs in, which is not always the folder of the pane that shows it.
    const folderPath = this.#chatFolder ?? this.folder;
    // On the same program: with none named, the next message would go to omp, with its model and account.
    const { harness } = this;
    const opened = await this.#program.open((asked) =>
      chat.open({
        folderPath,
        start: "new",
        ...(harness === undefined ? {} : { harness }),
        ...asked,
      }),
    );
    this.#chatFolder = folderPath;
    if (this.#disposed || this.#parked) {
      await chat.close({ threadId: opened.threadId }).catch(() => undefined);
      return false;
    }
    // A view still held on the stopped chat is let go.
    if (this.#viewTaken) void chat.close({ threadId: old }).catch(() => undefined);
    const link = this.#link;
    const stream = this.#subscription;
    this.#threadId = opened.threadId;
    this.#sessionFile = opened.sessionFile;
    this.#viewTaken = true;
    this.#viewInstance = this.client.instanceId;
    this.#draft.keepFor(opened.threadId);
    unsentMessages.move(threadHome(old), threadHome(opened.threadId));
    this.#live = false;
    this.#subscription = await this.client.subscribe(ChatSessionPort, "event", {
      scope: opened.threadId,
      afterSeq: 0,
      onEvent: (payload, seq) => this.#onEvent(payload, seq),
    });
    this.#live = true;
    await stream?.unsubscribe().catch(() => undefined);
    await Promise.all([
      chat.setEventOptions({ threadId: opened.threadId, messageUpdates: "delta" }),
      this.#askInCards(),
      this.#refreshState().catch(() => undefined),
    ]);
    if (this.#disposed) return false;
    // From here on it hears of the new chat as it happens, not late.
    if (link === this.#link) this.store.setLine(true);
    this.#followAgents(opened.threadId).catch(() => undefined);
    this.#tellHeld();
    return true;
  }

  /** Asks the server's running chats which folder this chat runs in; nothing is said when it does not list it. */
  async #learnFolder(threadId: ThreadId): Promise<void> {
    try {
      const listed = await this.client.port(RunningChatsPort).list({});
      const mine = listed.chats.find((chat) => chat.threadId === threadId);
      if (mine !== undefined && !this.#disposed && this.#threadId === threadId) {
        this.#chatFolder = mine.folder;
      }
    } catch {
      // A server from before the list has none to give: the pane's folder stands.
    }
  }

  /** Lets go of the view this pane's open took, once. */
  async #releaseView(threadId: ThreadId): Promise<void> {
    if (!this.#viewTaken) return;
    this.#viewTaken = false;
    this.#held = false;
    // The server answers a chat it no longer has (deleted meanwhile) with nothing to do, and a lost connection has let
    // go of every view already, so a failure here leaves nothing held.
    await this.client
      .port(ChatSessionPort)
      .close({ threadId })
      .catch(() => undefined);
  }
}

/**
 * A server that predates a method refuses its name: said in words a person acts on. The chat's omp refusing what it
 * was asked (its own `invalid_params`, which the server also passes on as `invalid_args`) carries omp's code and its
 * own words.
 */
function olderServer(failure: unknown, cannot: string): unknown {
  return failure instanceof AppFailure &&
    failure.appError.code === "invalid_args" &&
    failure.appError.omp === undefined
    ? new Error(`This app server cannot ${cannot} yet; it needs an update.`)
    : failure;
}

/** A chat whose omp predates search keys, or a server that does: said in words a person acts on. */
function olderSearch(failure: unknown): unknown {
  if (failure instanceof AppFailure && failure.appError.omp?.code === "unknown_method") {
    return new Error(
      "This chat still runs on the version from before the update, which has no search engine keys. It moves to the new one once this reply ends.",
    );
  }
  return olderServer(failure, "set search engine keys");
}

/** The words for a chat still on an omp from before pause: the server moves it to the new omp once its reply ends. */
const OLDER_OMP =
  "This chat still runs on the version from before the update. It moves to the new one once this reply ends; Stop ends the reply now.";

/** The words for a file attached in a chat still on an omp from before files: it moves to the new omp once settled. */
const OLDER_OMP_FILES =
  "This chat still runs on the version from before the update, which takes no files. It moves to the new one once this reply ends; attach the file again then.";
