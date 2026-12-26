/**
 * The notes an agent's jobs leave for the next one: the `agent_notes` tool, which only an agent's chat has and whose call
 * the chat's host passes on (`app.agent_notes`). The server keeps the lines and answers with the page as it is then.
 */
import { z } from "zod";

export const AGENT_NOTES_TOOL = "agent_notes";

export const AgentNotesAction = z.enum(["add", "change", "drop"]);
export type AgentNotesAction = z.infer<typeof AgentNotesAction>;

/** What the agent asked, as the host passes it on; the server checks it against the page. */
export const AgentNotesRequest = z.strictObject({
  action: AgentNotesAction,
  /** The line, for `change` and `drop`. */
  id: z.string().optional(),
  text: z.string().optional(),
});
export type AgentNotesRequest = z.infer<typeof AgentNotesRequest>;
