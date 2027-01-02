import type {
  AbortSignalLike,
  AppHealth,
  CapabilityMap,
  FolderPath,
  SessionFilePath,
  ThreadId,
  UsableModel,
  UsagePaceResult,
} from "@omp-app/contracts";
import type {
  BrowserForChat,
  LeaveNoticeParams,
  SavedSecrets,
  SummariseWhenQuietParams,
  ToolCallAnswer,
} from "@omp-app/contracts/chat-host";
import type { AlertWatch } from "../../alerts";
import type { ChatHelpersBook } from "../../chat-helpers";
import type { ChatStart, Harnesses } from "../../harness/harness";
import type { Logger } from "../../logging";
import type { FileWatchRegistry } from "../../modules/A1/fs/file-watch-registry";
import type { SessionCopy } from "../../modules/A1/sessions/continuation";
import type { LimitsByHarness } from "../../modules/A1/usage-limits/by-harness";
import type { UsageShares } from "../../modules/A1/usage-limits/shares";
import type { Moments } from "../../moments";
import type { NetLog } from "../../netlog";
import type { OmpProcessRegistry, ProcessTimer } from "../../process";
import type { McpServers } from "../../process/mcp-program";
import type { ReadChats } from "../../read-chats";
import type { EventReplayHub } from "../../replay";
import type { RestingLinks } from "../../resting-links";
import type { OpenLinks } from "../../shown-check";
import type { CallingChat } from "../../todos/agent";
import type { AppUpdater } from "./app-updates";
import type { ChatMemoryDeps } from "./chat-memory";
import type { OmpUpdateFiles } from "./omp-updates";

/**
 * Answers a chat's calls of one of the app's own tools; the chat is named by its id and folder. `id` names the call, the
 * same when the chat's host asks it again of the next server.
 */
export interface OwnToolAnswers {
  readonly agentCall: (
    chat: Omit<CallingChat, "title">,
    call: unknown,
    id: string,
  ) => Promise<ToolCallAnswer>;
}

/** What the app has to tell chats without starting a turn. */
export interface ToTell {
  /** What a chat has not read yet, the oldest first. */
  readonly waiting: (threadId: ThreadId) => readonly LeaveNoticeParams[];
  /** It stands in the chat's transcript. */
  readonly told: (threadId: ThreadId, id: string) => void;
}

/** Which chats are persistent agents, and the calls of a chat that says it is one, or no longer (`app.persistent`). */
export interface PersistentMarks extends OwnToolAnswers {
  /** When a chat's program summarises it by itself: a persistent agent's in a quiet hour, any other's never. */
  readonly quietSummary: (threadId: ThreadId) => SummariseWhenQuietParams;
  /** It was summarised in a quiet hour, or a turn of it began. */
  readonly setAsleep: (threadId: ThreadId, asleep: boolean) => void;
  readonly moved: (from: ThreadId, to: ThreadId) => void;
}

/** A chat's id, folder and file; a new one's id and file are made up until its host names its own. */
export interface ChatPlace {
  readonly threadId: ThreadId;
  readonly folderPath: FolderPath;
  readonly sessionFile: SessionFilePath;
}

/** How a chat starts. */
export interface ThreadBootstrap
  extends ChatPlace,
    Pick<ChatStart, "goesOn" | "model" | "harness"> {}

/** What A0's ports need from the server: the chats' processes, the replay, the catalog seams and the server's facts. */
export interface A0PortContext {
  readonly processRegistry: OmpProcessRegistry;
  /**
   * Keeps a new chat started ahead in the folders new chats were opened in last, so the next "New chat" there opens at
   * once (#2760). The app turns it on; absent, every new chat starts its omp when it is opened.
   */
  readonly newChatsReady?: boolean;
  /** Folders where only the app itself starts chats (an agent's): no new chat is kept started there. */
  readonly noChatAhead?: (folder: FolderPath) => boolean;
  /** The harnesses that run chats here. */
  readonly harnesses: Harnesses;
  /**
   * When what the app itself starts every chat with was last changed (what waits for your yes), in epoch ms: a new chat
   * kept ready since before is not given out, as with what its harness starts from (`Harness.setUpAt`). Absent: never.
   */
  readonly startsChangedAt?: () => number;
  /** The timer that replaces a new chat kept ready before it ages out (#2768); the global one when absent. */
  readonly spareTimer?: ProcessTimer;
  readonly replay: EventReplayHub;
  readonly capabilities: CapabilityMap;
  readonly serverInfo: {
    readonly instanceId: string;
    readonly serverVersion: string;
    readonly launchFolder: FolderPath;
    readonly omp: { readonly version: string } | null;
    /** Where the debug log is written; absent without one. */
    readonly logFile?: string;
  };
  readonly health: AppHealth;
  /** The watched files, when the server watches them: their failures show in the health the page reads. */
  readonly fileWatch?: FileWatchRegistry;
  /** Required catalog seam: A1 finds the file and folder of a chat by its id. A `NewerChat` is thrown, not undefined. */
  readonly resolveThread: (
    threadId: ThreadId,
    signal: AbortSignalLike,
  ) => Promise<ChatPlace | undefined>;
  /** The newest copy of a chat omp moved to another file, when it did (`modules/A1/sessions/continuation.ts`). */
  readonly newestCopy: (
    sessionFile: SessionFilePath,
    threadId: ThreadId,
  ) => Promise<SessionCopy | undefined>;
  /**
   * The newest chat of a harness in a folder (omp's: the one its `--continue` opens), found before its program starts:
   * omp says which chat it opened only once it runs. Undefined when the folder has no chat to continue.
   */
  readonly latestThread: (
    folderPath: FolderPath,
    harness: ChatStart["harness"],
    signal: AbortSignalLike,
  ) => Promise<{ readonly threadId: ThreadId; readonly sessionFile: SessionFilePath } | undefined>;
  /**
   * Whether a chat's session file is on disk. omp writes a new chat's file only once its first turn has
   * been saved, so a chat whose omp stopped before that has nothing to resume. Defaults to the file system.
   */
  readonly sessionFileExists?: (sessionFile: SessionFilePath) => Promise<boolean>;
  /** Whether it is gone at this moment, or being removed: asked as an open is about to start a chat it looked up before. */
  readonly sessionFileGone?: (sessionFile: SessionFilePath) => boolean;
  /** The debug log; browser-reported errors are written to it. */
  readonly logger?: Logger;
  /** The slow-load and lost-send alarm, which a device's `reportTimes` feeds. */
  readonly alerts?: AlertWatch;
  /** The network log (`netlog.ts`), which a device's `reportTimes` also goes to. */
  readonly netLog?: NetLog;
  /** What the person could notice in their apps (`moments.ts`), which a device's `reportEvents` goes to. */
  readonly moments?: Moments;
  /** An app said what it is with its use (`DeviceVersions.heard`): one whose hello does not. */
  readonly appHeard?: (connectionId: string, app: string) => void;
  /** The open links, which say where a chat's events are when an app is behind (`reportShown`). */
  readonly links?: OpenLinks;
  /** The chats read on any device, which `reportRead` says. */
  readonly readChats?: ReadChats;
  /** The links of apps that go on behind others, which `restLink` says. */
  readonly resting?: RestingLinks;
  /** Builds the debug report the browser can save; absent when the app runs without a debug log. */
  readonly debugReport?: () => Promise<{ readonly fileName: string; readonly text: string }>;
  /** Lists the models omp can use now (`omp models --json`), for the picker that opens a chat omp cannot restore. */
  readonly usableModels?: () => Promise<readonly UsableModel[]>;
  /**
   * Where the app keeps the chats it continues itself after a usage limit (#2781; `<app data>/usage-resume.json`).
   * Absent: continuing is left to omp's own retry.
   */
  readonly usageResumeFile?: string;
  /**
   * Where the app keeps the chats that stopped for want of a sign-in, which go on by themselves once somebody signed in
   * (`SignInResume`; `<app data>/sign-in-resume.json`). Absent: each goes on by hand.
   */
  readonly signInResumeFile?: string;
  /**
   * Where the app keeps what the chats have left to do, the messages that wait in their queues and which of them have a
   * reply under way (`<app data>/waiting-messages/`), for the server after this one. Absent: it goes with the chat's omp
   * and this server.
   */
  readonly waitingMessagesDir?: string;
  /**
   * Where the app keeps which messages it took lately (`<app data>/taken-sends.json`), for the server after this one: a
   * client that did not hear so sends them again. Absent: this server's memory only.
   */
  readonly takenSendsFile?: string;
  /**
   * What cut off the reply of a chat with no omp that had one under way at `at` (epoch ms), in words for the chat; null:
   * nothing did, it was finished while no server was there. Absent: the app's own end.
   */
  readonly cutOffBy?: (sessionFile: SessionFilePath, at: number) => Promise<string | null>;
  /** What the person said in a chat from `at` on, by its file. Absent: nothing that waited was said without this server. */
  readonly saidSince?: (sessionFile: SessionFilePath, at: number) => Promise<readonly string[]>;
  /** The clock and timer of those continues; the real ones when absent (tests move them by hand). */
  readonly usageResumeClock?: { readonly now: () => number; readonly timer: ProcessTimer };
  /** The clock and the readings of the chats' memory (`ChatMemory`); the real ones when absent. */
  readonly chatMemory?: Partial<Pick<ChatMemoryDeps, "now" | "timer" | "memoryOf">>;
  /**
   * Where the app keeps an omp update's hold on queued tasks and its continues (`<app data>/update-hold.json`); it uses
   * the clock of `usageResumeClock`. Absent: no update can hold them.
   */
  readonly updateHoldFile?: string;
  /**
   * A job that updates omp beside the app: its status, the app's settings for it and an Update now waiting for it
   * (`<app data>/omp-update.json`, `<app data>/omp-update-settings.json`, `<app data>/omp-update-request.json`), for
   * Settings → App → omp. Absent: no job's status is read, and nothing can be saved or asked.
   */
  readonly ompUpdates?: OmpUpdateFiles;
  /** omp-app updating itself (Settings → App → omp-app, `app-updates.ts`). Absent: this run cannot update itself. */
  readonly appUpdates?: AppUpdater;
  /**
   * Where the app keeps the chats marked to pause at their usage limit, the usage rules (#2836) and the holds on them
   * (#2781 part 3; `<app data>/usage-pause.json`). Absent: no chat pauses at a usage limit.
   */
  readonly usagePauseFile?: string;
  /** Where the chats' budgets and the usage rules' scopes are kept (#14; `<app data>/usage-pause-extras.json`). */
  readonly usagePauseExtrasFile?: string;
  /** Each chat's part of its provider's 5-hour window (#14), from its replies; absent: no parts, and budgets never hold. */
  readonly usageShares?: UsageShares;
  /** Each chat's helpers of the last day, from what its host says; absent: nobody counts them. */
  readonly helpers?: ChatHelpersBook;
  /**
   * The server's own usage reads (the usage watch), which the usage pause judges, and whose accounts' windows a chat's
   * provider is counted by; absent: it never pauses a chat.
   */
  readonly usageLimits?: Pick<LimitsByHarness, "subscribe" | "reads" | "meter" | "of">;
  /** Each window's pace from the server's readings (#2836), for the rules' pace condition; absent: it never holds. */
  readonly usagePace?: () => UsagePaceResult;
  /** The to-do list for `shared_todos` (`app.todos`, D7); absent, as with the next two: the tool says there is none. */
  readonly todos?: OwnToolAnswers;
  /** Workbench's threads for `thread_*` (`app.threads`). */
  readonly threads?: OwnToolAnswers;
  /** An agent's notes for `agent_notes` (`app.agent_notes`). */
  readonly agentNotes?: OwnToolAnswers;
  /** An agent's messages to all for `broadcast` (`app.broadcast`). */
  readonly broadcasts?: OwnToolAnswers;
  /**
   * The person's saved secrets for a chat's program that asks (`app.secrets`): where they are not the ones it knows, else
   * once they change. Absent: there are none.
   */
  readonly secretsFor?: (
    folder: FolderPath,
    known: string | null,
    signal: AbortSignal,
  ) => Promise<SavedSecrets>;
  /** The person's MCP servers for a chat's program that runs none itself (`app.mcp_*`). Absent: there are none. */
  readonly mcpServers?: McpServers;
  /** The browser for a chat whose program has none itself (`app.browser`). Absent: there is none. */
  readonly browserFor?: (folder: FolderPath, chat: ThreadId) => Promise<BrowserForChat>;
  /** The person's persistent agents (`persistent/`); absent: no chat is one. */
  readonly persistent?: PersistentMarks;
  /** A chat's own wake-ups for `wake_up` (`app.wake_up`). */
  readonly wakeUps?: OwnToolAnswers & {
    /** The chat goes on under another id. */
    readonly moved: (from: ThreadId, to: ThreadId) => void;
  };
  /**
   * Asked before a chat goes by what its host says it is: refuses a host in an agent's folder that names another chat's id
   * or file (`agents/fence.ts`).
   */
  readonly admitChat?: (
    folder: FolderPath,
    chat: { readonly threadId: ThreadId; readonly sessionFile: SessionFilePath },
  ) => Promise<void>;
  /** Whether a chat is an agent's; absent: none is. */
  readonly isAgentsChat?: (threadId: ThreadId) => boolean;
  /** What chats are to hear without a turn of its own for it: messages to all (`broadcasts/`), news of a thread (`persistent/`). */
  readonly toTell?: ToTell;
  /** Hears what the user writes in chats, and over which connection it came (`authority/said.ts`). */
  readonly said?: {
    readonly sent: (threadId: ThreadId, text: string, connectionId: string) => void;
    /** A chat's program goes on under another id; `same`: with the chat it had, and not with a new one. */
    readonly moved: (from: ThreadId, to: ThreadId, same: boolean) => void;
  };
}
