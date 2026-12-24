import {
  ChatSessionPort,
  chatSessionEventStream,
  type SessionFilePath,
  SessionFileStore,
  type StreamKey,
  type ThreadId,
} from "@omp-app/contracts";

/** The streams of the chats' events, each with its chat's id after it. */
export const CHAT_STREAMS = `${ChatSessionPort.name}/event/`;

/** A client's call, as far as its answer's place in the line depends on it. */
export interface AskedCall {
  readonly port: string;
  readonly method: string;
  readonly args: unknown;
}

/** What a client's calls have to do with its chats' events, for the order in which they go over a full link. */
export interface AnswerOrder {
  /**
   * The chat of `chats` (by their streams) the answer to `call` is part of, whose events it must not overtake; undefined
   * for one that may go as soon as it is there.
   */
  readonly chatOf: (
    call: AskedCall,
    chats: ReadonlyMap<StreamKey, unknown>,
  ) => StreamKey | undefined;
  /** The chat `call` opens by its id. */
  readonly opens: (call: AskedCall) => StreamKey | undefined;
  /** Whether `call` reads a chat's newest entries. */
  readonly readsNewest: (call: AskedCall) => boolean;
}

/**
 * Over a full link an answer goes ahead of the chats' events (`PacedLink`), but not ahead of its own chat's: a chat's
 * view is made of both, its state and its newest entries on top of the events before them. What only adds to it (an
 * older window, one opened output) may go first, and so may everything that is not the chat's.
 */
export function chatAnswersInOrder(
  sessionFileOf: (threadId: ThreadId) => SessionFilePath | undefined,
): AnswerOrder {
  const threadOf = ({ port, args }: AskedCall): ThreadId | undefined =>
    port === ChatSessionPort.name
      ? (args as { readonly threadId?: ThreadId } | null)?.threadId
      : undefined;
  const readsNewest = ({ port, method, args }: AskedCall): boolean =>
    port === SessionFileStore.name &&
    method === "readEntryWindow" &&
    (args as { readonly before?: string }).before === undefined;
  return {
    readsNewest,
    opens: (call) => {
      const threadId = call.method === "open" ? threadOf(call) : undefined;
      return threadId === undefined ? undefined : chatSessionEventStream(threadId);
    },
    chatOf: (call, chats) => {
      const threadId = threadOf(call);
      if (threadId !== undefined) {
        const stream = chatSessionEventStream(threadId);
        return chats.has(stream) ? stream : undefined;
      }
      if (!readsNewest(call)) return undefined;
      const { sessionFile } = call.args as { readonly sessionFile?: string };
      for (const stream of chats.keys())
        if (
          stream.startsWith(CHAT_STREAMS) &&
          sessionFileOf(stream.slice(CHAT_STREAMS.length) as ThreadId) === sessionFile
        )
          return stream;
      return undefined;
    },
  };
}
