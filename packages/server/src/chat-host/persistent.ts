/**
 * The `persistent_agent` tool: a chat of the person's says itself whether it is a persistent agent or a normal chat. The
 * server keeps the mark (`persistent/runtime.ts`); the tool passes the call on as an `app.persistent` request.
 */
import type { TSchema } from "@oh-my-pi/pi-ai";
import type { ToolDefinition } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import { PERSISTENT_AGENT_TOOL, type PersistentRequest } from "@omp-app/contracts/chat-host";
import type { HostRequests } from "../chat-program/requests";
import { appToolDefinition, askServer } from "./tool-definition";

const PERSISTENT_DESCRIPTION = [
  "Says what this chat is in the user's chat list: a persistent agent (it stands under Agents) or a normal chat.",
  "Switch it yourself, without asking, when it has become the other: persistent once its work goes on for good (it looks after something, or the user keeps coming back to it for weeks), normal again once that work has ended.",
  "The user sees it and can switch it back.",
  "A persistent agent has one difference: when it goes quiet with much in it, the app summarises it and leaves its last messages as they are, and plain news of a thread then waits for its next turn.",
].join(" ");

const PERSISTENT_PARAMETERS = {
  type: "object",
  properties: {
    persistent: { type: "boolean", description: "true: a persistent agent; false: a normal chat" },
  },
  required: ["persistent"],
} as const;

/** The tool, made before the session that holds it; the chat's loop gives it the host's requests to the server. */
export class PersistentAgentTool {
  #requests: HostRequests | undefined;

  attach(requests: HostRequests): void {
    this.#requests = requests;
  }

  readonly definition: ToolDefinition = appToolDefinition({
    name: PERSISTENT_AGENT_TOOL,
    label: "Persistent agent",
    description: PERSISTENT_DESCRIPTION,
    parameters: PERSISTENT_PARAMETERS as unknown as TSchema,
    // It writes to the app's list, never on the computer.
    approval: "read",
    loadMode: "essential",
    strict: false,
    execute: (_toolCallId, params, signal, _onUpdate, ctx) => {
      if (ctx.agent?.kind === "sub")
        throw new Error("Only the chat's own agent switches it: say it in your report.");
      return askServer(this.#requests, "app.persistent", params as PersistentRequest, signal);
    },
  });
}
