/**
 * An agent's message to all agents, all chats or both: the `broadcast` tool, which only the chats of an agent the user
 * allows it have (`Agent.sends`), and whose call the chat's host passes on (`app.broadcast`).
 */
import { z } from "zod";
import { AGENT_BROADCAST_HOURS_MAX, BROADCAST_TEXT_MAX } from "../ports/A0/broadcasts";

export const BROADCAST_TOOL = "broadcast";

/** What the agent asked, as the host passes it on; the server looks `quotes` up, as with the `thread_*` tools. */
export const BroadcastRequest = z.strictObject({
  text: z.string().trim().min(1).max(BROADCAST_TEXT_MAX),
  to: z.enum(["agents", "chats", "all"]),
  /** How long it counts. */
  hours: z.int().min(1).max(AGENT_BROADCAST_HOURS_MAX),
  quotes: z.unknown().optional(),
});
export type BroadcastRequest = z.infer<typeof BroadcastRequest>;
