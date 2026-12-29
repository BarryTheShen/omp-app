/**
 * What the app's cards of pi's tools read beside what pi says of them: it is told with a tool's end, and stands in the
 * result's message, which comes after.
 */
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { ToolResultMessage } from "@omp-app/contracts/chat";
import { shown } from "./forms";
import { phasesOf } from "./todos";

export type PiMessage = Extract<AgentSessionEvent, { type: "message_end" }>["message"];
type ToolEnd = Extract<AgentSessionEvent, { type: "tool_execution_end" }>;

export class Cards {
  /** By the tool's call, until its message comes. */
  readonly #read = new Map<string, object>();

  /** The result of a tool that has ended. */
  resultOf(end: ToolEnd): object {
    const read = readBeside(end);
    this.#read.set(end.toolCallId, read);
    return { ...end.result, details: { ...end.result?.details, ...read } };
  }

  /** A message as the app shows it. */
  shown<Said extends PiMessage>(message: Said): Said {
    if (message.role === "assistant" && message.stopReason === "aborted")
      return shown({ ...message, errorMessage: "Stopped" } as never);
    if (message.role !== "toolResult") return shown(message as never);
    const details = {
      ...(message.details as object | undefined),
      ...this.#read.get(message.toolCallId),
    };
    return shown({ ...message, details } as ToolResultMessage) as unknown as Said;
  }

  clear(): void {
    this.#read.clear();
  }
}

function readBeside({ toolName, result, durationMs }: ToolEnd): object {
  if (toolName === "todo") return { phases: phasesOf(result?.details?.tasks) };
  if (toolName !== "bash") return {};
  const said = result?.structuredContent as { readonly exit_code?: number } | undefined;
  return {
    ...(durationMs === undefined ? {} : { wallTimeMs: Math.round(durationMs) }),
    ...(said?.exit_code ? { exitCode: said.exit_code } : {}),
  };
}
