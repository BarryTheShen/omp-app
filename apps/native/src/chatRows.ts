/**
 * The chat list's rows from what the server says, as the web app's list builds them: chats starting first, then the
 * saved ones, pinned first; each marked by what it does now; and the chats running in other folders. Pure, so the
 * tests read it without React Native.
 */
import type {
  FolderPath,
  RunningChat,
  RunningSession,
  SessionFile,
  SessionFilePath,
  ThreadId,
} from "@omp-app/contracts";
import { firstPromptOf } from "../../ui/src/chat/firstPrompts";

/**
 * What a chat does now, for its mark: omp waits for your answer, it is paused, a turn runs, or (none of those) the app
 * continues it after its usage limit, as the web list's order of marks.
 */
export type ChatMark = "waiting" | "paused" | "running" | "continuing" | null;

/** One row of the list: a chat with a file, or one whose first reply runs (omp writes its file after that reply). */
export interface ChatRow {
  readonly id: ThreadId;
  readonly title: string;
  readonly updatedAt: string | null;
  readonly running: boolean;
  readonly pinned: boolean;
  readonly mark: ChatMark;
  /** Its folder, when another than the list's (a chat running elsewhere). */
  readonly elsewhere: FolderPath | null;
  /** Its file, for Delete; null before omp wrote it. */
  readonly file: { readonly folder: FolderPath; readonly sessionFile: SessionFilePath } | null;
}

/**
 * The rows as they are now, each one that says the same as before still the object it was, and the same list when all
 * do: a read of the list that brought nothing new drew all of it.
 */
export function keepRows(was: readonly ChatRow[], now: readonly ChatRow[]): readonly ChatRow[] {
  const known = new Map(was.map((row) => [row.id, row]));
  const rows = now.map((row) => {
    const before = known.get(row.id);
    return before !== undefined && JSON.stringify(before) === JSON.stringify(row) ? before : row;
  });
  return rows.length === was.length && rows.every((row, at) => row === was[at]) ? was : rows;
}

/** A chat's name as the web list shows it: the name it was given, else its first message. */
export const titleOf = (session: SessionFile): string =>
  session.displayTitle ?? session.title ?? session.firstPrompt ?? "Untitled chat";

/** A chat's mark from its state; an idle one has none, unless the app continues it after its usage limit. */
export function markOf(
  state: RunningChat["state"] | undefined,
  running: boolean,
  continuing = false,
): ChatMark {
  if (state === "waiting") return "waiting";
  if (state === "paused") return "paused";
  if (state === "working" || running) return "running";
  if (continuing) return "continuing";
  return null;
}

/**
 * The list's rows from what the server said: chats starting first (no file yet), then the saved ones, pinned first;
 * each with its mark. `elsewhere` holds the chats running in other folders.
 */
export function chatRows(input: {
  readonly folder: FolderPath | null;
  readonly sessions: readonly SessionFile[];
  readonly starting: readonly RunningSession[];
  readonly running: ReadonlySet<ThreadId>;
  readonly pinned: ReadonlySet<ThreadId>;
  readonly runningChats: readonly RunningChat[];
  /** The chats the app continues after their usage limit (`listContinuing`); none from an older server. */
  readonly continuing: ReadonlySet<ThreadId>;
}): { rows: ChatRow[]; elsewhere: ChatRow[] } {
  const states = new Map(input.runningChats.map((chat) => [chat.threadId, chat.state]));
  const listedIds = new Set(input.sessions.map((session) => session.id));
  const rows: ChatRow[] = [
    ...input.starting
      .filter((chat) => !listedIds.has(chat.id) && !chat.id.startsWith("provisional-"))
      .map(
        (chat): ChatRow => ({
          id: chat.id,
          title: firstPromptOf(chat.id) ?? "New chat",
          updatedAt: null,
          running: true,
          pinned: false,
          mark: markOf(states.get(chat.id), true),
          elsewhere: null,
          file: null,
        }),
      ),
    ...input.sessions.map(
      (session): ChatRow => ({
        id: session.id,
        title: titleOf(session),
        updatedAt: session.updatedAt,
        running: input.running.has(session.id) || states.has(session.id),
        pinned: input.pinned.has(session.id),
        mark: markOf(
          states.get(session.id),
          input.running.has(session.id),
          input.continuing.has(session.id),
        ),
        elsewhere: null,
        file: { folder: session.cwd, sessionFile: session.sessionFile },
      }),
    ),
  ];
  // Pinned first, each part newest first as the server lists them.
  rows.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const shown = new Set(rows.map((row) => row.id));
  const elsewhere = input.runningChats
    .filter((chat) => chat.folder !== input.folder && !shown.has(chat.threadId))
    .map(
      (chat): ChatRow => ({
        id: chat.threadId,
        title: chat.title ?? "New chat",
        updatedAt: null,
        running: true,
        pinned: input.pinned.has(chat.threadId),
        mark: markOf(chat.state, false, input.continuing.has(chat.threadId)),
        elsewhere: chat.folder,
        file:
          chat.sessionFile === null ? null : { folder: chat.folder, sessionFile: chat.sessionFile },
      }),
    );
  return { rows, elsewhere };
}
