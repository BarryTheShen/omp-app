/**
 * The `broadcast` tool: a message to all agents and chats, in the chats of an agent the user allows it. The server looks at
 * the right again and sends it (`broadcasts/by-agent.ts`); the tool passes the call on as an `app.broadcast` request.
 */
import type { TSchema } from "@oh-my-pi/pi-ai";
import type { ToolDefinition } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import {
  AGENT_BROADCAST_HOURS_MAX,
  AGENT_BROADCASTS_A_DAY,
  BROADCAST_TEXT_MAX,
} from "@omp-app/contracts";
import { BROADCAST_TOOL, BroadcastRequest } from "@omp-app/contracts/chat-host";
import type { HostRequests } from "../chat-program/requests";
import { appToolDefinition, askServer } from "./tool-definition";
import { QUOTES } from "./work-threads";

const BROADCAST_DESCRIPTION = [
  "Sends one message to every agent, every chat of the user's, or both; the user allows you this.",
  "It wakes nobody: a chat at work reads it at its next step, any other with its next turn, and each job an agent begins while it counts reads it first.",
  "Only for what many must know now (a server that is down, a folder that moved). What one chat needs goes into its thread.",
  "They read it as your word, not the user's: what the user said goes in `quotes`.",
  `At most ${AGENT_BROADCASTS_A_DAY} in 24 hours. The user sees each one and can take it back.`,
].join(" ");

const BROADCAST_PARAMETERS = {
  type: "object",
  properties: {
    text: {
      type: "string",
      description: `What they should know, whole: they know nothing of this chat. Markdown, at most ${BROADCAST_TEXT_MAX.toLocaleString("en-US")} characters`,
    },
    to: {
      type: "string",
      enum: BroadcastRequest.shape.to.options,
      description: "The agents, the user's own chats, or all of them",
    },
    hours: {
      type: "integer",
      minimum: 1,
      maximum: AGENT_BROADCAST_HOURS_MAX,
      description: "How long it counts: past it nobody gets it any more",
    },
    quotes: QUOTES,
  },
  required: ["text", "to", "hours"],
} as const;

/** The tool, made before the session that holds it; the chat's loop gives it the host's requests to the server. */
export class BroadcastTool {
  #requests: HostRequests | undefined;

  attach(requests: HostRequests): void {
    this.#requests = requests;
  }

  readonly definition: ToolDefinition = appToolDefinition({
    name: BROADCAST_TOOL,
    label: "Message to all",
    description: BROADCAST_DESCRIPTION,
    parameters: BROADCAST_PARAMETERS as unknown as TSchema,
    // It writes to the app's chats, never on the computer.
    approval: "read",
    loadMode: "essential",
    strict: false,
    execute: (_toolCallId, params, signal, _onUpdate, ctx) => {
      if (ctx.agent?.kind === "sub")
        throw new Error("A subagent sends nothing to all: put it into your report.");
      // The server reads it anew, and says what is wrong with it.
      return askServer(this.#requests, "app.broadcast", params as BroadcastRequest, signal);
    },
  });
}
