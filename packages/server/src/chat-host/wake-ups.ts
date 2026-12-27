/**
 * The `wake_up` tool: a chat of the person's sets the times at which it is woken. The server keeps them and rings
 * (`wake-ups/runtime.ts`); the tool passes the call on as an `app.wake_up` request.
 */
import type { TSchema } from "@oh-my-pi/pi-ai";
import type { ToolDefinition } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import { WAKE_UP_TEXT_MAX } from "@omp-app/contracts";
import { WAKE_UP_DAYS, WAKE_UP_TOOL, type WakeUpRequest } from "@omp-app/contracts/chat-host";
import type { HostRequests } from "../chat-program/requests";
import { appToolDefinition, askServer } from "./tool-definition";

const WAKE_UP_DESCRIPTION = [
  'Wakes this chat at a set time, every day or on some days, for as long as you leave it set: at that time your text comes into this chat as an `<app-notice source="wake-up">`, also when nobody has the app open, the chat rests or the server was restarted.',
  "Use it when the user wants something done again and again at a time, or you have to come back to something on a day: it comes again each week, so remove it once it came.",
  "A wake-up that fell into a time the server was off, or the chat paused, comes once afterwards and says how late it is.",
  "The user sees them (this chat's menu, Wake-ups) and can change them.",
].join(" ");

const WAKE_UP_PARAMETERS = {
  type: "object",
  properties: {
    op: {
      type: "string",
      enum: ["set", "list", "remove"],
      description:
        "set: a new one, or with `id` changes that one (only what you give); list: this chat's; remove: takes `id` away",
    },
    id: { type: "string", description: "The wake-up to change or remove, as list names it" },
    at: { type: "string", description: 'The time in that zone, 24 hours: "09:00"' },
    zone: {
      type: "string",
      description:
        'The user\'s time zone as the time zone database names it: "Asia/Shanghai". The app does not know it: ask them if you do not. It stays that zone when they travel',
    },
    days: {
      type: "array",
      items: { type: "string", enum: WAKE_UP_DAYS },
      description: "Only on these days; every day without it",
    },
    text: {
      type: "string",
      description: `What this chat does then, whole: it may have been summarised by that day. At most ${WAKE_UP_TEXT_MAX.toLocaleString("en-US")} characters`,
    },
    on: {
      type: "boolean",
      description: "false: keeps it, but it does not ring until it is on again",
    },
  },
  required: ["op"],
} as const;

/** The tool, made before the session that holds it; the chat's loop gives it the host's requests to the server. */
export class WakeUpTool {
  #requests: HostRequests | undefined;

  attach(requests: HostRequests): void {
    this.#requests = requests;
  }

  readonly definition: ToolDefinition = appToolDefinition({
    name: WAKE_UP_TOOL,
    label: "Wake-ups",
    description: WAKE_UP_DESCRIPTION,
    parameters: WAKE_UP_PARAMETERS as unknown as TSchema,
    // It writes to the app's list, never on the computer.
    approval: "read",
    // Named in the prompt, and read in full once it is wanted.
    loadMode: "discoverable",
    strict: false,
    execute: (_toolCallId, params, signal, _onUpdate, ctx) => {
      if (ctx.agent?.kind === "sub")
        throw new Error("Only the chat's own agent sets when it is woken: say it in your report.");
      // The server reads it anew, and says what is wrong with it.
      return askServer(this.#requests, "app.wake_up", params as WakeUpRequest, signal);
    },
  });
}
