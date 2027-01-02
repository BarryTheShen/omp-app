/**
 * One chat, open on the server and followed live: the web app's open (`apps/ui/src/chat/controller.ts` `#open`) without
 * what only a browser pane does (panes kept, embeds, side questions, perf marks). Its state is the web app's
 * own `ChatStore`, read by React with `useSyncExternalStore`.
 *
 * Order, as the web app's: the server's open goes out first, then the file's window is read; the subscription follows
 * the window, from the first event the server holds (`afterSeq: 0`), so nothing between them is lost; the replay applies
 * as history, live events as news. A finished turn is read back from the file, so every entry has omp's own id.
 */

import {
  type AppClient,
  type AppClientSubscription,
  notePlace,
  noteStep,
  oneAtATime,
  stepsAround,
} from "@omp-app/client";
import {
  AppFailure,
  type ChatSessionClient,
  type ChatSessionEvent,
  ChatSessionPort,
  type EntryId,
  expandMentions,
  type FileSearchCandidate,
  FileSearchPort,
  type FolderPath,
  type McpCommandActionResult,
  type McpCommandScope,
  type McpCommandServerSummary,
  McpCommandsPort,
  type SessionEntryOutputArgs,
  type SessionEntryWindow,
  type SessionFile,
  SessionFilePath,
  SessionFileStore,
  type StatsChat,
  StatsPort,
  type TaskWhen,
  type ThreadId,
  type UsageBudgetsResult,
  type UsageSharesResult,
} from "@omp-app/contracts";
import type { SessionEntry } from "@omp-app/contracts/chat";
import {
  type AssignModelRoleParams,
  type ChatHostCommand,
  type ChatHostImage,
  type ChatHostMethod,
  type ChatHostMethodMap,
  type ClearModelRoleParams,
  type ExtensionCompletion,
  type HostDialogAnswer,
  isHostDialogRequest,
  type JobDetail,
  type JobList,
  type LoginProvider,
  type LoginResult,
  type McpReauthResult,
  type ModelHub,
  type PlanFile,
  type ProviderAccounts,
  type QueuedMessage,
  type RoleModel,
  type SearchEngine,
  type SearchEngines,
  type SearchTest,
  type SignedOut,
  ThinkingLevelParams,
} from "@omp-app/contracts/chat-host";
import { readEnded, wakeFailure } from "../../ui/src/agents/endedRead";
import { type BtwRecord, BtwStore, keptBtw, withBtwCommand } from "../../ui/src/btw/btw";
import { ChatDraft } from "../../ui/src/chat/drafts";
import { type ChatFeature, harnessOf } from "../../ui/src/chat/harness";
import { OMP_ID } from "../../ui/src/chat/newChatsOn";
import { chatIsGone, lostWithTheLink } from "../../ui/src/chat/openFailure";
import { pauseAllChats } from "../../ui/src/chat/pauseAll";
import { RunsOn } from "../../ui/src/chat/runsOn";
import {
  MessageSender,
  OpensAgain,
  stopReply,
  TAKEN_BACK,
  takeOutOfQueue,
} from "../../ui/src/chat/sender";
import { askOnce, newSendId } from "../../ui/src/chat/sendOnce";
import { ShownSaid } from "../../ui/src/chat/shownReport";
import { signBackIn, stillSignedOut } from "../../ui/src/chat/signBackIn";
import {
  type ChatModel,
  type ChatSnapshot,
  ChatStore,
  type PlanProposal,
  roleChoice,
  toChatModel,
} from "../../ui/src/chat/store";
import type { ShellRun } from "../../ui/src/chat/triggers";
import {
  askedBack,
  leftChat,
  newChatHome,
  threadHome,
  type UnsentHome,
  unsentMessages,
} from "../../ui/src/chat/unsent";
import { readStep } from "../../ui/src/chat/wholeStep";
import { windowCuts } from "../../ui/src/chat/windowCuts";
import { addTask } from "../../ui/src/dashboard/addTask";
import { afterOutage, follow } from "../../ui/src/follow";
import { whenLinkQuiet } from "../../ui/src/linkQuiet";
import { type OpenWatch, watchOpen } from "../../ui/src/perf/openWatch";
import { timedWait } from "../../ui/src/perf/waits";
import { followChatServices } from "../../ui/src/shares/chatServices";
import { beginPersistent } from "../../ui/src/standing/persistentChats";
import { stepDone } from "./appTimes";
import { boxAttachments, NEW_CHAT_BOX } from "./boxAttachments";
import { backToBox } from "./boxBack";
import { callId } from "./callId";
import type { ChatCache } from "./chatCache";
import type { ChatHistory, KeptEntries } from "./chatHistory";
import { linkSpeed } from "./linkSpeed";
import { chooseProgram } from "./newChatPrograms";
import { openChats } from "./openChats";

/** A thinking level omp takes: `off`, then the model's own. */
export type ThinkingLevelName = ChatHostMethodMap["set_thinking_level"]["params"]["level"];

/** A phone's window of the chat's file, first and each older one: enough for a screen and more, quick on a slow link. */
export const WINDOW_BYTES = 128 * 1024;
/**
 * A window read while the rows do not yet fill the screen, or the reader nears the oldest loaded row: a chat of long
 * tool runs holds few rows in 128 KB (its steps fold into one group). With outputs cut to 2 KB each, 256 KB holds
 * about 190 entries, several screens of folded steps; 1 MB held 730 and took 4.3 s on a relay's 250 KB/s for each load
 * while scrolling up (stress test, 2026-12-04).
 */
export const FILL_WINDOW_BYTES = 256 * 1024;
/**
 * The window and the fill on a slow link (`linkSpeed`): a 128 KB window, a 256 KB fill and a 128 KB read ahead held the
 * owner's 3.5 KB/s link two minutes per chat open, and every other request waited behind them (2026-12-22).
 */
export const SLOW_WINDOW_BYTES = 32 * 1024;
export const SLOW_FILL_WINDOW_BYTES = 64 * 1024;
/**
 * How much of a chat above the oldest row shown is read onto the phone ahead of the reader (`#readAhead`), once: it stays
 * there (`chatHistory.ts`). Light windows (`host.window-light`) hold a few hundred entries in 128 KB.
 */
const AHEAD_BYTES = 512 * 1024;
const SLOW_AHEAD_BYTES = 192 * 1024;
/**
 * A chat's subscription and setup on their way (`NativeChat.#goLive`): its events wait in `held` while that is a list,
 * and are dropped once `dropped` is set.
 */
interface OpenLive {
  readonly threadId: ThreadId;
  readonly subscribing: Promise<AppClientSubscription<ChatSessionEvent>>;
  readonly setup: Promise<unknown>;
  held: [payload: ChatSessionEvent, seq: number][] | null;
  dropped: boolean;
}

/** How long after a Stop was answered the chat may still tell what became of the message. */
const TOLD_WITHIN_MS = 5_000;
/** How long an open's times wait, once live, for the chat's rows to be on screen before they are sent without them. */
const DRAWN_WAIT_MS = 3_000;
/** By then the list has drawn a window of older messages that landed, on a busy phone too. */
const OLDER_DRAWN_MS = 600;

/** A chat on the server's list (with its folder, when known), or a new one in a folder. */
export type ChatTarget =
  | {
      readonly kind: "existing";
      readonly threadId: ThreadId;
      readonly folder: FolderPath | null;
      /** Its file when the list knows it: its window is read alongside the open, not after it. */
      readonly sessionFile?: SessionFilePath | null;
    }
  | {
      readonly kind: "new";
      readonly folder: FolderPath;
      /** The name its box and messages are kept under until it has an id (`freeHome`); the phone's one without. */
      readonly home?: string;
      /** The id it had when the app ended, with nothing said in it. */
      readonly threadId?: ThreadId;
      /** The program it is to run on, by its name on the server; omp without. */
      readonly harness?: string;
      /** It becomes a persistent agent with its first message (`beginsPersistent`), as chosen in the one it replaces. */
      readonly persistent?: boolean;
    };

/** What the phone keeps of the chats, as a chat on screen uses it. */
type ChatCopies = Pick<
  ChatCache,
  "window" | "newest" | "keepShown" | "history" | "left" | "keepLeft"
>;

export class NativeChat {
  readonly store = new ChatStore();
  /**
   * The branch's entries above one entry (`above`, the oldest one read when counted), from the server's count with each
   * window, for the chat's scroll thumb: tied to that entry, so a screen drawn from other entries never uses it.
   */
  olderCount: { readonly above: string; readonly entries: number } | null = null;
  /** What is typed in this chat's box, kept on the phone and on the server (the web's `ChatDraft`). */
  readonly draft: ChatDraft;
  /**
   * Where what is attached in this chat's box is kept (`boxAttachments`): under its id, and for a new chat, as its text,
   * under one name until its first message is sent.
   */
  get box(): string {
    return this.#box;
  }
  #box: string;
  /**
   * The name a new chat's text, attachments and messages are kept under until it has an id. The phone shows one new chat
   * at a time, and a relaunch finds what it had under the same one; chats side by side each have their own (`freeHome`).
   */
  #newBox: string;
  /** Nobody sees it any more, and it goes on until its first message is sent (`leaves`). */
  #isLeft = false;
  /** The chat's side questions (omp's `/btw`): their answers stream here, not into the chat's store. */
  readonly btw = new BtwStore((text) => this.store.toast(text, "info"));
  #threadId: ThreadId | null;
  readonly #program: RunsOn;
  readonly #sender: MessageSender;
  /** Messages sent into a new chat that has no id yet. */
  readonly #awaitingId: { resolve(): void; reject(failure: unknown): void }[] = [];
  #sessionFile: string | null = null;
  #subscription: AppClientSubscription<ChatSessionEvent> | null = null;
  #live = false;
  #disposed = false;
  /** omp answered that it has no roles to switch between (`get_role_models` unknown): not asked again. */
  #noRoles = false;
  #viewHeld = false;
  #replayEndedTurn = false;
  /**
   * Where omp continues when it is not the file's last entry: the entry an Edit moved back to (in this app or another
   * window), or null for before the first one. The window is read from there, as the web app's (`#followLeaf`).
   */
  #leaf: string | null | undefined = undefined;
  #stopLinkWatch: () => void;
  #stopResync: () => void;
  /** Stops following when the app continues this chat by itself after a usage limit. */
  #stopContinue: () => void = () => {};
  /** Stops following this chat's usage pause. */
  #stopUsagePause: () => void = () => {};
  /** The services this chat started that are shared by themselves (#2788), followed. */
  #services: ReturnType<typeof followChatServices> | null = null;
  /** omp's `/` commands, read once, then kept current by omp's `available_commands`. */
  #commands: Promise<readonly ChatHostCommand[]> | null = null;
  /** The open under way (a new chat has no id until it answers: what is sent meanwhile waits for it). */
  #opening: Promise<void> | null = null;
  /** The older window being read ahead of the reader now, and the entry it is read before (`#readAhead`). */
  #ahead: { readonly before: string; readonly read: Promise<SessionEntryWindow> } | null = null;
  #readingAhead = false;
  /** Lets go of the wait for a quiet link before the next window is read ahead. */
  #stopAheadWait: (() => void) | undefined;
  /** Whole entries read for opened parts that came cut (`wholeEntry`), by entry id. */
  readonly #wholeEntries = new Map<string, Promise<Record<string, unknown> | undefined>>();
  #stopFirstAhead: (() => void) | undefined;
  readonly #gone = new Set<() => void>();
  readonly #refused = new Set<(why: unknown) => void>();
  readonly #moved = new Set<(threadId: ThreadId) => void>();
  readonly #elsewhere = new Set<(program: string) => void>();
  /**
   * When the open started (the screen made for the tap; a retry starts again), and when each of its steps ended (ms
   * after it): the server's log gets them at the end.
   */
  #openedAt = performance.now();
  /** Opens tried so far: a retry after a failed one times from its own start. */
  #opens = 0;
  /** The open's times wait for the rows to be on screen (`drawn_ms`) a while after it is live. */
  #timesHeld: ReturnType<typeof setTimeout> | null = null;
  /** An open not live within 2 minutes is reported stuck (the slow-load alarm). */
  #openWatch: OpenWatch | null = null;
  /** The subscription and setup sent beside the open (`host.open-early`), until the open takes them or lets them go. */
  #early: OpenLive | null = null;
  readonly #marks: Record<string, number> = {};
  /** What started the window read the store is taking in now, named in a `rows-dropped` trace. */
  #windowCause = "open";
  /** A re-take after the link came back that left a read undone, tried again once the link is quiet. */
  #stopRetakeRetry: (() => void) | undefined;
  /** The link's return whose re-take (`#retake`) has still to read the chat's file and state; null with none. */
  #retaking: symbol | null = null;

  /** What the phone keeps of the chat: its last entries, shown before the open answers, and its older parts. */
  readonly #windows: ChatCopies | null;

  constructor(
    readonly client: AppClient,
    private readonly target: ChatTarget,
    windows: ChatCopies | null = null,
  ) {
    this.#threadId = target.threadId ?? null;
    this.#folder = target.folder;
    this.beginsPersistent = target.kind === "new" && target.persistent === true;
    this.#program = new RunsOn(
      client,
      this.store,
      target.kind === "existing" ? harnessOf(target.threadId) : target.harness,
    );
    this.#windows = windows;
    openChats(client).add(this);
    // What the phone kept of this chat shows at once instead of a spinner (over a slow link the open takes seconds to
    // minutes); the server's window replaces it, keeping only kept entries older than its own first one.
    // What stood below that when the chat was last seen comes back with it (`asLeft.ts`).
    const kept = target.kind === "existing" ? windows?.window(target.threadId) : null;
    const left = target.kind === "existing" ? (windows?.left(target.threadId) ?? null) : null;
    const entries = (kept?.window.entries ?? []) as unknown as SessionEntry[];
    if (left !== null || entries.length > 0)
      this.store.takeUp(left, entries, kept?.window.hasOlder ?? false);
    if (kept !== null && kept !== undefined && entries.length > 0) {
      if (kept.window.oldestId !== null && kept.window.olderEntries !== undefined)
        this.olderCount = { above: kept.window.oldestId, entries: kept.window.olderEntries };
      this.#marks.kept_window_ms = 0;
    }
    // What is typed in the box, kept on the phone and on the server as the web app keeps it. A new chat's is kept under
    // its name until omp opens it (one name on the phone, which shows one new chat at a time), where a relaunch finds it.
    this.draft =
      target.kind === "existing"
        ? new ChatDraft(client, target.threadId)
        : ChatDraft.forNewChat(client, target.home ?? NEW_CHAT_BOX, target.threadId);
    this.#newBox = (target.kind === "new" ? target.home : undefined) ?? NEW_CHAT_BOX;
    this.#box = target.kind === "existing" ? target.threadId : this.#newBox;
    this.#sender = this.#newSender();
    this.#stopLinkWatch = this.#holdAcrossLinks();
    // The owner saw his newest messages vanish after coming back to the app (2026-12-22): a window that takes the
    // newest rows off the screen says so, with what read it and why.
    this.store.onTailLost = (lost) =>
      this.#trace(["rows-dropped", this.#windowCause], {
        lost: lost.lost,
        before: lost.before,
        after: lost.after,
        window: lost.window,
        live_kept: lost.liveKept,
        working: this.store.getSnapshot().working ? 1 : 0,
      });
    if (target.kind === "new")
      this.store.subscribe(() => {
        if (this.store.hasMessages) this.#hasBegun();
      });
    this.store.onNoBox = (sent) => void backToBox(this.client, this, [sent]);
    this.store.onSentFound = () => void this.#readState().catch(() => undefined);
    this.store.onSentOver = () => this.keepAsLeft(true);
    // Events of this chat's stream the link lost (a gap, an outdated resume, a server that restarted): what they said
    // is read again from the file and the chat's state.
    this.#stopResync = client.onResync((event) => {
      const threadId = this.#threadId;
      if (threadId === null) return;
      if (event.stream !== undefined && !event.stream.endsWith(`/${threadId}`)) return;
      if (event.reason === "instance-changed" || event.reason === "stale-resume")
        this.store.newsLost();
      this.#readAgain();
    });
    this.shown = new ShownSaid({
      client,
      device: "iphone",
      now: () =>
        this.#threadId === null || !this.#live || this.#subscription === null
          ? null
          : { threadId: this.#threadId, arrived: this.#subscription.lastSeq },
      drawn: () =>
        this.#drawn === this.store.getSnapshot() && this.store.pendingDraw.frameMs === null,
      rests: () => !this.store.getSnapshot().working,
      catchUp: (where) => {
        if (where === "not-drawn") this.store.redraw();
        else this.#readAgain();
      },
    });
  }

  /** The link was lost while the chat opened, and events with it. */
  #missedAtOpen = false;

  /** Events of this chat were missed: its newest messages, its state and its agents are read again. */
  readonly #readAgain = oneAtATime(async () => {
    const threadId = this.#threadId;
    // While the chat opens, what it asked may be answered by now, and is of before: read again once it is open.
    if (this.store.getSnapshot().phase === "connecting") this.#missedAtOpen = true;
    if (!this.#live || this.#disposed || threadId === null) return;
    const live = this.#catchUpLive();
    // The link just came back, and taking the chat's view back reads all of it in a moment: read here too, its newest
    // messages came twice (31 KB each over the owner's phone link, Dec 22).
    if (this.#retaking !== null) return live;
    await Promise.allSettled([
      live,
      this.#readWindow("resync"),
      this.#readState(),
      this.#readAsked(threadId),
      this.#followAgents(threadId),
    ]);
  });

  /** What the view drew last, and what this chat says of it to the server (`shownReport.ts`). */
  #drawn: ChatSnapshot | null = null;
  readonly shown: ShownSaid;

  /** The view has `snapshot` on the screen. */
  noteShown(snapshot: ChatSnapshot): void {
    this.#drawn = snapshot;
    this.shown.note();
  }

  /**
   * Hears that this new chat no longer exists on the server (it had no message yet when the server restarted, so it has
   * no file to come back from): the screen starts a new one in its place, which sends what this one had on its way.
   * Returns what stops it.
   */
  onGone(listener: () => void): () => void {
    this.#gone.add(listener);
    return () => this.#gone.delete(listener);
  }

  /**
   * Hears that the server would not take the chat up again over a link that works, and why: it is as one that could not
   * open, and what it shows stays. Returns what stops it.
   */
  onRefused(listener: (why: unknown) => void): () => void {
    this.#refused.add(listener);
    return () => this.#refused.delete(listener);
  }

  /**
   * The chat's id changed on the server (a new chat's kept-ready id gives way to its own as its first reply starts):
   * whoever holds the id (the screen's list, the chat kept for the next launch) takes the new one. Returns what stops it.
   */
  onMoved(listener: (threadId: ThreadId) => void): () => void {
    this.#moved.add(listener);
    return () => this.#moved.delete(listener);
  }

  /** Something was said in this new chat: whoever would open it again opens it as any other. Returns what stops it. */
  onBegun(listener: () => void): () => void {
    this.#begun.add(listener);
    return () => this.#begun.delete(listener);
  }
  readonly #begun = new Set<() => void>();

  /**
   * Hears that what this new chat finds on its way was sent to a new chat of another program (`HarnessInfo.id`): the
   * screen opens it on that one, which sends it. Returns what stops it.
   */
  onRunOn(listener: (program: string) => void): () => void {
    this.#elsewhere.add(listener);
    return () => this.#elsewhere.delete(listener);
  }

  /** A new chat with nothing in it yet, which the server lost. */
  #lostEmpty(failure: unknown): boolean {
    return (
      this.target.kind === "new" &&
      !this.store.hasMessages &&
      failure instanceof AppFailure &&
      failure.appError.code === "not_found"
    );
  }

  /** The program that runs the chat, by its name on the server; undefined for omp. */
  get harness(): string | undefined {
    return this.#program.harness;
  }

  /** Whether this new chat can still run on another program: its first message fixes it. */
  get programOpen(): boolean {
    return this.target.kind === "new" && !this.#program.fixed;
  }

  /** Whether the chat's program can do this of what the app offers: what it cannot is not offered, nor asked for. */
  can(feature: ChatFeature): boolean {
    return this.#program.can(feature);
  }

  /** The folder the chat works in; null when the app does not know it. */
  get folder(): FolderPath | null {
    return this.#folder;
  }
  #folder: FolderPath | null;
  readonly #placed = new Set<() => void>();
  /** Hears that the chat's folder is known now. Returns what stops it. */
  readonly onFolder = (listener: () => void): (() => void) => {
    this.#placed.add(listener);
    return () => this.#placed.delete(listener);
  };

  /**
   * A chat opened by its id alone (a search by meaning, a notification, a link): the server says which folder it is of.
   * It was taken for one of the folder the list shows, whose files `@` and a file's link then offered.
   */
  #askFolder(): void {
    if (this.#folder !== null || this.#sessionFile === null) return;
    this.readRow()
      .then(({ cwd }) => {
        if (this.#disposed) return;
        this.#folder = cwd;
        this.#followContinue();
        this.#followUsagePause();
        for (const listener of [...this.#placed]) listener();
      })
      // Not known then, as before the chat opened: its next opening asks again.
      .catch(() => undefined);
  }

  /** What a list says of the chat, from its file: its folder, its name. Read once it is open, and only once. */
  readRow(): Promise<SessionFile> {
    this.#row ??= this.client
      .port(SessionFileStore)
      .readSessionRow({ sessionFile: this.#sessionFile as SessionFilePath })
      .catch((failure: unknown) => {
        this.#row = undefined;
        throw failure;
      });
    return this.#row;
  }
  #row: Promise<SessionFile> | undefined;

  /** The chat's file on the server; none before omp wrote it. */
  get sessionFile(): string | null {
    return this.#sessionFile;
  }

  /** A chat begun here (New chat), as against one of the list. */
  get isNew(): boolean {
    return this.target.kind === "new";
  }

  /** The chat's id: known from the start for a chat on the list, once it opened for a new one. */
  get threadId(): ThreadId | null {
    return this.#threadId;
  }

  /**
   * Opens the chat: its view on the server, its file's last window, its events and state. A failed open leaves nothing
   * held, so it can be tried again.
   */
  open(): Promise<void> {
    this.#sender.resume();
    this.#opening = this.#open().catch(async (failure: unknown) => {
      this.#isGone = chatIsGone(failure);
      // The screen opens it again once the link is back, and its messages go then.
      if (this.#isLeft) this.#idKnown(new OpensAgain());
      else if (!lostWithTheLink(failure)) this.#idKnown(failure);
      // One the app before had open, which the server lost since.
      if (this.target.threadId !== undefined && this.#lostEmpty(failure)) this.#giveWay();
      await this.#letGo();
      throw failure;
    });
    return this.#opening;
  }

  /** The chat is open no more: what it held on the server goes, until the next open. */
  async #letGo(): Promise<void> {
    this.#dropEarly();
    const subscription = this.#subscription;
    this.#subscription = null;
    this.#live = false;
    await subscription?.unsubscribe().catch(() => undefined);
    await this.#release();
  }

  /** Waits for an open under way that has not given the chat its id yet (a message sent at once into a new chat). */
  async #whenOpen(): Promise<void> {
    if (this.#threadId === null) await this.#opening?.catch(() => undefined);
  }

  /** What an open asks for: a new chat that was open already has an id, and a start would begin another in its place. */
  get #asked(): ChatTarget {
    const { target } = this;
    const threadId = this.#threadId;
    return target.kind === "new" && threadId !== null
      ? { kind: "existing", threadId, folder: target.folder }
      : target;
  }

  async #open(): Promise<void> {
    const target = this.#asked;
    if (target.kind === "existing")
      for (const other of openChats(this.client))
        if (other !== this && other.threadId === target.threadId) other.givesWay?.();
    noteStep("opens chat");
    notePlace({ chat: target.kind === "existing" ? target.threadId : null });
    if (this.#opens++ > 0) this.#openedAt = performance.now();
    this.#openWatch?.stop();
    this.#openWatch = watchOpen(this.client, ["native", "react-native"], () => this.#marks);
    const chat = this.#chat();
    const { harness } = this;
    const opening = this.#program.open((asked) =>
      chat.open(
        target.kind === "existing"
          ? { threadId: target.threadId, ...asked }
          : {
              folderPath: target.folder,
              start: "new",
              ...(harness === undefined ? {} : { harness }),
              ...asked,
            },
      ),
    );
    // A listed chat's window is read beside its open, as the web page does: on a slow link the two round trips went one
    // after the other (an open of 13 s, then the window). Awaited below; a failure meanwhile is not left unhandled.
    const early = target.kind === "existing" ? (target.sessionFile ?? null) : null;
    let reading: Promise<void> | undefined;
    if (early !== null) {
      this.#sessionFile = early;
      reading = this.#readWindow();
      reading.catch(() => undefined);
    }
    // A chat opened by its id goes live in one round trip where the server lets the chat's requests go beside its open
    // (`host.open-early`): the subscription and the setup go now; their events wait for the window (`held`).
    if (target.kind === "existing" && this.client.hasCapability("host.open-early"))
      this.#early = this.#goLive(target.threadId, true);
    const opened = await opening;
    this.#viewHeld = true;
    // Left while it still opened: a new chat with nothing in it goes from the server with this view, so what waits for it
    // stays under its own name, for one begun anew (`deliverUnsent`). Under this id it was never sent.
    if (this.#disposed) return this.#release(opened.threadId);
    this.#threadId = opened.threadId;
    if (!this.#isLeft) notePlace({ chat: opened.threadId });
    if (target.kind === "new") {
      if (!this.#isLeft) this.draft.keepFor(opened.threadId);
      unsentMessages.begun(this.#newHome, threadHome(opened.threadId), target.harness);
    }
    this.#idKnown();
    this.#mark("open_ms");
    if (reading !== undefined && opened.sessionFile === early) await reading;
    else if (target.kind === "new") {
      // A new chat has no file until its first reply is done: reading it only answered "not found", one round trip of up
      // to 8 s on the owner's link (2026-12-21) before the chat went live.
      this.#sessionFile = opened.sessionFile;
      if (!this.#disposed) this.store.setWindow([], false, true);
    } else {
      // The open named another file (the chat moved meanwhile) or none was known: its window is read now.
      this.#sessionFile = opened.sessionFile;
      await this.#readWindow();
    }
    this.#mark("file_window_ms");
    if (this.#disposed) return this.#release();
    // What went beside the open serves when the open kept the chat's id; a chat the open found moved goes live now, under
    // its new id, and what went early is let go.
    const pending = this.#early;
    const kept = pending !== null && pending.threadId === opened.threadId;
    if (pending !== null && !kept) this.#dropEarly();
    const { subscribing, setup } = kept ? pending : this.#goLive(opened.threadId, false);
    if (kept) {
      // The window is in the store: the events heard meanwhile follow it, in order, and the next ones go straight on.
      const held = pending.held ?? [];
      pending.held = null;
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
    this.#mark("subscribed_ms");
    // What came neither in the window nor in the replay (a turn that ended between them, or a history the server no
    // longer holds) is read from the file once more; a reply still running whose start the server let go comes as
    // omp has it so far.
    if (this.#subscription.historyLost) void this.#catchUpLive();
    if (this.#subscription.historyLost || (this.#replayEndedTurn && this.store.beyondWindow))
      this.#refreshWindow("history-lost");
    await setup;
    if (this.#disposed) return;
    this.store.setPhase("live");
    this.#mark("live_ms");
    const missed = this.#missedAtOpen;
    this.#missedAtOpen = false;
    if (missed) void this.#readAgain();
    // A message the chat has no copy of yet, after the turns the server told again: only the state read now says
    // whether its own turn is to come. And with the history gone, what the server told between the state's first read and
    // the subscription reached nobody: a message put in the queue then stood nowhere.
    else if (this.#subscription.historyLost || this.store.pendingDraw.sending)
      this.#readState().catch(() => undefined);
    this.#sender
      .takeBackLeft(opened.threadId, (messages) => {
        void backToBox(this.client, this, messages);
        this.store.toast(TAKEN_BACK, "info");
      })
      .catch(() => undefined);
    const speed = linkSpeed.kbPerSecond;
    if (speed !== undefined) this.#marks.link_kbps = Math.round(speed);
    this.#openWatch?.live();
    this.#reportTimes();
    // Once the open's own work is through: what the file holds after the newest entry shown is read once more
    // (`#catchUp`), and the parts above the oldest are read ahead, so scrolling up shows them at once.
    this.#stopFirstAhead = whenLinkQuiet(this.client, () => {
      void this.#catchUp().then(() => this.#readAhead());
    });
    this.#followContinue();
    this.#followUsagePause();
    this.#askFolder();
    this.#followServices();
    this.#followAgents(opened.threadId).catch(() => undefined);
    this.#readRequests(opened.threadId).catch(() => undefined);
  }

  /** The questions omp waits on now, in place of the ones shown. */
  async #readRequests(threadId: ThreadId): Promise<void> {
    const shown = this.store.getSnapshot().requests;
    const open = await this.#chat().openRequests({ threadId });
    if (this.#disposed) return;
    this.store.restoreRequests(open.map((item) => item.request).filter(isHostDialogRequest), shown);
  }

  /**
   * What only events told, and a time away may have lost: the questions omp waits on, plan mode and the goal. A question
   * asked meanwhile showed nowhere in the chat while omp waited for it, and one answered on another device stayed, over
   * the next one.
   */
  #readAsked(threadId: ThreadId): Promise<unknown> {
    return Promise.all([
      this.#readRequests(threadId),
      this.#readPlanMode().catch(() => undefined),
      this.#readGoal().catch(() => undefined),
    ]);
  }

  /**
   * Sends a message, as the web app does (`MessageSender`): it shows from the press on, in a chat still opening and on a
   * dead link too, and is kept on the phone until the server has it, also when iOS ends the app meanwhile. To an idle
   * chat it starts a reply; while the chat works it goes into the running reply (`steer`) or waits for its end
   * (`followUp`, the box's Queue). Pictures go to the model with it.
   */
  async send(
    text: string,
    mode: "steer" | "followUp" = "steer",
    images: readonly ChatHostImage[] = [],
  ): Promise<void> {
    this.#stopAsked = null;
    await this.#sender.send(text, mode === "followUp" ? "followUp" : "auto", images);
  }

  /**
   * Something was said: the chat is its own now, and the next new chat starts with an empty box, on the program of the
   * setting. Not before: a first message that comes back (omp refused it, or it was stopped) is in the box of a chat that
   * no list has, and for the program it was written for.
   */
  #hasBegun(): void {
    if (this.#isBegun || this.target.kind !== "new") return;
    this.#isBegun = true;
    this.#program.fix();
    this.draft.leaveNewChatKey(this.#isLeft);
    // (Left meanwhile, what is under the new chat's name is the next one's.)
    if (!this.#disposed && this.#threadId !== null) this.#keepBoxUnder(this.#threadId);
    if (!this.#disposed && !this.#isLeft) chooseProgram(this.#newBox, null);
    for (const listener of [...this.#begun]) listener();
  }

  #isBegun = false;

  /** Whether this new chat becomes a persistent agent with its first message (`NewChatKind`). */
  beginsPersistent: boolean;

  /** Once something is asked in it: one left with nothing said is no agent. */
  #becomesPersistent(): void {
    if (!this.beginsPersistent || this.#threadId === null) return;
    this.beginsPersistent = false;
    beginPersistent(this.client, this.#threadId, this.store);
  }

  #keepBoxUnder(threadId: ThreadId): void {
    // (One left while it opened has nothing in the new chat's box, which is the next one's.)
    if (this.#box === threadId || this.#isLeft) return;
    const before = this.#box;
    this.#box = threadId;
    boxAttachments.move(before, threadId);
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

  /** Where a new chat keeps what it has on its way until it has an id. */
  get #newHome(): UnsentHome {
    return newChatHome(this.#newBox);
  }

  /** Where what this chat has on its way is kept. */
  get #home(): UnsentHome {
    return this.#threadId === null ? this.#newHome : threadHome(this.#threadId);
  }

  #newSender(): MessageSender {
    const chat = this;
    return new MessageSender({
      client: this.client,
      store: this.store,
      get folder() {
        return chat.#folder;
      },
      get harness() {
        return chat.harness;
      },
      belongsOn: (harness = OMP_ID) => {
        if (harness !== OMP_ID && !this.client.harnesses.some(({ id }) => id === harness))
          return false;
        for (const listener of [...this.#elsewhere]) listener(harness);
        return true;
      },
      get home() {
        return chat.#home;
      },
      get disposed() {
        return chat.#disposed;
      },
      whenTaken: () => this.#whenTaken(),
      prompt: (message, sendId) => {
        this.#becomesPersistent();
        return this.#request("prompt", message, sendId);
      },
      bringBack: (failure) => this.#bringBack(failure),
      readState: () => this.#readState().catch(() => undefined),
      taken: () => this.keepAsLeft(true),
    });
  }

  /**
   * Waits until the server takes this chat's messages: a listed chat's from the first moment (they wait for its open
   * there), a new one's once it has its id. A link lost under the open only delays that: the screen opens it again.
   */
  #whenTaken(): Promise<void> {
    if (this.#threadId !== null) return Promise.resolve();
    return new Promise((resolve, reject) => this.#awaitingId.push({ resolve, reject }));
  }

  /** The chat has its id, or never will (`failure`). */
  #idKnown(failure?: unknown): void {
    for (const { resolve, reject } of this.#awaitingId.splice(0))
      if (failure === undefined) resolve();
      else reject(failure);
  }

  /** A new chat takes this lost one's place on the screen, with what this one had on its way. */
  #giveWay(): void {
    unsentMessages.move(this.#home, this.#newHome);
    for (const listener of [...this.#gone]) listener();
  }

  /** The chat's omp ended (idle, or the server restarted): opened again, the message goes to the new omp. */
  async #bringBack(failure: AppFailure): Promise<boolean> {
    // A new chat with nothing in it that the server lost: it restarted.
    if (this.#lostEmpty(failure)) {
      this.#giveWay();
      throw new OpensAgain();
    }
    const threadId = this.#threadId;
    if (threadId === null) return false;
    try {
      await this.#chat().open({ threadId });
    } catch {
      return false;
    }
    this.#viewHeld = true;
    // A new view holds no subagent subscription, and a new omp a new roster.
    this.#followAgents(threadId).catch(() => undefined);
    return true;
  }

  /** The chat's own folder on the server (omp's `local://`), where a message's files are uploaded. */
  async localFolder(): Promise<FolderPath> {
    await this.#whenOpen();
    const answer = await this.#request("local_folder", {});
    return answer.folder as FolderPath;
  }

  /**
   * Edit: rewinds the chat to just before one of your messages, as omp's tree does, and returns the message's text and
   * pictures for the box; the transcript shows the chat up to that point. Sending starts a new branch there; the old one
   * stays in the session. Null when omp cancelled it.
   */
  async rewind(
    entryId: string,
  ): Promise<{ readonly text: string; readonly images: readonly ChatHostImage[] } | null> {
    await this.#whenOpen();
    const { turn } = this.store.activityMark;
    const result = await this.#request("navigate_tree", { entryId });
    if (result.cancelled) return null;
    // A turn that began since goes on from there already.
    if (this.store.activityMark.turn !== turn) this.#refreshWindow("rewind");
    else if (this.#leaf !== result.leafId) {
      this.#leaf = result.leafId;
      this.store.leavesBranch();
      // The message is out of the chat already: its words come back whether or not this read gets through.
      await this.#readWindow().catch(() => void this.#refreshWindow("rewind-retry"));
    }
    // omp's `leaf_changed` came first and reads the window from there: until it has, the message stands in the chat.
    else await this.#leafRead?.catch(() => undefined);
    return { text: result.editorText ?? "", images: result.editorImages ?? [] };
  }

  /**
   * Stops the reply as omp's Escape does; the queued messages come back, in order, for the box, and one that has not left
   * the phone yet does not go (`MessageSender.stopped`).
   */
  async stop(): Promise<readonly QueuedMessage[]> {
    this.#sender.stopped();
    // Nothing of a chat without an id has gone to the server: a Stop that waited for one ended what was sent after it.
    if (this.#threadId === null) return [];
    const asked = stopReply(this.client, this.store, this.#threadId, (messages) => {
      const own = this.#sender.afterStop(messages);
      if (own.length === 0) return;
      void backToBox(this.client, this, own);
      this.store.toast(
        "The messages that Stop removed from the queue are in the message box again.",
        "info",
      );
    });
    const over = asked
      .catch(() => undefined)
      .then(() => {
        if (this.#stopAsked === over) this.#stopAsked = null;
      });
    this.#stopAsked = over;
    return this.#sender.afterStop(await asked);
  }
  /** The last Stop, until it is answered or something is sent after it. */
  #stopAsked: Promise<unknown> | null = null;
  /** Ends the wait for it, in a chat that was left. */
  #givesWay: (() => void) | null = null;
  /** Shown again meanwhile, the chat hears by itself what comes of its message: told here as well, it came back twice. */
  givesWay(): void {
    this.#givesWay?.();
  }

  /**
   * A Stop is on its way, and the message it takes back before its turn began: the server tells only who has the chat
   * open. Left at once on a slow line, the chat had those words nowhere.
   */
  async #whenStopped(): Promise<void> {
    await this.#stopAsked;
    if (!this.store.pendingDraw.sending) return;
    await new Promise<void>((over) => {
      const ends = (): void => {
        clearTimeout(timer);
        stop();
        over();
      };
      const timer = setTimeout(ends, TOLD_WITHIN_MS);
      const stop = this.store.subscribe(() => {
        if (!this.store.pendingDraw.sending) ends();
      });
    });
  }

  /**
   * Holds every agent of the chat (main, subagents, advisor) at its next step, as omp's `/pause` does: a reply or tool
   * already under way finishes, nothing new starts. Every viewer hears it (`pause_changed`).
   */
  async pause(): Promise<void> {
    await this.#whenOpen();
    if (this.#threadId === null) return;
    await this.#request("pause", {});
  }

  /** Releases the pause: held agents go on, and queued messages send. */
  async resume(): Promise<void> {
    if (this.#threadId === null) return;
    await this.#request("resume", {});
  }

  /** Takes a queued message back out of its queue, with its pictures; null when omp already delivered it. */
  async takeQueued(
    message: string,
    queue: "steering" | "followUp",
  ): Promise<{ readonly text: string; readonly images: readonly ChatHostImage[] } | null> {
    if (this.#threadId === null) throw new Error("The chat is not open yet.");
    const asked = { sendId: newSendId(), at: Date.now(), method: "remove_queued_message" } as const;
    const back = await takeOutOfQueue(this.client, this.#threadId, { ...asked, message, queue });
    if (back === null) return null;
    this.store.tookBack(message);
    return { text: back.text, images: back.images ?? [] };
  }

  /** The chat's background jobs, running and recent (the Jobs tab); null when omp keeps none for it. */
  async jobs(): Promise<JobList | null> {
    await this.#whenOpen();
    if (this.#threadId === null) return null;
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

  /** Pauses or resumes every chat the server runs (omp's `/pause` in each); says what came of it. */
  pauseEveryChat(paused: boolean): Promise<string> {
    return pauseAllChats(this.client, paused);
  }

  /**
   * Asks a side question about the chat (or a follow-up in topic `recordId`), as omp's `/btw` does: answered beside the
   * chat, also while omp works, and kept out of it. Resolves once omp saved it as running; its answer streams in.
   */
  async askBtw(question: string, recordId?: string): Promise<BtwRecord> {
    await this.#whenOpen();
    const { record } = await this.#request("btw", {
      question,
      ...(recordId === undefined ? {} : { recordId }),
    });
    this.btw.asked(record);
    return record;
  }

  /** Stops the side question of topic `recordId` while it answers; false when it was not answering. */
  async cancelBtw(recordId: string): Promise<boolean> {
    return (await this.#request("btw_cancel", { recordId })).cancelled;
  }

  /** Reads the chat's side questions, as omp keeps them (omp's terminal may have asked some). */
  async loadBtw(): Promise<void> {
    const last = this.#threadId === null ? undefined : keptBtw(this.#threadId).get();
    if (last !== undefined && this.btw.getSnapshot().records === null) this.btw.setRecords(last);
    await this.#whenOpen();
    if (this.#threadId === null) {
      this.btw.setRecords([]);
      return;
    }
    const { records } = await this.#request("get_btw_history", {});
    keptBtw(this.#threadId).set(records);
    if (!this.#disposed) this.btw.setRecords(records);
  }

  /** omp's hard kill of a running subagent; false when it was no longer running. */
  async cancelSubagent(subagentId: string): Promise<boolean> {
    return (await this.#request("cancel_subagent", { subagentId })).cancelled;
  }

  /** Sends a message to a running subagent; resolves once omp has taken it. */
  async steerSubagent(subagentId: string, message: string): Promise<void> {
    await this.#request("steer_subagent", { subagentId, message });
  }

  /** Whether a subagent that has finished takes a message, which wakes it. */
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

  /** omp's model hub for this chat: its roles with the model each resolves to, the models, the presets. */
  async modelHub(): Promise<ModelHub> {
    await this.#whenOpen();
    return await this.#request("get_model_hub", {});
  }

  /** Gives a role a model, as omp's hub does: `default` also switches this chat; the line omp shows for it. */
  async assignRole(
    params: AssignModelRoleParams,
  ): Promise<{ readonly applied: boolean; readonly status: string }> {
    return await this.#request("assign_model_role", params);
  }

  /** Clears a role's setting; the lines omp shows for it (a second when this chat switched). */
  async clearRole(params: ClearModelRoleParams): Promise<readonly string[]> {
    const { status, switchedTo } = await this.#request("clear_model_role", params);
    return switchedTo === null ? [status] : [status, `Default model: ${switchedTo}`];
  }

  /** Sets a role's fallback chain (an empty chain clears it); the line omp shows for it. */
  async setRoleFallbacks(role: string, chain: readonly string[]): Promise<string> {
    return (await this.#request("set_role_fallbacks", { role, chain: [...chain] })).status;
  }

  /**
   * Saves, switches to or deletes one of omp's model presets, or leaves the chat's preset (`clear`); omp's line, and
   * whether it went through whole.
   */
  async modelPreset(
    action: "save" | "apply" | "delete" | "clear",
    name: string,
  ): Promise<{ readonly status: string; readonly clean: boolean }> {
    if (action === "save") {
      const { status } = await this.#request("save_model_preset", { name });
      return { status, clean: true };
    }
    if (action === "apply") return await this.#request("apply_model_preset", { name });
    if (action === "clear") return await this.#request("apply_model_preset", { name: null });
    const { status, deleted } = await this.#request("delete_model_preset", { name });
    return { status, clean: deleted };
  }

  /** omp's search engines, where each one's key comes from, and the order a search tries them in. */
  async searchEngines(): Promise<SearchEngines> {
    await this.#whenOpen();
    return await this.#request("get_search_engines", {});
  }

  /** Saves a key for a search engine in omp's store (replacing the keys before it); the engine after. */
  async setSearchKey(engine: string, key: string): Promise<SearchEngine> {
    return (await this.#request("set_search_key", { engine, key })).engine;
  }

  /** Removes the keys stored for a search engine; the engine after and how many keys went. */
  async removeSearchKey(
    engine: string,
  ): Promise<{ readonly engine: SearchEngine; readonly removed: number }> {
    return await this.#request("remove_search_key", { engine });
  }

  /** One real search with the engine alone. */
  async testSearch(engine: string): Promise<SearchTest> {
    return await this.#request("test_search", { engine });
  }

  /** A `!` or `$` run: omp runs it and records it in the chat; its start and end, with omp's result, come as events. */
  async runShell(run: ShellRun): Promise<void> {
    await this.#whenOpen();
    this.store.expectShell(run.input, run.excludeFromContext);
    const excluded = run.excludeFromContext ? { excludeFromContext: true } : {};
    if (run.method === "bash") await this.#request("bash", { command: run.input, ...excluded });
    else await this.#request("python", { code: run.input, ...excluded });
  }

  /** Stops the running `!` command; omp records it as cancelled. */
  async stopShell(): Promise<void> {
    await this.#request("abort_bash", {});
  }

  /** omp's sign-in providers, and whether each has a sign-in stored. */
  async loginProviders(): Promise<readonly LoginProvider[]> {
    await this.#whenOpen();
    return (await this.#request("get_login_providers", {})).providers;
  }

  /**
   * Signs in to a provider through this chat's omp: omp sends the page to open (the store's `signIn`) and may ask for
   * a code as one of its questions; this ends when the sign-in does, and answers whether it was cancelled.
   */
  async login(providerId: string): Promise<LoginResult> {
    await this.#whenOpen();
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

  /** Stops the sign-in running in this chat, a provider's or an MCP server's; answers whether one ran. */
  async cancelSignIn(): Promise<boolean> {
    return (await this.#request("cancel_sign_in", {})).cancelled;
  }

  /** The accounts omp stores for a provider, and another source of its sign-in when there is one. */
  async providerAccounts(providerId: string): Promise<ProviderAccounts> {
    await this.#whenOpen();
    return await this.#request("get_provider_accounts", { providerId });
  }

  /** Signs one stored account out of omp; answers whether it was still stored, and the provider's accounts after. */
  async logoutAccount(
    providerId: string,
    credentialId: number,
  ): Promise<ProviderAccounts & { readonly removed: boolean }> {
    return await this.#request("logout_account", { providerId, credentialId });
  }

  /** omp's MCP servers as this chat's omp lists them (its `/mcp list`); none before the chat is open. */
  async mcpServers(): Promise<readonly McpCommandServerSummary[]> {
    const threadId = this.#threadId;
    if (threadId === null) return [];
    return (await this.client.port(McpCommandsPort).servers({ threadId })).servers;
  }

  /** Signs in to an MCP server again through this chat's omp: its page to open, then the address the browser ends on. */
  async mcpReauth(name: string): Promise<McpReauthResult> {
    try {
      return await this.#request("mcp_reauth", { name });
    } finally {
      this.store.clearSignIn();
    }
  }

  /** Tests an MCP server through this chat's omp (`/mcp test`): it connects and counts the server's tools. */
  async mcpTest(name: string, scope: McpCommandScope): Promise<McpCommandActionResult> {
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("Open a chat first: MCP servers run inside a chat.");
    return await this.client
      .port(McpCommandsPort)
      .action({ threadId, operationId: `mcp-${callId()}`, operation: "test", name, scope });
  }

  /** Has this chat's omp read its MCP servers again (`/mcp reload`); null before the chat is open. */
  async mcpReload(): Promise<McpCommandActionResult | null> {
    const threadId = this.#threadId;
    if (threadId === null) return null;
    return await this.client
      .port(McpCommandsPort)
      .action({ threadId, operationId: `mcp-${callId()}`, operation: "reload" });
  }

  /** Queue for later (#14): the message becomes a task for this chat, sent when `when` comes. */
  async queueTask(text: string, when: TaskWhen): Promise<void> {
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("Send a message before you queue more for later.");
    // The labels the box shows go as their links, as in a message sent now.
    const words = expandMentions(text, this.draft.links);
    await addTask(this.client, { text: words, target: { kind: "chat", threadId }, when });
  }

  /**
   * Answers a dialog omp waits on (a question, an approval); it leaves the chat's list of open ones at once. One that
   * waits no longer (answered on another device, or its chat started again) goes too, and the chat says so.
   */
  async answer(id: string, answer: HostDialogAnswer): Promise<void> {
    await this.#whenOpen();
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("The chat is not open yet.");
    try {
      await this.#chat().answer({ threadId, id, answer });
    } catch (failure) {
      if (!(failure instanceof AppFailure && failure.appError.code === "not_found")) throw failure;
      this.store.toast("This question no longer needs an answer.", "info");
    }
    this.store.removeRequest(id);
  }

  /** The window before the oldest entry shown, as the reader nears the top (`byteBudget`: a bigger one to fill it). */
  async loadOlder(byteBudget = linkSpeed.pick(WINDOW_BYTES, SLOW_WINDOW_BYTES)): Promise<void> {
    if (this.#showKeptOlder()) return;
    // While the chat opens, its own answers go first: the screen asks for older entries as soon as the first window
    // shows (256 KB to fill it), and that read beside the open held its answers up on a slow link (the web's, Dec 20).
    await this.#opening?.catch(() => undefined);
    if (this.#disposed || this.#showKeptOlder()) return;
    const snapshot = this.store.getSnapshot();
    const before = this.store.oldestId;
    if (
      this.#sessionFile === null ||
      before === null ||
      !snapshot.hasOlder ||
      snapshot.olderLoad === "loading"
    )
      return;
    this.store.setOlderLoad("loading");
    const asked = performance.now();
    try {
      const ahead = this.#ahead?.before === before ? this.#ahead.read : null;
      this.#ahead = null;
      const window = await (ahead ?? this.#readOlder(this.#sessionFile, before, byteBudget));
      if (this.#disposed) return;
      const read = performance.now();
      const bytes = JSON.stringify(window.entries).length;
      // A read ahead was asked before this wait began: its time says nothing of the link.
      if (ahead === null) linkSpeed.note(bytes, read - asked);
      // The one read ahead is kept by its reader.
      this.#showOlder(before, window, ahead === null);
      this.store.setOlderLoad("idle");
      // How long the spinner above showed, split into the read and the store taking the window in (an `older-load`
      // line in the server's log): a slow load on the phone said nothing of where its time went (2026-12-02).
      this.#traceOlder("older-load", read, {
        read_ms: Math.round(read - asked),
        stored_ms: Math.round(performance.now() - read),
        entries: window.entries.length,
        // How much came over the wire, to tell a slow network from a slow server: the server reads an older window
        // of a 1.15 GB chat in about 0.1 s, the phone took 5 s just after the app resumed (2026-12-02).
        kb: Math.round(bytes / 1024),
        budget_kb: Math.round(byteBudget / 1024),
        shown: this.store.getSnapshot().entries.length,
        link_kbps: Math.round(linkSpeed.kbPerSecond ?? -1),
      });
      void this.#readAhead();
    } catch {
      if (!this.#disposed) this.store.setOlderLoad("failed");
    }
  }

  /** The chat's older parts on the phone; none for a chat the phone keeps nothing of. */
  get #history(): ChatHistory | null {
    return this.#threadId === null ? null : (this.#windows?.history(this.#threadId) ?? null);
  }

  /** The part before the oldest entry shown, when it is on the phone: shown at once, without the server. */
  #showKeptOlder(): boolean {
    const before = this.store.oldestId;
    const { hasOlder, olderLoad } = this.store.getSnapshot();
    if (this.#disposed || before === null || !hasOlder || olderLoad === "loading") return false;
    const asked = performance.now();
    const kept = this.#history?.before(before) ?? null;
    if (kept === null) return false;
    this.#showOlder(before, kept, false);
    this.#traceOlder("older-kept", asked, {
      entries: kept.entries.length,
      shown: this.store.getSnapshot().entries.length,
      took_ms: Math.round(performance.now() - asked),
    });
    void this.#readAhead();
    return true;
  }

  /**
   * The line of a window of older messages in the server's log, once the list has drawn what landed at `landed`: with how
   * many rows that were, and how long they held the app while one scrolls. The rows there before are not to be among them.
   */
  #traceOlder(what: "older-load" | "older-kept", landed: number, marks: Record<string, number>) {
    setTimeout(() => {
      const drawn = stepsAround(landed, landed + OLDER_DRAWN_MS).filter(
        (step) => step.what === "drew rows" && step.at >= 0,
      );
      this.#trace([what], {
        ...marks,
        drew_rows: Math.max(0, ...drawn.map(({ n }) => n ?? 0)),
        drew_ms: drawn.reduce((sum, { ms }) => sum + (ms ?? 0), 0),
      });
    }, OLDER_DRAWN_MS);
  }

  /** Shows the entries before entry `before` above it; with `keep`, those read from the server stay on the phone. */
  #showOlder(before: string, window: KeptEntries, keep: boolean): void {
    if (keep) this.#history?.keep(before, window);
    // The list hears the count with the entries.
    const count = this.olderCount;
    if (window.olderEntries !== undefined && window.oldestId !== null)
      this.olderCount = { above: window.oldestId, entries: window.olderEntries };
    if (
      !this.store.prependWindow(
        before,
        window.entries as unknown as SessionEntry[],
        window.hasOlder,
      )
    )
      this.olderCount = count;
  }

  #readOlder(
    sessionFile: string,
    before: string,
    byteBudget = linkSpeed.pick(WINDOW_BYTES, SLOW_WINDOW_BYTES),
  ): Promise<SessionEntryWindow> {
    return this.client.port(SessionFileStore).readEntryWindow({
      sessionFile: sessionFile as SessionFilePath,
      before: before as EntryId,
      byteBudget,
      ...windowCuts(this.client),
      countOlder: true,
    });
  }

  /** A step's call and result as the file holds them, for an opened step the window brought cut. */
  readonly wholeStep = readStep(
    () => this.store.fileEntries,
    (entryId) => this.wholeEntry(entryId),
    (toolCallId) => this.#wholeResult(toolCallId),
  );

  /** A saved entry as the file holds it, once per entry, for an opened part the window brought cut. */
  wholeEntry(entryId: string): Promise<Record<string, unknown> | undefined> {
    const known = this.#wholeEntries.get(entryId);
    if (known !== undefined) return known;
    const sessionFile = this.#sessionFile;
    if (sessionFile === null) return Promise.resolve(undefined);
    return this.#readWhole(entryId, {
      sessionFile: sessionFile as SessionFilePath,
      entryId: entryId as EntryId,
    });
  }

  /** The result of the call `toolCallId`, once per call: of a turn still running, whose results came light. */
  #wholeResult(toolCallId: string): Promise<Record<string, unknown> | undefined> {
    const known = this.#wholeEntries.get(toolCallId);
    if (known !== undefined) return known;
    const sessionFile = this.#sessionFile;
    if (sessionFile === null || !this.store.hasResult(toolCallId))
      return Promise.resolve(undefined);
    return this.#readWhole(toolCallId, {
      sessionFile: sessionFile as SessionFilePath,
      toolCallId,
    });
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

  /**
   * Reads the chat's older parts onto the phone ahead of the reader, until `AHEAD_BYTES` above the oldest entry shown are
   * there. One window at a time, each once the link is quiet: what the reader waits for goes first. A read that fails
   * ends it; the reader's scroll, or the next older part shown, starts it again.
   */
  async #readAhead(): Promise<void> {
    const history = this.#history;
    if (history === null || this.#readingAhead) return;
    this.#readingAhead = true;
    try {
      for (;;) {
        await new Promise<void>((quiet) => {
          this.#stopAheadWait = whenLinkQuiet(this.client, quiet);
        });
        const shown = this.store.oldestId;
        const sessionFile = this.#sessionFile;
        const { hasOlder, olderLoad } = this.store.getSnapshot();
        if (this.#disposed || shown === null || sessionFile === null || !hasOlder) return;
        if (olderLoad !== "idle") return;
        const { bytes, missing } = history.reach(shown);
        if (missing === null || bytes >= linkSpeed.pick(AHEAD_BYTES, SLOW_AHEAD_BYTES)) return;
        const read = this.#readOlder(sessionFile, missing);
        this.#ahead = { before: missing, read };
        const asked = performance.now();
        const window = await read;
        linkSpeed.note(JSON.stringify(window.entries).length, performance.now() - asked);
        history.keep(missing, window);
      }
    } catch {
      // Read again when the reader gets there.
    } finally {
      this.#ahead = null;
      this.#readingAhead = false;
    }
  }

  /**
   * What the model menu lists, as the web app's: omp's models, each provider's newest first, and the ones omp used most
   * recently (`provider/id`, newest first).
   */
  async modelMenu(): Promise<{
    readonly models: readonly ChatModel[];
    readonly recent: readonly string[];
  }> {
    await this.#whenOpen();
    const menu = await this.#request("get_model_menu", {});
    return {
      models: menu.models.map((model) => ({
        provider: model.provider,
        id: model.modelId,
        name: model.name,
      })),
      recent: menu.recent,
    };
  }

  async setModel(model: ChatModel): Promise<void> {
    await this.store.choose({ model }, async () => {
      await this.#whenOpen();
      const chosen = await this.#request("set_model", {
        provider: model.provider,
        modelId: model.id,
      });
      this.store.setModel(toChatModel(chosen));
    });
  }

  /**
   * omp's roles Ctrl+P switches between, each with its model, and the live model's role, into the store: the model
   * menu's Roles and its rows' role tags (as the web app's `refreshRoles`).
   */
  async refreshRoles(): Promise<void> {
    if (this.#noRoles || !this.can("roles")) return;
    await this.#whenOpen();
    try {
      const roles = await this.#request("get_role_models", {});
      if (!this.#disposed) this.store.setRole(roles.current, roles.roles);
    } catch (failure) {
      if (!(failure instanceof AppFailure && failure.appError.code === "invalid_args"))
        throw failure;
      this.#noRoles = true;
    }
  }

  /** Switches the chat to a role's model and level, as omp's Ctrl+P does (the web app's `applyRole`). */
  async applyRole(role: RoleModel): Promise<void> {
    await this.store.choose(roleChoice(role), () => this.#useRole(role));
  }

  async #useRole(role: RoleModel): Promise<void> {
    await this.#whenOpen();
    try {
      const used = await this.#request("use_role_model", { role: role.role });
      if (used !== null)
        this.store.switchRole(
          [],
          used.role,
          { provider: used.provider, id: used.modelId, name: used.name },
          used.thinkingLevel,
        );
      await this.refreshRoles();
      return;
    } catch (failure) {
      if (!(failure instanceof AppFailure && failure.appError.code === "invalid_args"))
        throw failure;
    }
    await this.setModel({ provider: role.provider, id: role.modelId, name: role.name });
    const level = ThinkingLevelParams.safeParse({ level: role.thinkingLevel });
    if (level.success && level.data.level !== "inherit") await this.setThinking(level.data.level);
    await this.refreshRoles();
  }

  /** The thinking levels omp offers for the chat's model: `off`, then the model's own, in their order. */
  async thinkingLevels(): Promise<readonly ThinkingLevelName[]> {
    await this.#whenOpen();
    // omp answers for the model it has, which a pick on its way is not yet.
    await this.store.chosen();
    const { levels } = await this.#request("get_available_thinking_levels", {});
    return levels.map((level): ThinkingLevelName => `${level}`);
  }

  async setThinking(level: ThinkingLevelName): Promise<void> {
    await this.store.choose({ thinkingLevel: level }, async () => {
      await this.#whenOpen();
      await this.#request("set_thinking_level", { level });
      this.store.setThinkingLevel(level);
    });
  }

  /**
   * Turns omp's plan mode on or off, shown at once, also before the server said which it is; omp's answer decides (it
   * refuses while work runs or a goal is active, and the state shown goes back to omp's).
   */
  async setPlanMode(enabled: boolean): Promise<void> {
    await this.store.choose({ plans: enabled }, async () => {
      await this.#whenOpen();
      this.store.setPlanMode(await this.#request("set_plan_mode", { enabled }));
    });
  }

  /** A plan file's text, for the review. */
  async readPlan(planFilePath: string): Promise<PlanFile> {
    await this.#whenOpen();
    return this.#request("get_plan", { planFilePath });
  }

  /** omp's "Approve and keep context": plan mode ends, and the run on the plan starts in this chat. */
  async approvePlan(proposal: PlanProposal): Promise<void> {
    await this.#whenOpen();
    await this.#request("approve_plan", {
      planFilePath: proposal.planFilePath,
      title: proposal.title,
    });
    this.store.clearProposal();
    await this.#readPlanMode();
  }

  async #readPlanMode(): Promise<void> {
    if (!this.can("plan")) return;
    const status = await this.#request("get_plan_mode", {});
    if (!this.#disposed) this.store.setPlanMode(status);
  }

  async #readGoal(): Promise<void> {
    if (!this.can("goal")) return;
    const answer = await this.#request("goal", { op: "get" });
    if (!this.#disposed) this.store.setGoal(answer.goal);
  }

  /** omp's goal mode: create (with its objective, and a token budget if given), pause, resume or drop the chat's goal. */
  async goal(
    op: "create" | "pause" | "resume" | "drop",
    objective?: string,
    tokenBudget?: number,
  ): Promise<void> {
    await this.#whenOpen();
    const answer = await this.#request("goal", {
      op,
      ...(objective === undefined ? {} : { objective }),
      ...(tokenBudget === undefined ? {} : { token_budget: tokenBudget }),
    });
    this.store.setGoal(answer.goal);
  }

  /** omp's `/` commands for this chat, read once and then kept current by omp's `available_commands`. */
  commands(): Promise<readonly ChatHostCommand[]> {
    if (!this.can("commands")) return Promise.resolve([]);
    if (this.#commands === null) {
      const read = this.#whenOpen()
        .then(() => this.#request("get_available_commands", {}))
        // `/btw` too, after omp's own commands: omp lists it for its terminal only, and the app runs it.
        .then(({ commands }) => (this.can("asides") ? withBtwCommand(commands) : commands));
      // A failed read is tried again next time.
      read.catch(() => {
        if (this.#commands === read) this.#commands = null;
      });
      this.#commands = read;
    }
    return this.#commands;
  }

  /** Files and folders of the chat's folder that match an `@` mention (none when its folder is not known). */
  async searchFiles(query: string): Promise<readonly FileSearchCandidate[]> {
    const folder = this.#folder;
    if (folder === null) return [];
    const found = await this.client.port(FileSearchPort).search({ folder, query, limit: 30 });
    return found.results;
  }

  /**
   * omp's extensions' rows for an `@` mention at the caret (a note app's pages, say), as the web app asks them; none
   * before the chat exists or when omp cannot answer.
   */
  async extensionCompletions(text: string, caret: number): Promise<readonly ExtensionCompletion[]> {
    if (this.#threadId === null || !this.can("mentions")) return [];
    try {
      return (await this.#request("extension_completions", { text, caret })).items;
    } catch {
      return [];
    }
  }

  /** Retry on a failed request: omp's own `/retry`, the last failed turn again (as the web app's). */
  retry(): Promise<void> {
    return this.send("/retry");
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
   * When the app continues this chat by itself after a usage limit (#2781): read, then followed, and read again after an
   * outage, as a limit reached meanwhile stood without its time. A change heard while it is read is newer than the
   * answer. A chat whose folder is not known has no such line.
   */
  #followContinue(): void {
    const folder = this.#folder;
    this.#stopContinue();
    if (folder === null) return;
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
        .listContinuing({ folder })
        .then((listed) => {
          if (this.#disposed || changes !== before) return;
          const mine = listed.chats.find((chat) => chat.id === this.#threadId);
          this.store.setContinuesAt(mine?.continuesAt ?? null);
        })
        .catch(() => undefined);
    };
    const stopOutages = afterOutage(this.client, read);
    this.#stopContinue = () => {
      stopChanges();
      stopOutages();
    };
    read();
  }

  /** The services this chat starts that are shared by themselves (#2788): the chat's one row of them, as the web's. */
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

  /**
   * This chat's usage pause (#2781): read, then followed, and read again after an outage, as the continue above. A chat a
   * usage rule or its own budget holds has no mark, so its hold is read from the held chats' queue. A chat whose folder
   * is not known has none.
   */
  #followUsagePause(): void {
    const folder = this.#folder;
    this.#stopUsagePause();
    if (folder === null || !this.can("limits")) return;
    let changes = 0;
    const stopChanges = follow(
      this.client.subscribe(SessionFileStore, "usagePauseChanged"),
      (change) => {
        if (change.id !== this.#threadId) return;
        changes += 1;
        this.store.setUsagePause(
          change.percent === null && change.hold === null
            ? null
            : { percent: change.percent, hold: change.hold },
        );
      },
    );
    const read = (): void => {
      const before = changes;
      this.client
        .port(SessionFileStore)
        .listUsagePauses({ folder })
        .then(async (listed) => {
          if (this.#disposed || changes !== before) return;
          const mine = listed.chats.find((chat) => chat.id === this.#threadId);
          if (mine !== undefined) {
            this.store.setUsagePause({ percent: mine.percent, hold: mine.hold });
            return;
          }
          const queued = await this.client
            .port(ChatSessionPort)
            .usageQueue({})
            .catch(() => null);
          if (this.#disposed || changes !== before) return;
          const held = queued?.chats.find((chat) => chat.id === this.#threadId);
          this.store.setUsagePause(held === undefined ? null : { percent: null, hold: held.hold });
        })
        .catch(() => undefined);
    };
    const stopOutages = afterOutage(this.client, read);
    this.#stopUsagePause = () => {
      stopChanges();
      stopOutages();
    };
    read();
  }

  /** The chat's numbers as omp's `/session` counts them, and the last reply's speed. */
  async usage(): Promise<{
    readonly stats: ChatHostMethodMap["get_session_stats"]["result"];
    readonly tokensPerSecond: number | null;
  }> {
    const [stats, state] = await Promise.all([
      this.#request("get_session_stats", {}),
      this.#request("get_state", {}),
    ]);
    return { stats, tokensPerSecond: state.tokensPerSecond };
  }

  /** The chat's whole history in omp's statistics (its subagents' included); null while they hold nothing of it. */
  async wholeChat(file: string): Promise<StatsChat | null> {
    return (await this.client.port(StatsPort).chat({ file })).chat;
  }

  /** Marks this chat to pause when its provider's 5-hour usage reaches `percent`, or unmarks it (`null`). */
  async setUsagePause(percent: number | null): Promise<void> {
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("Send a message before you set the chat's usage pause.");
    await this.client.port(ChatSessionPort).setUsagePause({ threadId, percent });
  }

  /** Each 5-hour window of the accounts it spends, split among the chats that used it, an estimate. */
  usageShares(): Promise<UsageSharesResult> {
    const { harness } = this;
    return this.client.port(ChatSessionPort).usageShares(harness === undefined ? {} : { harness });
  }

  /** The chats' own budgets, as the server keeps them. */
  usageBudgets(): Promise<UsageBudgetsResult> {
    return this.client.port(ChatSessionPort).usageBudgets({});
  }

  /** Gives this chat its own budget: it pauses once its part of its provider's 5-hour window reaches `percent`. */
  async setUsageBudget(percent: number | null): Promise<void> {
    const threadId = this.#threadId;
    if (threadId === null) throw new Error("Send a message before you set a budget for the chat.");
    await this.client.port(ChatSessionPort).setUsageBudget({ threadId, percent });
  }

  /**
   * Keeps what the chat shows beyond its file (`asLeft.ts`): as the app leaves the front, where iOS may end it, as the
   * chat is left, and as the server has a message or that one got no turn (`sent`). After an Edit the chat goes on from
   * there with that one, so the copy is of that branch from now on; until then the file's end is what opens.
   */
  keepAsLeft(sent = false): void {
    const threadId = this.#threadId;
    const copies = this.#windows;
    if (threadId === null || copies === null || (!sent && this.#leaf !== undefined)) return;
    const { left } = this.store;
    if (left !== null && left.after !== null && copies.newest(threadId) !== left.after)
      this.#keepCopy(threadId);
    copies.keepLeft(threadId, left);
  }

  /**
   * The screen goes on to something else. A new chat whose first message waits for it to open goes on until the server has
   * that: closed at once, the message went a minute later, and a new chat begun meanwhile took it for its own. One that
   * has its id is a chat of its own from there on, with the words in its box: they stood in the next new chat's as well.
   */
  async leaves(): Promise<void> {
    if (this.#threadId === null) {
      this.#isLeft = true;
      this.draft.dispose();
      const waitedIn = this.#home;
      this.#newBox = leftChat(this.#newBox);
      unsentMessages.move(waitedIn, this.#home);
      if (this.#sender.isSending)
        await this.#opening?.then(
          () => this.whenSent(),
          () => undefined,
        );
    } else {
      if (this.#stopAsked !== null) {
        // The next new chat has New chat's box meanwhile.
        this.#isLeft = true;
        this.draft.dispose();
        await Promise.race([
          this.#whenStopped(),
          new Promise<void>((over) => {
            this.#givesWay = over;
          }),
        ]);
      }
      if (this.store.showsMessage) this.#hasBegun();
    }
    await this.dispose();
  }

  async dispose(): Promise<void> {
    this.keepAsLeft();
    this.#disposed = true;
    this.#sender.dispose();
    this.#idKnown(new OpensAgain());
    openChats(this.client).delete(this);
    this.#stopFirstAhead?.();
    this.#stopAheadWait?.();
    this.#stopRetakeRetry?.();
    this.#openWatch?.stop();
    if (this.#timesHeld !== null) clearTimeout(this.#timesHeld);
    this.#dropEarly();
    this.draft.dispose();
    this.#stopLinkWatch();
    this.#stopResync();
    this.#stopContinue();
    this.#stopUsagePause();
    this.#services?.stop();
    const subscription = this.#subscription;
    this.#subscription = null;
    await subscription?.unsubscribe().catch(() => undefined);
    await this.#release();
    this.store.dispose();
  }

  #mark(step: string): void {
    this.#marks[step] = Math.round(performance.now() - this.#openedAt);
  }

  /**
   * The chat's subscription and setup, sent together for `threadId` (the web app's `#goLive`). Events wait in `held`
   * while it is a list (sent beside the open, before the window is in the store); a subscription let go hears nothing.
   */
  #goLive(threadId: ThreadId, hold: boolean): OpenLive {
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
    const setup = Promise.all([
      this.#chat().setEventOptions({ threadId, messageUpdates: "delta" }),
      this.#askInCards(),
      this.#readState(),
      this.#readPlanMode().catch(() => undefined),
      // omp follows it with `goal_updated` from here on.
      this.#readGoal().catch(() => undefined),
    ]);
    subscribing.catch(() => undefined);
    setup.catch(() => undefined);
    return Object.assign(heard, { threadId, subscribing, setup });
  }

  /** omp's questions come as one card each, not field by field, from now on (the web app's `#askInCards`). */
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

  /**
   * The screen laid out `rows` rows of this chat (FlashList's first layout with rows): the open's `drawn_ms`, when the
   * reader first saw the chat, from the copy kept on the phone or from the server's window.
   */
  noteDrawn(rows: number): void {
    if (rows === 0 || this.#marks.drawn_ms !== undefined) return;
    this.#mark("drawn_ms");
    if (this.#timesHeld === null) return;
    clearTimeout(this.#timesHeld);
    this.#timesHeld = null;
    this.#sendTimes();
  }

  /**
   * The open's steps into the server's log, once live. A chat with rows not yet on screen waits for them a while
   * (`DRAWN_WAIT_MS`), so the line says when the reader saw the chat; an empty one goes at once.
   */
  #reportTimes(): void {
    if (this.#marks.drawn_ms !== undefined || this.store.getSnapshot().entries.length === 0) {
      this.#sendTimes();
      return;
    }
    this.#timesHeld = setTimeout(() => {
      this.#timesHeld = null;
      this.#sendTimes();
    }, DRAWN_WAIT_MS);
  }

  /**
   * The open's steps as a `trace` line, tagged as the web app's (`chat-open`) and `native`, so the two apps' opens
   * compare from the same log.
   */
  #sendTimes(): void {
    this.client.noteTrace({
      marks: {
        ...this.#marks,
        new_chat: this.target.kind === "new" ? 1 : 0,
        entries: this.store.getSnapshot().entries.length,
        offline_ms: Math.round(this.#openWatch?.offlineMs() ?? 0),
      },
      gaps: [],
      supported: ["chat-open", "native", "react-native"],
    });
  }

  #chat(): ChatSessionClient {
    // The port's generic client types `request` as unknown; `ChatSessionClient` types it by method.
    return this.client.port(ChatSessionPort) as ChatSessionClient;
  }

  /**
   * omp's roster of this chat's subagents (the web app's `#followAgents`), kept current by its lifecycle and progress
   * events, with the ones that ended before: omp's roster forgets them when the chat's omp starts again, but their
   * transcripts stay beside its file. Asked again whenever the view is taken again, as that drops the subscription.
   */
  async #followAgents(threadId: ThreadId): Promise<void> {
    if (!this.can("subagents")) return;
    await this.#chat().setSubagentSubscription({ threadId, level: "progress" });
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

  /** The newest ones that ended and how many more there are, until all are wanted (`readAllAgents`). */
  #endedAgents() {
    const file = this.#sessionFile;
    return readEnded(
      this.client,
      file === null ? null : SessionFilePath.parse(file),
      this.#allAgents,
    );
  }

  /** Every ended agent is wanted: the list of them was opened, or an old one was. */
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

  #request<M extends ChatHostMethod>(
    method: M,
    params: ChatHostMethodMap[M]["params"],
    sendId?: string,
  ): Promise<ChatHostMethodMap[M]["result"]> {
    const threadId = this.#threadId;
    if (threadId === null) return Promise.reject(new Error("The chat is not open yet."));
    return askOnce(
      this.client,
      method,
      (once) => this.#chat().request({ threadId, method, params, ...once }),
      sendId,
    );
  }

  async #readState(): Promise<void> {
    const asked = this.store.activityMark;
    const shown = this.store.getSnapshot().entries;
    const state = await this.#request("get_state", {});
    if (this.#disposed) return;
    this.store.setState(state, asked);
    // An Edit made before this chat opened (or in another window) still decides where the chat continues.
    // (Not once a turn began since it was asked, which goes on from the branch's end.)
    const isNow = this.store.activityMark.turn === asked.turn;
    if (state.leafId !== undefined && state.leafAtEnd !== undefined) {
      if (isNow) this.#followLeaf(state.leafId, state.leafAtEnd);
      // A message sent as the chat opened began a turn from there, not from the file's end, whose rows are shown.
      else if (!state.leafAtEnd && this.store.showsPast(state.leafId, shown)) {
        this.store.leavesBranch(shown);
        this.#readWindow("left-branch", state.leafId).catch(() => undefined);
      }
    }
    if (this.store.restsUnanswered) this.#refreshWindow("unanswered");
  }

  /**
   * What omp has of a reply so far, when the server's replay no longer held its start (a long reply; the app opened, or
   * its link came back, during it): its next updates add to it. Without it the reply showed nothing until it ended. A
   * host from before it has nothing to give.
   */
  async #catchUpLive(): Promise<void> {
    const answer = await this.#request("live_events", {}).catch(() => undefined);
    if (this.#disposed) return;
    if (answer?.events !== undefined) this.store.worksOn(answer.events);
  }

  /** Shows the chat from where omp continues: the file's last entry, or the entry an Edit moved back to. */
  #followLeaf(leafId: string | null, atEnd: boolean): void {
    const next = atEnd ? undefined : leafId;
    if (next === this.#leaf) return;
    this.#leaf = next;
    if (next !== undefined) this.store.leavesBranch();
    this.#leafRead = this.#refreshWindow("leaf");
  }

  /** The read of the chat from where an Edit moved it to, once omp told of the move (`#followLeaf`). */
  #leafRead: Promise<void> | null = null;

  /** Keeps what is shown of the file, up to its end, for the chat's next open. */
  #keepShown(): void {
    if (this.#threadId === null || this.#leaf !== undefined) return;
    this.#keepCopy(this.#threadId);
    this.keepAsLeft();
  }

  #keepCopy(threadId: ThreadId): void {
    const entries = this.store.fileEntries;
    const oldestId = (entries[0]?.id ?? null) as EntryId | null;
    const above = this.olderCount;
    this.#windows?.keepShown(threadId, {
      entries: entries as unknown as KeptEntries["entries"],
      hasOlder: this.store.getSnapshot().hasOlder,
      oldestId,
      ...(above === null || above.above !== oldestId ? {} : { olderEntries: above.entries }),
    });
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
      await this.#readWindow("catch-up");
    } catch {
      return;
    }
    const added = this.store.getSnapshot().entries.length - before;
    if (added <= 0 || this.#disposed) return;
    this.client.noteTrace({
      marks: { added, since_open_ms: Math.round(performance.now() - this.#openedAt) },
      gaps: [],
      supported: ["open-catchup", "native", "react-native"],
    });
  }

  /** `from`: the entry to read up to this once, though the chat goes on by now. */
  async #readWindow(cause = "open", from?: string | null): Promise<void> {
    const sessionFile = this.#sessionFile;
    if (sessionFile === null) return;
    const leaf = from === undefined ? this.#leaf : from;
    // Moved back to before the first entry: nothing to show from there.
    if (leaf === null) {
      this.#windowCause = cause;
      // An answer asked for before is of before.
      if (!this.#disposed && this.store.windowAsked()()) this.store.setWindow([], false);
      return;
    }
    // The file's newest entry shown already (the kept copy, or the window before a turn ended): from the file's end
    // only what is after it comes, not the whole 128 KB again (5-20 s over a phone's cross-border link, Dec 20).
    const since =
      leaf === undefined && this.client.hasCapability("host.window-since")
        ? this.store.newestFileId
        : null;
    const isNewest = this.store.windowAsked();
    const asked = performance.now();
    try {
      const window = await this.client.port(SessionFileStore).readEntryWindow({
        sessionFile,
        ...(leaf === undefined ? {} : { leafId: leaf as EntryId }),
        byteBudget: linkSpeed.pick(WINDOW_BYTES, SLOW_WINDOW_BYTES),
        ...windowCuts(this.client),
        prepareOlder: true,
        countOlder: true,
        ...(since === null ? {} : { since: since as EntryId }),
      });
      if (this.#disposed) return;
      linkSpeed.note(JSON.stringify(window.entries).length, performance.now() - asked);
      if (!isNewest()) return;
      // The chat went on from where an Edit had moved to: what was said since is not in this read.
      if (from === undefined && leaf !== this.#leaf) return this.#readWindow(cause);
      this.#windowCause = cause;
      if (
        since !== null &&
        window.since === "found" &&
        this.store.extendWindow(since, window.entries as unknown as SessionEntry[])
      ) {
        this.#keepShown();
        return;
      }
      // The file's end: what came by events after it stays until the file holds it too. A window read again keeps the
      // older entries shown in front of it, and the count they came with.
      const fresh = this.store.oldestId === null || this.store.oldestId === window.oldestId;
      this.store.setWindow(
        window.entries as unknown as SessionEntry[],
        window.hasOlder,
        (leaf ?? this.#leaf) === undefined,
      );
      if (fresh && window.oldestId !== null) {
        if (window.olderEntries !== undefined)
          this.olderCount = { above: window.oldestId, entries: window.olderEntries };
        else if (window.hasOlder)
          this.#countAbove(sessionFile, window.oldestId).catch(() => undefined);
        else this.olderCount = { above: window.oldestId, entries: 0 };
      }
      this.#keepShown();
    } catch (failure) {
      // omp writes a new chat's file once its first reply is done: until then what is live comes with its events.
      if (!(failure instanceof AppFailure && failure.appError.code === "not_found")) throw failure;
      if (this.#disposed || !isNewest()) return;
      this.#windowCause = `${cause}-not-found`;
      this.store.setWindow([], false, true);
    }
  }

  /**
   * The entries above the first window, for the scroll thumb: read from the file's end, that window comes without the
   * count, which needs the file's index (built meanwhile, `prepareOlder`). One entry read before it brings the count.
   */
  async #countAbove(sessionFile: string, oldestId: EntryId): Promise<void> {
    const probe = await this.client.port(SessionFileStore).readEntryWindow({
      sessionFile,
      before: oldestId,
      byteBudget: 1024,
      outputBytes: 1024,
      countOlder: true,
    });
    // An older window read in meanwhile brought its own count.
    if (this.#disposed || this.store.oldestId !== oldestId) return;
    this.olderCount = {
      above: oldestId,
      entries: (probe.olderEntries ?? 0) + probe.entries.length,
    };
  }

  /**
   * Shows the line that says which model or thinking level the chat goes on with where it stands from now on, as the web
   * app does (`ChatController.#showChoice`).
   */
  #showChoice(isWritten: boolean): void {
    if (!this.store.hasMessages) return;
    if (isWritten) this.#leaf = undefined;
    this.#refreshWindow("chosen");
  }

  #refreshWindow(cause: string): Promise<void> {
    const read = this.#readWindow(cause);
    read.catch(() => undefined);
    return read;
  }

  /** One trace line in the server's log (`supported` names it, `marks` its numbers). */
  #trace(supported: readonly string[], marks: Record<string, number>): void {
    this.client.noteTrace({ marks, gaps: [], supported: [...supported, "native", "react-native"] });
  }

  #onEvent(payload: ChatSessionEvent, seq: number): void {
    if (payload.kind === "moved") {
      if (this.#threadId !== null)
        for (const kept of [unsentMessages, askedBack])
          kept.move(threadHome(this.#threadId), threadHome(payload.threadId));
      this.#threadId = payload.threadId;
      this.draft.keepFor(payload.threadId);
      if (this.#box !== this.#newBox) this.#keepBoxUnder(payload.threadId);
      this.#sessionFile = payload.sessionFile;
      this.btw.reset();
      for (const listener of [...this.#moved]) listener(payload.threadId);
    }
    // A side question's answer redraws its tab only, not the chat.
    if (payload.kind === "event" && this.btw.apply(payload.event)) return;
    this.store.apply(payload, !this.#live, seq);
    if (payload.kind === "host_request") {
      if (this.#live && isHostDialogRequest(payload.request))
        this.store.addRequest(payload.request);
      return;
    }
    if (payload.kind !== "event") return;
    // A new turn is written on from the branch's end, which makes it the file's last entry again. A replayed one is
    // history: where omp continues is what its state says at the open (a replayed turn's start undid an Edit's view).
    if (this.#live && payload.event.type === "agent_start") {
      this.#leaf = undefined;
      this.#sender.replyBegan();
    }
    if (payload.event.type === "available_commands")
      this.#commands = Promise.resolve(withBtwCommand(payload.event.commands));
    if (!this.#live) {
      if (payload.event.type === "agent_end") this.#replayEndedTurn = true;
      return;
    }
    if (payload.event.type === "agent_end") this.#refreshWindow("turn-end");
    // No event brings a summary's line. Read at the end of a long turn only, one made within it came in above all that was
    // said since, and pushed it down.
    if (payload.event.type === "auto_compaction_end") {
      // Made after an Edit, it is the branch's end now.
      if (payload.event.result !== undefined) this.#leaf = undefined;
      this.#refreshWindow("compacted");
    }
    if (payload.event.type === "model_changed") {
      // (Not once the state is read: an Edit may have moved the chat by then.)
      if (this.store.hasMessages) this.#leaf = undefined;
      this.#readState()
        .then(() => this.#showChoice(false))
        .catch(() => undefined);
    }
    if (payload.event.type === "thinking_level_changed")
      this.#showChoice(payload.event.configured !== "auto");
    if (payload.event.type === "config_update") this.#showChoice(false);
    // An Edit in any window moved where omp continues.
    if (payload.event.type === "leaf_changed")
      this.#followLeaf(payload.event.leafId, payload.event.atEnd);
    if (payload.event.type === "session_settled") this.#readPlanMode().catch(() => undefined);
  }

  /**
   * A link that drops loses the view it held (the server's `releaseConnection`); the client resumes the subscription on
   * the new link by itself. Once open again, the chat takes its view back and reads its file and state again, for what
   * happened while the link was down. A `chat-retake` trace says how that went; a read that failed (a link that drops
   * again at once, as the owner's does) is tried again once the link is quiet, not left showing the chat as it was
   * (2026-12-22: his message and the reply after it were gone, and the box showed Send while the agent worked). A spare
   * that takes a silent link's place at once shows no drop, so each new link is heard, not the state alone.
   */
  #holdAcrossLinks(): () => void {
    const stopState = this.client.onConnectionState(({ state }) => {
      if (state === "open") return;
      if (this.#live) this.store.setPhase("reconnecting");
      this.#viewHeld = false;
    });
    const stopLinks = this.client.onNewLink(() => {
      this.#viewHeld = false;
      // A spare that takes a silent link's place shows no drop, and brings what that one held back all the same.
      this.store.setLine(false);
      const threadId = this.#threadId;
      if (this.#disposed || !this.#live || threadId === null) return;
      const started = performance.now();
      const retaking = Symbol("retaking");
      this.#retaking = retaking;
      void this.#chat()
        .open({ threadId })
        .then(() => {
          this.#viewHeld = true;
          if (this.#disposed) return this.#release();
          this.store.setPhase("live");
          this.#followAgents(threadId).catch(() => undefined);
          return this.#retake(threadId, Math.round(performance.now() - started));
        })
        .catch(async (failure: unknown) => {
          if (this.#lostEmpty(failure)) return this.#giveWay();
          this.#trace(["chat-retake", "open-failed"], {
            open_ms: Math.round(performance.now() - started),
          });
          // Lost with this link too, the next one asks again; refused, it stood there as if it were still on its way back.
          if (lostWithTheLink(failure) || this.#retaking !== retaking) return;
          await this.#letGo();
          for (const listener of [...this.#refused]) listener(failure);
        })
        .finally(() => {
          // Not a later return's: the link may have dropped and come back meanwhile.
          if (this.#retaking === retaking) this.#retaking = null;
        });
    });
    return () => {
      stopState();
      stopLinks();
    };
  }

  /**
   * Reads the window, the state and what omp asks after the view was taken back, reports it, and tries a failed read
   * again.
   */
  async #retake(threadId: ThreadId, openMs: number, retry = false): Promise<void> {
    const started = performance.now();
    const rows = this.store.getSnapshot().entries.length;
    const [window, state, asked] = await Promise.allSettled([
      this.#readWindow(retry ? "retake-retry" : "reconnect"),
      this.#readState().then(() => stepDone("chat_read")),
      this.#readAsked(threadId),
    ]);
    if (this.#disposed) return;
    // What the stream had for this phone came before these answers.
    if (this.#viewHeld) this.store.setLine(true);
    const failed = [
      ...(window.status === "rejected" ? ["window-failed"] : []),
      ...(state.status === "rejected" ? ["state-failed"] : []),
      ...(asked.status === "rejected" ? ["asked-failed"] : []),
    ];
    this.#trace(["chat-retake", ...(retry ? ["retry"] : []), ...failed], {
      open_ms: openMs,
      read_ms: Math.round(performance.now() - started),
      added: this.store.getSnapshot().entries.length - rows,
      working: this.store.getSnapshot().working ? 1 : 0,
    });
    if (failed.length === 0 || retry) return;
    this.#stopRetakeRetry?.();
    this.#stopRetakeRetry = whenLinkQuiet(this.client, () => {
      void this.#retake(threadId, openMs, true);
    });
  }

  async #release(threadId = this.#threadId): Promise<void> {
    if (!this.#viewHeld || threadId === null) return;
    this.#viewHeld = false;
    await this.#chat()
      .close({ threadId })
      .catch(() => undefined);
  }
}
