import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort, HarnessId } from "../../core/envelope";
import { ThreadId } from "../../core/ids";
import { SessionFile } from "../A1/session-file-store";

/**
 * Persistent agents: chats of the person's whose work goes on for good. Each is a chat like any other, with its one
 * conversation and the same rights. It stands under Agents in the chat lists, whatever its folder; it is summarised when it
 * has gone quiet with much in it (`QUIET_SUMMARY_TOKENS`), and mere news of a thread does not wake it after that.
 */

/** A quiet one that holds more than this is summarised, just before its provider forgets what it has read of it. */
export const QUIET_SUMMARY_TOKENS = 150_000;

/** One of them, as the chat lists show it. */
export const PersistentChat = z.object({
  chat: ThreadId,
  /** When it became one: they stand in that order. */
  since: z.int().nonnegative(),
  /** Its row, its subagents left out; null while its first reply runs, as omp writes its file after that. */
  session: SessionFile.nullable(),
  /** Whose chat it is, once it has a row; left out for omp's. Beside the row, which an app from before reads strictly. */
  harness: HarnessId.optional(),
  /** Whether it may send a message to all (`A0.broadcasts`), in its own name: only the person allows it that. */
  toAll: z.boolean(),
  /**
   * Whether the other chats' feature requests for the app come to it (`thread_open` with `request`): one of them takes
   * them at most. Absent from a server without them.
   */
  requests: z.boolean().optional(),
});
export type PersistentChat = z.infer<typeof PersistentChat>;

export const PersistentChatsResult = z.object({ chats: z.array(PersistentChat) });
export type PersistentChatsResult = z.infer<typeof PersistentChatsResult>;

/** The persistent agents (`PersistentChatsResult`), kept current for the chat lists: a section of the status hub's `app`. */
export const PERSISTENT_CHATS_SECTION = "persistent-chats";

const capability = "host.persistent-chats";

export const PersistentChatsPort = definePort({
  name: "A0.persistentChats",
  methods: {
    list: { args: z.strictObject({}), result: PersistentChatsResult, capability },
    /** Makes a chat a persistent agent, or a normal chat again. */
    set: {
      args: z.strictObject({ chat: ThreadId, persistent: z.boolean() }),
      result: z.null(),
      capability,
    },
    /** Allows a persistent agent messages to all, or no longer; it is gone with the mark. */
    allow: {
      args: z.strictObject({ chat: ThreadId, toAll: z.boolean() }),
      result: z.null(),
      capability,
    },
    /** Has the feature requests come to a persistent agent, instead of to the one before, or to none any more. */
    takeRequests: {
      args: z.strictObject({ chat: ThreadId, requests: z.boolean() }),
      result: z.null(),
      capability,
    },
  },
  events: {
    /** One was added or taken out, or the row of one changed: `list` has them. */
    changed: { payload: z.object({ at: z.number() }), capability },
  },
});
export type PersistentChatsPort = typeof PersistentChatsPort;
export type PersistentChatsClient = PortClient<PersistentChatsPort>;
export type PersistentChatsHandlers<Context> = PortHandlers<PersistentChatsPort, Context>;
