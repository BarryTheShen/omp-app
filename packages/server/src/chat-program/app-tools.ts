import { agentNotesTool } from "./agent-notes";
import type { AppTool, ServerLine } from "./app-tool";
import { broadcastTool } from "./broadcast";
import { persistentAgentTool } from "./persistent";
import { sharedTodosTool } from "./shared-todos";
import type { HarnessTraits } from "./traits";
import { wakeUpTool } from "./wake-ups";
import { workThreadTools } from "./work-threads";

/**
 * The app's own tools of one chat, for its harness to give its agent beside its own: the to-do list the chat shares with
 * the person and the other chats, Workbench's threads, where it asks the person too, what a chat says of itself, and when
 * it is woken. `job`: of an agent's chat, which has its notes instead, and messages to all where the user allows it those.
 */
export function appTools(
  server: ServerLine,
  traits: HarnessTraits,
  job?: { readonly sendsToAll: boolean },
): readonly AppTool[] {
  return [
    sharedTodosTool(server, traits),
    ...workThreadTools(server, traits),
    ...(job === undefined
      ? [broadcastTool(server, "own"), persistentAgentTool(server, traits), wakeUpTool(server)]
      : [agentNotesTool(server), ...(job.sendsToAll ? [broadcastTool(server, "job")] : [])]),
  ];
}
