import { z } from "zod";
import { SessionFilePath, ThreadId } from "../../core/ids";

/**
 * The chats whose agent has helpers (omp's subagents) at work now, for the arrow and the count on their rows in the chat
 * list: a section of the status hub's scope `app` (`host.helpers`). Who the helpers are is in each chat's own section
 * `subagents`; all of a chat's, those that ended too, are in its Agent Hub (`SessionFileStore.listSubagents`).
 */
export const HELPERS_SECTION = "helpers";

/** How long the server keeps what a helper came to, beside its transcript. */
export const HELPERS_RECENT_MS = 24 * 60 * 60 * 1000;

export const ChatHelpers = z.object({
  threadId: ThreadId,
  sessionFile: SessionFilePath,
  working: z.int().nonnegative(),
  /**
   * Those that work and those that ended in the last day. Only an app from before January 3, 2027 goes by it: it shows
   * both, and reads the ended ones again as this number moves against the other.
   */
  recent: z.int().positive(),
  /** When who works last changed, in ms since 1970: what an app read of them before it is out of date. */
  at: z.number().optional(),
});
export type ChatHelpers = z.infer<typeof ChatHelpers>;

export const HelpersOfChats = z.array(ChatHelpers);
export type HelpersOfChats = z.infer<typeof HelpersOfChats>;
