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

/**
 * The stream an answer must not reach its client ahead of; undefined for one that may go as soon as it is there.
 * `follows` are the streams the client is subscribed to.
 */
export type AnswersAfter = (
  call: { readonly port: string; readonly method: string; readonly args: unknown },
  follows: ReadonlyMap<StreamKey, unknown>,
) => StreamKey | undefined;

/**
 * Over a full link an answer goes ahead of the chats' events (`PacedLink`), but not ahead of its own chat's: a chat's
 * view is made of both, its state and its newest entries on top of the events before them. What only adds to it (an
 * older window, one opened output) may go first, and so may everything that is not the chat's.
 */
export function chatAnswersInOrder(
  sessionFileOf: (threadId: ThreadId) => SessionFilePath | undefined,
): AnswersAfter {
  return ({ port, method, args }, follows) => {
    const named = args as { threadId?: ThreadId; sessionFile?: string; before?: string } | null;
    if (port === ChatSessionPort.name && named?.threadId !== undefined) {
      const stream = chatSessionEventStream(named.threadId);
      return follows.has(stream) ? stream : undefined;
    }
    if (port !== SessionFileStore.name || method !== "readEntryWindow") return undefined;
    if (named?.before !== undefined) return undefined;
    for (const stream of follows.keys())
      if (
        stream.startsWith(CHAT_STREAMS) &&
        sessionFileOf(stream.slice(CHAT_STREAMS.length) as ThreadId) === named?.sessionFile
      )
        return stream;
    return undefined;
  };
}
