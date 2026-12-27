import { z } from "zod";
import { SessionFilePath, ThreadId } from "../../core/ids";

/**
 * The chats whose agent has had helpers (omp's subagents) at work in the last day, for the arrow and the count on their
 * rows in the chat list: a section of the status hub's scope `app` (`host.helpers`). Who the helpers are is in each chat's
 * own section `subagents` and in `SessionFileStore.listSubagents`, read only once a row is unfolded.
 */
export const HELPERS_SECTION = "helpers";

/** How long a helper that ended still counts. */
export const HELPERS_RECENT_MS = 24 * 60 * 60 * 1000;

export const ChatHelpers = z.object({
  threadId: ThreadId,
  sessionFile: SessionFilePath,
  working: z.int().nonnegative(),
  /** Those that work and those that ended in the last day. */
  recent: z.int().positive(),
});
export type ChatHelpers = z.infer<typeof ChatHelpers>;

export const HelpersOfChats = z.array(ChatHelpers);
export type HelpersOfChats = z.infer<typeof HelpersOfChats>;
