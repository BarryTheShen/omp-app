/**
 * What a chat says it is in the person's list: a persistent agent, or a normal chat. The `persistent_agent` tool, which
 * every chat of the person's has, and whose call the chat's host passes on (`app.persistent`).
 */
import { z } from "zod";

export const PERSISTENT_AGENT_TOOL = "persistent_agent";

export const PersistentRequest = z.strictObject({ persistent: z.boolean() });
export type PersistentRequest = z.infer<typeof PersistentRequest>;
