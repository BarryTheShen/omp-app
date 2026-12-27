import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import { toWireEvent, type WireAgentEnd } from "@oh-my-pi/pi-coding-agent/session/loop-end-wire";
import type { SessionEvent } from "@omp-app/contracts/chat";
import { withSecretPlaceholders } from "../omp-host/user-text";
import { known } from "./same-as-omp";

/**
 * An event of omp's session as the app's own, for the chat's stream (`chat-program/events.ts`).
 * - A person's message has the secret placeholders back that omp kept only in its chips (`withSecretPlaceholders`).
 * - A stopped model loop goes out as omp's wires carry it (omp 18.21 `session/loop-end-wire.ts`): the session's
 *   `agent_pause` (the run goes on) and its run-ending `agent_end` both become an `agent_end` flagged `isTerminal`,
 *   `yielded` and `awaitingAsyncWork`, the shape chat hosts on an older omp send, so the server and pages read both alike.
 * - A summary somebody asked for goes out as one omp makes by itself, which every page shows, with its Stop.
 * - Any other is as omp sent it.
 */
export function appEvent(event: AgentSessionEvent): SessionEvent {
  switch (event.type) {
    case "message_start":
    case "message_end":
      return known({ ...event, message: withSecretPlaceholders(event.message) });
    case "agent_pause":
    case "agent_end":
      return known(toWireEvent(event) as WireAgentEnd);
    case "manual_compaction_start":
      return { type: "auto_compaction_start", reason: "manual" };
    case "manual_compaction_end":
      return { type: "auto_compaction_end", result: event.result, aborted: event.aborted };
    default:
      return known(event);
  }
}
