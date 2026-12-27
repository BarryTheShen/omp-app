/**
 * The notes an agent keeps from job to job: the `agent_notes` tool, which only an agent's chat has. The lines are the
 * server's; the tool passes the agent's call on as an `app.agent_notes` request and gives it the page as it is then.
 */
import type { TSchema } from "@oh-my-pi/pi-ai";
import type { ToolDefinition } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import { AGENT_NOTE_MAX, AGENT_NOTES_MAX } from "@omp-app/contracts";
import {
  AGENT_NOTES_TOOL,
  AgentNotesAction,
  type AgentNotesRequest,
} from "@omp-app/contracts/chat-host";
import type { HostRequests } from "../chat-program/requests";
import { appToolDefinition, askServer } from "./tool-definition";

const AGENT_NOTES_DESCRIPTION = [
  "Your notes for your next jobs, a line each: what this job learned that the next one should know. Every job begins with them.",
  'Actions: "add" (text), "change" (id, text), "drop" (id: no longer true, or of no more use).',
  `A line has at most ${AGENT_NOTE_MAX} characters, all of them together ${AGENT_NOTES_MAX.toLocaleString("en-US")}. The app writes the day and the job's thread beside each. The answer is the page as it is then.`,
].join(" ");

const AGENT_NOTES_PARAMETERS = {
  type: "object",
  properties: {
    action: { type: "string", enum: AgentNotesAction.options },
    id: { type: "string", description: "The line, for change and drop (n3)" },
    text: { type: "string", description: "What the line says, for add and change" },
  },
  required: ["action"],
} as const;

/** The agent's call as the server takes it, which checks the rest. */
function notesRequest(params: unknown): AgentNotesRequest {
  const given = (typeof params === "object" && params !== null ? params : {}) as Record<
    string,
    unknown
  >;
  const action = AgentNotesAction.safeParse(given.action);
  if (!action.success)
    throw new Error(`${AGENT_NOTES_TOOL} needs an action: ${AgentNotesAction.options.join(", ")}`);
  return {
    action: action.data,
    ...(typeof given.id === "string" ? { id: given.id } : {}),
    ...(typeof given.text === "string" ? { text: given.text } : {}),
  };
}

/** The tool, made before the session that holds it; the chat's loop gives it the host's requests to the server. */
export class AgentNotesTool {
  #requests: HostRequests | undefined;

  attach(requests: HostRequests): void {
    this.#requests = requests;
  }

  readonly definition: ToolDefinition = appToolDefinition({
    name: AGENT_NOTES_TOOL,
    label: "Notes",
    description: AGENT_NOTES_DESCRIPTION,
    parameters: AGENT_NOTES_PARAMETERS as unknown as TSchema,
    // It changes the app's page, never the computer.
    approval: "read",
    loadMode: "essential",
    strict: false,
    execute: (_toolCallId, params, signal) =>
      askServer(this.#requests, "app.agent_notes", notesRequest(params), signal),
  });
}
