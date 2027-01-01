import { z } from "zod";
import { definePort, HarnessId } from "../../core/envelope";
import { ThreadId } from "../../core/ids";

/**
 * Going on with a chat on another program: a new chat there begins with a summary of this one, which this one's own model
 * writes, and with its last messages. This one stays as it is and can be gone on with too: no chat is ever turned over to
 * another program itself.
 */

/** What the new chat could take along of this one, and what is at work here and stays. */
export const GoOnLook = z.object({
  /** The open Workbench threads that are this chat's. */
  threads: z.int().nonnegative(),
  /** The other chats' feature requests come to this one: that goes along with its threads. */
  requests: z.boolean(),
  /** The messages that wait here and have not gone yet. */
  messages: z.int().nonnegative(),
  /** Those it has, also the ones that are off. */
  wakeUps: z.int().nonnegative(),
  working: z.boolean(),
  /** Those in the background. */
  jobs: z.int().nonnegative(),
  /** It may message everyone: only the person gives that leave, and the new chat has it not. */
  toAll: z.boolean(),
});
export type GoOnLook = z.infer<typeof GoOnLook>;

/** One press on the button, by an id of the app's: asked again after a lost answer, it is that same press. */
export const GoOnId = z.string().min(1).max(64);
export type GoOnId = z.infer<typeof GoOnId>;

export const GoOnArgs = z.strictObject({
  id: GoOnId,
  chat: ThreadId,
  /** The new chat's program; absent: omp. */
  harness: HarnessId.optional(),
  threads: z.boolean(),
  messages: z.boolean(),
  wakeUps: z.boolean(),
});
export type GoOnArgs = z.infer<typeof GoOnArgs>;

const capability = "host.go-on";

export const GoOnPort = definePort({
  name: "A0.goOn",
  methods: {
    look: { args: z.strictObject({ chat: ThreadId }), result: GoOnLook, capability },
    /**
     * Begins the new chat; answered once it has its first message, which is minutes after the summary of a long chat was
     * asked for. It goes on though the app that asked is gone.
     */
    begin: { args: GoOnArgs, result: z.object({ chat: ThreadId }), capability },
    /** The person thought better of it. False: the new chat is there already. */
    cancel: {
      args: z.strictObject({ id: GoOnId }),
      result: z.object({ cancelled: z.boolean() }),
      capability,
    },
  },
  events: {},
});
