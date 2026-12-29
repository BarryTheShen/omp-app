import { z } from "zod";
import { definePort, HarnessId } from "../../core/envelope";

/** What the person's new chats begin as, on all of their devices. */
export const NewChats = z.object({
  /** The harness they run on (`WelcomeFrame.harnesses`), also one this server no longer has; null: omp. */
  harness: HarnessId.nullable(),
});
export type NewChats = z.infer<typeof NewChats>;

export const NewChatStore = definePort({
  name: "A1.newChatStore",
  methods: {
    read: { args: z.strictObject({}), result: NewChats, capability: "host.new-chats" },
    set: {
      args: z.strictObject({ harness: HarnessId.nullable() }),
      result: NewChats,
      capability: "host.new-chats",
    },
  },
  events: {
    /** After a change from any device. */
    changed: { payload: NewChats, capability: "host.new-chats" },
  },
});
