/**
 * The person's persistent agents (`A0.persistentChats`): chats with a mark, which the person sets in the chat list or in a
 * new chat, and a chat itself with its `persistent_agent` tool. Whether one may message everyone, and which one takes the
 * feature requests for the app, only the person says.
 */
import {
  AppFailure,
  type PersistentChat,
  PersistentChatsPort,
  type PersistentChatsResult,
  QUIET_SUMMARY_TOKENS,
  type SessionFile,
  type SessionFilePath,
  type StreamKey,
  streamKey,
  type ThreadId,
} from "@omp-app/contracts";
import { PersistentRequest, type SummariseWhenQuietParams } from "@omp-app/contracts/chat-host";
import { refusal } from "../agents/notes";
import { refuseOthers } from "../authority/your-yes";
import type { PersistentMarks } from "../ports/A0/context";
import type { PortHandlerContext, PortRegistration } from "../registry/ports";
import type { PersistentBook } from "./book";
import { markAnswer, markWords } from "./words";

export interface PersistentChatsContext {
  readonly book: PersistentBook;
  /** A chat's row; null while its first reply runs and it has no file; undefined: there is no such chat. */
  readonly rowOf: (chat: ThreadId) => Promise<SessionFile | null | undefined>;
  /** Whose chat a file is; undefined: omp's. */
  readonly harnessOf: (file: SessionFilePath) => string | undefined;
  /** Hears of each chat whose row changed, and of each whose file is there no more (`gone`). */
  readonly onRowChange: (listener: (chat: ThreadId, gone: boolean) => void) => () => void;
  /** Whether a chat is a job of an agent with a folder of its own: it is that one's, and ends with the job. */
  readonly isJob: (chat: ThreadId) => boolean;
  /** Whether what comes over this connection is the user's own word (`authority/seal.ts`). */
  readonly counts: (connectionId: string) => boolean;
  /** Tells each chat at work what waits for it (`toTell`). */
  readonly tellAtWork: () => void;
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
  /** When one of them is summarised (tests); without it one that holds much, just before its provider forgets it. */
  readonly quietSummary?: SummariseWhenQuietParams;
  readonly now?: () => number;
}

export interface PersistentChats {
  readonly registration: PortRegistration;
  readonly list: () => Promise<PersistentChatsResult>;
  readonly marks: PersistentMarks;
}

const noAgent = (only: string): AppFailure =>
  new AppFailure({
    code: "invalid_args",
    message: `${only}. Move this chat to Agents first.`,
    retryable: false,
  });

export function createPersistentChats(context: PersistentChatsContext): PersistentChats {
  const { book, now = Date.now, quietSummary = { above: QUIET_SUMMARY_TOKENS } } = context;
  /**
   * Those of which there was nothing at the last look: to look for a chat that is gone reads every chat's file. Their marks
   * stay, for a file that comes back (from a backup, or put into its place anew).
   */
  const missing = new Set<ThreadId>();
  const changed = (): void => {
    context.publish(streamKey(PersistentChatsPort.name, "changed"), { at: now() });
  };
  book.subscribe((chat) => {
    missing.delete(chat);
    changed();
  });
  context.onRowChange((chat, gone) => {
    if (!book.has(chat)) return;
    if (gone) missing.add(chat);
    else missing.delete(chat);
    changed();
  });

  const list = async (): Promise<PersistentChatsResult> => {
    const rows = await Promise.all(
      book.list().map(async ({ chat, since, toAll, requests }): Promise<PersistentChat[]> => {
        const session = missing.has(chat) ? undefined : await context.rowOf(chat);
        if (session === undefined) missing.add(chat);
        if (session === undefined) return [];
        const harness = session === null ? undefined : context.harnessOf(session.sessionFile);
        const runsOn = harness === undefined ? {} : { harness };
        return [{ chat, since, session, ...runsOn, toAll, requests }];
      }),
    );
    return { chats: rows.flat() };
  };

  return {
    list,
    registration: {
      port: PersistentChatsPort,
      context,
      handlers: {
        list,
        set: async (args: unknown): Promise<null> => {
          const { chat, persistent } = args as {
            readonly chat: ThreadId;
            readonly persistent: boolean;
          };
          if (context.isJob(chat))
            throw new AppFailure({
              code: "invalid_args",
              message: "This chat belongs to one job of an agent and ends with the job.",
              retryable: false,
            });
          // A chat that begins as one has nothing to be told of.
          const begun = (await context.rowOf(chat)) !== null;
          book.set(chat, persistent, begun ? markWords(persistent, "user") : null);
          return null;
        },
        allow: (args: unknown, { connectionId }: PortHandlerContext): null => {
          const { chat, toAll } = args as { readonly chat: ThreadId; readonly toAll: boolean };
          refuseOthers(context.counts(connectionId), "Allow this");
          if (book.allow(chat, toAll)) return null;
          throw noAgent("Only a persistent agent can message everyone");
        },
        takeRequests: (args: unknown, { connectionId }: PortHandlerContext): null => {
          const { chat, requests } = args as {
            readonly chat: ThreadId;
            readonly requests: boolean;
          };
          refuseOthers(context.counts(connectionId), "Select it");
          if (book.takeRequests(chat, requests)) return null;
          throw noAgent("Only a persistent agent can receive feature requests");
        },
      },
    },
    marks: {
      quietSummary: (chat) => (book.has(chat) ? quietSummary : { above: null }),
      setAsleep: (chat, asleep) => book.setAsleep(chat, asleep),
      moved: (from, to) => book.move(from, to),
      agentCall: async ({ threadId }, raw) => {
        const call = PersistentRequest.safeParse(raw);
        if (!call.success) return refusal("persistent: true or false");
        if (context.isJob(threadId))
          return refusal("This chat belongs to one job of an agent and ends with the job.");
        const { persistent } = call.data;
        const isNew = book.set(threadId, persistent, markWords(persistent, "chat"));
        // The line in the chat that says so to the person.
        if (isNew) context.tellAtWork();
        return { content: [{ type: "text", text: markAnswer(persistent, isNew) }] };
      },
    },
  };
}
