import { z } from "zod";
import { definePort, HarnessId } from "../../core/envelope";
import { EntryId, FolderPath, SessionFilePath, ThreadId } from "../../core/ids";
import { Cursor, Timestamp } from "./shared";

export const SessionStatus = z.enum([
  "complete",
  "interrupted",
  "aborted",
  "error",
  "pending",
  "unknown",
]);
export type SessionStatus = z.infer<typeof SessionStatus>;

/** Liveness is explicit about the difference between omp's lease and this server's process. */
export const SessionLiveness = z.strictObject({
  lease: z.enum(["held", "free", "unknown"]),
  serverProcess: z.boolean(),
});
export type SessionLiveness = z.infer<typeof SessionLiveness>;

/**
 * Whether this server's omp is inside a turn on the chat. Absent when this server runs no omp for the chat, so a
 * chat open in another omp (a terminal) has no turn state here.
 */
export const SessionTurn = z.enum(["running", "idle"]);
export type SessionTurn = z.infer<typeof SessionTurn>;

/**
 * How a worker ended, read from its own transcript. `stopped`: it ended without a yield and omp disposed its
 * session. `unknown`: the file records no end, so the worker may still run.
 */
export const SubagentFinalStatus = z.enum(["completed", "failed", "aborted", "stopped", "unknown"]);
export type SubagentFinalStatus = z.infer<typeof SubagentFinalStatus>;

/** A discovered child transcript; entries stay in the session-file port, not the browser. */
export const SubagentTranscript = z.strictObject({
  key: z.string().min(1),
  agentId: z.string().min(1),
  parent: z.string().min(1).nullable(),
  sessionFile: SessionFilePath,
  leafId: z.string().min(1).nullable(),
  entryCount: z.int().nonnegative(),
  aborted: z.boolean(),
  /** The end state the transcript records; `unknown` while it records none (the worker may still run). */
  status: SubagentFinalStatus,
  /** When the transcript or its abort marker was last written; null while the status is `unknown`. */
  endedAt: Timestamp.nullable(),
  /** The agent type omp recorded when the worker started; null when the file does not record one. */
  agent: z.string().min(1).nullable(),
  /** Why a failed worker failed, from the failure its transcript keeps; never omp's saved-request path. */
  reason: z.string().min(1).optional(),
  /** The outcome omp recorded for this worker in its parent's session (its `<task-result status>`); absent when none is recorded. */
  recordedStatus: z.enum(["completed", "failed", "aborted"]).optional(),
  /** When it started, and its description if the server still knows it: only in an answer to `newest`. */
  startedAt: Timestamp.optional(),
  description: z.string().optional(),
});
export type SubagentTranscript = z.infer<typeof SubagentTranscript>;

/** Header and bounded listing metadata of a chat's file. */
export const SessionFile = z.strictObject({
  id: ThreadId,
  sessionFile: SessionFilePath,
  /** Whose chat it is, for who asked (`harnesses` of the call); left out for omp's. */
  harness: HarnessId.optional(),
  version: z.int().min(1).max(3).nullable(),
  title: z.string().nullable(),
  /** The title's own words, without omp's card icon and code; null for an untitled chat. The stored title is unchanged. */
  displayTitle: z.string().nullable(),
  /** The first user message, trimmed to one line of at most 120 characters, for untitled sessions. */
  firstPrompt: z.string().nullable(),
  cwd: FolderPath,
  createdAt: Timestamp,
  updatedAt: Timestamp,
  parentSession: SessionFilePath.nullable(),
  messageCount: z.int().nonnegative(),
  assistantTurns: z.int().nonnegative(),
  sizeBytes: z.int().nonnegative(),
  status: SessionStatus,
  liveness: SessionLiveness,
  turn: SessionTurn.optional(),
  subagents: z.array(SubagentTranscript),
  /** Non-fatal issues found while tolerantly reading a v3 (or older) file. */
  parseWarnings: z.array(z.string().min(1)),
});
export type SessionFile = z.infer<typeof SessionFile>;

export const SessionListArgs = z.strictObject({
  folder: FolderPath,
  cursor: Cursor.optional(),
  limit: z.int().min(1).max(100).optional(),
  /** Each chat's `subagents` come empty (`host.sessions-without-subagents`): a list shows none of them. */
  withoutSubagents: z.boolean().optional(),
  /** With a folder's first page, its pinned chats that are older than the page (`pinned`; `host.sessions-with-pinned`). */
  withPinned: z.boolean().optional(),
  /** The chats of every harness, each other than omp's naming its own (`host.harnesses`); without it omp's alone. */
  harnesses: z.boolean().optional(),
});
export type SessionListArgs = z.infer<typeof SessionListArgs>;

/** A chat whose turn runs and that has no file yet; `harness` as `SessionFile`'s. */
export const RunningSession = z.strictObject({
  id: ThreadId,
  folder: FolderPath,
  harness: HarnessId.optional(),
});
export type RunningSession = z.infer<typeof RunningSession>;

export const SessionListResult = z.strictObject({
  sessions: z.array(SessionFile),
  nextCursor: Cursor.nullable(),
  /** The chats running now that have no session file yet; only a folder's first page names them (later pages hold none). */
  running: z.array(RunningSession).optional(),
  /** The pinned chats older than this page, latest first, when they were asked for (`withPinned`). */
  pinned: z.array(SessionFile).optional(),
});
export type SessionListResult = z.infer<typeof SessionListResult>;

/** A chat as a search by its name finds it (`named`). */
export const FoundByName = z.object({
  id: ThreadId,
  name: z.string(),
  /** Where it is and when it last had a message; absent from a server of before. */
  at: z
    .object({ folder: FolderPath, sessionFile: SessionFilePath, updatedAt: Timestamp })
    .optional(),
});
export type FoundByName = z.infer<typeof FoundByName>;

/** `harnesses`: also folders where only others' chats than omp's lie (`host.harnesses`). */
export const SessionFolderListArgs = z.strictObject({
  cursor: Cursor.optional(),
  limit: z.int().min(1).max(100).optional(),
  harnesses: z.boolean().optional(),
});
export type SessionFolderListArgs = z.infer<typeof SessionFolderListArgs>;

export const SessionFolderListResult = z.strictObject({
  folders: z.array(FolderPath),
  nextCursor: Cursor.nullable(),
});
export type SessionFolderListResult = z.infer<typeof SessionFolderListResult>;

/** `harnesses`: the answer names the chat's harness (`host.harnesses`). */
export const SessionReadArgs = z.strictObject({
  sessionFile: SessionFilePath,
  harnesses: z.boolean().optional(),
});
export type SessionReadArgs = z.infer<typeof SessionReadArgs>;

/** `newest` (`host.helpers`): only so many transcripts, those written last, the newest first. */
export const SubagentListArgs = z.strictObject({
  sessionFile: SessionFilePath,
  newest: z.int().min(1).max(100).optional(),
});
export type SubagentListArgs = z.infer<typeof SubagentListArgs>;

export const SessionSubagentsResult = z.strictObject({
  sessionFile: SessionFilePath,
  transcripts: z.array(SubagentTranscript),
  /** How many there are in all: only in an answer to `newest`. */
  total: z.int().nonnegative().optional(),
});
export type SessionSubagentsResult = z.infer<typeof SessionSubagentsResult>;

/**
 * Arguments of `readSubagent`: one transcript the session's listing names. Either forward from a byte cursor (the next
 * page, or what was written since), or backward: the complete lines in the `maxBytes` before `before`, or before the
 * end of the last complete line when `before` is left out (the newest part first, as a long log opens). `light` brings the
 * entries as their closed rows show them, as a chat's window does (`SessionEntryWindowArgs.light`); the bytes still count
 * the file's own lines.
 */
export const SubagentReadArgs = z.union([
  z.strictObject({
    sessionFile: SessionFilePath,
    fromByte: z.int().nonnegative().optional(),
    light: z.boolean().optional(),
  }),
  z.strictObject({
    sessionFile: SessionFilePath,
    before: z.int().nonnegative().optional(),
    maxBytes: z.int().positive(),
    light: z.boolean().optional(),
  }),
]);
export type SubagentReadArgs = z.infer<typeof SubagentReadArgs>;

/**
 * One part of a subagent transcript: its entries, from `fromByte` (the start of its first line) to `nextByte` (where a
 * forward read goes on). `reset` when a forward cursor was past the end, so the read started again at 0.
 */
export const SubagentReadResult = z.strictObject({
  sessionFile: SessionFilePath,
  fromByte: z.int().nonnegative(),
  nextByte: z.int().nonnegative(),
  reset: z.boolean(),
  entries: z.array(z.record(z.string(), z.unknown())),
});
export type SubagentReadResult = z.infer<typeof SubagentReadResult>;
/** The newest entries of one branch, read from the session file (omp's stream sends all of them). */
export const SessionEntryWindowArgs = z.strictObject({
  sessionFile: SessionFilePath,
  /** The leaf to walk from (omp's leaf from `get_entries`). Omit it to walk from the file's last entry. */
  leafId: EntryId.optional(),
  /** Only entries strictly older than this one on the same branch: the next window back. */
  before: EntryId.optional(),
  /** The budget for the serialized entries, in bytes: 4 MB by default, 8 MB at most. */
  byteBudget: z.int().min(1024).max(8_388_608).optional(),
  /**
   * A tool or bash output over this many bytes comes cut to its head and tail, marked `outputCut` (64 KB by default):
   * a phone asks a few KB, as a closed tool card shows none of it, and reads an opened card's whole entry with
   * `readEntryOutput`.
   */
  outputBytes: z.int().min(1024).max(65_536).optional(),
  /**
   * A reply's thinking over this many characters comes cut to its start, its part marked `thinkingCut`
   * (`host.window-thinking-cut`): a closed thinking block shows none of it, and an opened one reads the whole entry with
   * `readEntryOutput`.
   */
  thinkingBytes: z.int().min(256).max(65_536).optional(),
  /**
   * Leave out a tool result's `details` that only an opened card draws (a to-do call's whole list, an edit's per-file
   * results), the result marked `detailsCut` (`host.window-details-cut`): an opened card reads the whole entry with
   * `readEntryOutput`, as for `outputCut`.
   */
  detailsCut: z.boolean().optional(),
  /**
   * Bring the entries as their closed rows show them (`host.window-light`): of a tool step only its line (long
   * arguments cut, the call marked `argsCut`; no output and only the details its line reads, the result marked
   * `outputCut`), no thinking (`thinkingCut`), long notices cut to their start (`contentCut`), and no entry or field that
   * no row draws. What was cut is read when it is opened, with `readEntryOutput`. `thinkingBytes` and `detailsCut` say
   * nothing more beside it.
   */
  light: z.boolean().optional(),
  /**
   * Also say how many entries of the branch are older than the window (`olderEntries`), for a chat's first window and
   * for one before an entry: the iPhone app places its scroll thumb by it. Asked for, so a page from before it never
   * gets a field it does not know.
   */
  countOlder: z.boolean().optional(),
  /**
   * The reader may scroll up from this window, as in a chat just opened: the server makes the earlier windows ready
   * meanwhile (a long chat's file takes a moment to index). A chat list reading its chats' first windows does not ask.
   */
  prepareOlder: z.boolean().optional(),
  /**
   * The newest entry of the window this device kept from before (`host.window-since`): when the branch from the file's
   * end reaches it within the budget, only the entries after it come (`since: "found"`, often none), else the usual
   * window (`since: "missing"`). A chat reopened over a slow link then costs what is new, not its whole window again.
   */
  since: EntryId.optional(),
});
export type SessionEntryWindowArgs = z.infer<typeof SessionEntryWindowArgs>;

export const SessionEntryWindow = z.strictObject({
  sessionFile: SessionFilePath,
  /** The leaf the window walked from, and the file's last entry (for omp's `since` check). */
  leafId: EntryId.nullable(),
  fileLastId: EntryId.nullable(),
  /** Raw session entries of this branch, oldest first. A tool output over the cut limit is shortened and marked `outputCut`. */
  entries: z.array(z.record(z.string(), z.unknown())),
  /** Pass as `before` for the next older window; null when this window is empty. */
  oldestId: EntryId.nullable(),
  hasOlder: z.boolean(),
  /** The branch's entries older than this window: only when asked (`countOlder`). */
  olderEntries: z.int().min(0).optional(),
  /** Only when asked (`since`): "found", the entries are those after it; "missing", this is the usual window. */
  since: z.enum(["found", "missing"]).optional(),
});
export type SessionEntryWindow = z.infer<typeof SessionEntryWindow>;

/**
 * Several chats' windows in one read (`host.windows-batch`), as a device keeps the chats it is not showing current: one
 * by one each cost a round trip, a third to a whole second from far away. The answers together stay about `maxBytes`
 * (256 KB by default), so they do not hold up what the reader waits for on the same link.
 */
export const SessionEntryWindowsArgs = z.strictObject({
  windows: z.array(SessionEntryWindowArgs).min(1).max(24),
  maxBytes: z.int().min(1024).max(8_388_608).optional(),
});
export type SessionEntryWindowsArgs = z.infer<typeof SessionEntryWindowsArgs>;

/** Each window asked for, in its place; null for one left out: past `maxBytes`, or its file could not be read. */
export const SessionEntryWindows = z.strictObject({
  windows: z.array(SessionEntryWindow.nullable()),
});
export type SessionEntryWindows = z.infer<typeof SessionEntryWindows>;

export const SessionEntryOutputArgs = z.union([
  z.strictObject({ sessionFile: SessionFilePath, entryId: EntryId }),
  /** The result of the call `toolCallId`: a page following a turn that still runs knows a result by its call only. */
  z.strictObject({ sessionFile: SessionFilePath, toolCallId: z.string().min(1).max(200) }),
]);
export type SessionEntryOutputArgs = z.infer<typeof SessionEntryOutputArgs>;

/**
 * The whole entry as omp wrote it, with no output cut and its saved pictures loaded: what "Load full output" and an opened
 * step show. `sessionFile` is a chat's or one of its subagents'.
 */
export const SessionEntryOutputResult = z.strictObject({
  entry: z.record(z.string(), z.unknown()),
});
export type SessionEntryOutputResult = z.infer<typeof SessionEntryOutputResult>;

export const SessionFileChanged = z.strictObject({
  folder: FolderPath,
  sessionFile: SessionFilePath,
  id: ThreadId,
  kind: z.enum(["created", "updated", "removed"]),
});
export type SessionFileChanged = z.infer<typeof SessionFileChanged>;

/** A process registry turn changed for a chat whose session file may not exist yet. */
export const SessionRunningChanged = z.strictObject({
  folder: FolderPath,
  id: ThreadId,
  busy: z.boolean(),
});
export type SessionRunningChanged = z.infer<typeof SessionRunningChanged>;

/** The same of a chat of another harness than omp (`host.harnesses`): an app that asks for none would take it for omp's. */
export const OtherRunningChanged = SessionRunningChanged.extend({ harness: HarnessId });
export type OtherRunningChanged = z.infer<typeof OtherRunningChanged>;

/** A chat this server runs was paused (omp's `/pause`; `pausedAt`, epoch ms) or resumed, or its omp stopped (`null`). */
export const SessionPauseChanged = z.strictObject({
  folder: FolderPath,
  id: ThreadId,
  pausedAt: z.int().nonnegative().nullable(),
});
export type SessionPauseChanged = z.infer<typeof SessionPauseChanged>;

/** The chats this server runs in a folder that are paused now, each with when it was paused (epoch ms). */
export const SessionPausedArgs = z.strictObject({ folder: FolderPath });
export type SessionPausedArgs = z.infer<typeof SessionPausedArgs>;
export const SessionPausedResult = z.strictObject({
  chats: z.array(z.strictObject({ id: ThreadId, pausedAt: z.int().nonnegative() })),
});
export type SessionPausedResult = z.infer<typeof SessionPausedResult>;

/**
 * A chat that a usage limit stopped is continued by the app at `continuesAt` (epoch ms, #2781), or no longer is (`null`:
 * it was continued, stopped, told not to, or it ran again meanwhile).
 */
export const SessionContinueChanged = z.strictObject({
  folder: FolderPath,
  id: ThreadId,
  continuesAt: z.int().nonnegative().nullable(),
});
export type SessionContinueChanged = z.infer<typeof SessionContinueChanged>;

/** The chats in a folder that the app continues after their usage limit, each with when (epoch ms). */
export const SessionContinuingArgs = z.strictObject({ folder: FolderPath });
export type SessionContinuingArgs = z.infer<typeof SessionContinuingArgs>;
export const SessionContinuingResult = z.strictObject({
  chats: z.array(z.strictObject({ id: ThreadId, continuesAt: z.int().nonnegative() })),
});
export type SessionContinuingResult = z.infer<typeof SessionContinuingResult>;

/**
 * Why a usage rule holds a chat (#2836): its provider's 5-hour window or weekly window at the rule's percent, the 5-hour
 * window's pace heading past it before the reset, or the clock in the rule's hours.
 */
export const UsagePauseReason = z.enum(["five_hour", "weekly", "pace", "hours"]);
export type UsagePauseReason = z.infer<typeof UsagePauseReason>;

/**
 * The usage pause holding a chat (#2781): the provider of the chat's model, and until when (epoch ms: when the condition
 * that holds it is expected to end, as a window's reset plus a minute or the end of the rule's hours; null when nothing
 * says, so a reading under the limit continues it). `reason` and `rule` (#2836): what holds it, and the rule's id (none
 * for a chat's own mark); a hold kept before rules has neither and is a mark's 5-hour hold.
 */
export const UsagePauseHold = z.strictObject({
  providerId: z.string().min(1).max(128),
  until: z.int().nonnegative().nullable(),
  reason: UsagePauseReason.optional(),
  rule: z.string().min(1).max(64).optional(),
  /** When the hold began (epoch ms; #2836): the dashboard says whether the chat's prompt cache is still warm. */
  since: z.int().nonnegative().optional(),
});
export type UsagePauseHold = z.infer<typeof UsagePauseHold>;

/**
 * What the usage pause did with a chat (#2836), for the dashboard's activity: it paused it or continued it, or a person
 * resumed it by hand, continued it before its hold ended, or skipped its continuing. `held_again` stands only in
 * activity from when chats continued one at a time (until December 2026): held once more before its turn came.
 */
export const UsageActivityAction = z.enum([
  "paused",
  "continued",
  "held_again",
  "resumed_by_hand",
  "continued_now",
  "skipped",
]);
export type UsageActivityAction = z.infer<typeof UsageActivityAction>;

/** One thing the usage pause did, when, with which chat, and the condition and rule that held it (null for none). */
export const UsageActivityEntry = z.strictObject({
  at: z.int().nonnegative(),
  id: ThreadId,
  action: UsageActivityAction,
  reason: UsagePauseReason.nullable(),
  rule: z.string().min(1).max(64).nullable(),
});
export type UsageActivityEntry = z.infer<typeof UsageActivityEntry>;

/** A chat marked to pause at `percent` of its provider's 5-hour window, and the hold while the rule pauses it (#2781). */
export const SessionUsagePause = z.strictObject({
  id: ThreadId,
  percent: z.int().min(1).max(100),
  hold: UsagePauseHold.nullable(),
});
export type SessionUsagePause = z.infer<typeof SessionUsagePause>;

/** A chat's usage pause changed: marked or its limit changed, held or resumed; `percent: null` unmarked it. */
export const SessionUsagePauseChanged = z.strictObject({
  folder: FolderPath,
  id: ThreadId,
  percent: z.int().min(1).max(100).nullable(),
  hold: UsagePauseHold.nullable(),
});
export type SessionUsagePauseChanged = z.infer<typeof SessionUsagePauseChanged>;

/** The chats in a folder marked to pause at their usage limit (#2781). */
export const SessionUsagePausesArgs = z.strictObject({ folder: FolderPath });
export type SessionUsagePausesArgs = z.infer<typeof SessionUsagePausesArgs>;
export const SessionUsagePausesResult = z.strictObject({ chats: z.array(SessionUsagePause) });
export type SessionUsagePausesResult = z.infer<typeof SessionUsagePausesResult>;

/**
 * Deletes one chat: its session file and the artifacts directory beside it. `folder` is the chat's folder, and only a
 * file that this folder's listing returns can be deleted. The server refuses (conflict) a chat omp holds or runs a turn
 * in, so close the chat first.
 */
export const SessionDeleteArgs = z.strictObject({
  folder: FolderPath,
  sessionFile: SessionFilePath,
});
export type SessionDeleteArgs = z.infer<typeof SessionDeleteArgs>;

export const SessionDeleteResult = z.strictObject({
  id: ThreadId,
  sessionFile: SessionFilePath,
  removed: z.literal(true),
});
export type SessionDeleteResult = z.infer<typeof SessionDeleteResult>;

export const SessionFileStore = definePort({
  name: "A1.sessionFileStore",
  methods: {
    listSessions: {
      args: SessionListArgs,
      result: SessionListResult,
      capability: "host.session-files",
    },
    /**
     * The chats whose name fits what is typed of it (`fitOfName`), whatever their folder: the best fits first, and the
     * latest of those first.
     */
    named: {
      args: z.strictObject({
        typed: z.string().min(1).max(200),
        limit: z.int().min(1).max(50),
      }),
      result: z.object({ chats: z.array(FoundByName) }),
      capability: "host.sessions-by-name",
    },
    listFolders: {
      args: SessionFolderListArgs,
      result: SessionFolderListResult,
      capability: "host.session-files",
    },
    readSession: {
      args: SessionReadArgs,
      result: SessionFile,
      capability: "host.session-files",
    },
    readSessionRow: {
      args: SessionReadArgs,
      result: SessionFile,
      capability: "host.session-files",
    },
    listSubagents: {
      args: SubagentListArgs,
      result: SessionSubagentsResult,
      capability: "host.session-files",
    },
    readSubagent: {
      args: SubagentReadArgs,
      result: SubagentReadResult,
      capability: "host.session-files",
    },
    readEntryWindow: {
      args: SessionEntryWindowArgs,
      result: SessionEntryWindow,
      capability: "host.session-files",
    },
    readEntryWindows: {
      args: SessionEntryWindowsArgs,
      result: SessionEntryWindows,
      capability: "host.session-files",
    },
    readEntryOutput: {
      args: SessionEntryOutputArgs,
      result: SessionEntryOutputResult,
      capability: "host.session-files",
    },
    deleteSession: {
      args: SessionDeleteArgs,
      result: SessionDeleteResult,
      capability: "host.session-files",
    },
    listPaused: {
      args: SessionPausedArgs,
      result: SessionPausedResult,
      capability: "host.session-files",
    },
    listContinuing: {
      args: SessionContinuingArgs,
      result: SessionContinuingResult,
      capability: "host.session-files",
    },
    listUsagePauses: {
      args: SessionUsagePausesArgs,
      result: SessionUsagePausesResult,
      capability: "host.session-files",
    },
  },
  events: {
    changed: {
      payload: SessionFileChanged,
      capability: "host.session-files",
    },
    /** omp's chats alone. */
    runningChanged: {
      payload: SessionRunningChanged,
      capability: "host.session-files",
    },
    otherRunningChanged: {
      payload: OtherRunningChanged,
      capability: "host.harnesses",
    },
    pauseChanged: {
      payload: SessionPauseChanged,
      capability: "host.session-files",
    },
    continueChanged: {
      payload: SessionContinueChanged,
      capability: "host.session-files",
    },
    usagePauseChanged: {
      payload: SessionUsagePauseChanged,
      capability: "host.session-files",
    },
  },
});

/** The sentence a delete gives while the chat's turn runs: omp would write the chat back once its file is gone. */
export const SESSION_DELETE_RUNNING_TURN =
  "Wait until this chat's turn has ended, then delete the chat.";

/** The sentence a delete gives for a chat another tab or window has open: the person closes it there, then deletes it again. */
export const SESSION_DELETE_OTHER_VIEW =
  "This chat is open in another tab or window. Close it there, then delete it again.";
