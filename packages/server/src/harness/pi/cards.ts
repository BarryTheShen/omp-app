/**
 * What the app's cards of pi's tools read beside what pi says of them: it is told with a tool's end, and stands in the
 * result's message, which comes after.
 */
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { ToolResultMessage } from "@omp-app/contracts/chat";
import { type Known, shown, shownCall } from "./forms";
import type { CameTo } from "./helper-chats";
import { rowOf, type Task } from "./jobs";
import { phasesOf } from "./todos";

export type PiMessage = Extract<AgentSessionEvent, { type: "message_end" }>["message"];
type ToolEnd = Extract<AgentSessionEvent, { type: "tool_execution_end" }>;

/** What the chat knows that a call does not say. */
export interface OfTheChat extends Known {
  /** The helpers a call has waited for. */
  readonly helpers?: (call: string) => readonly CameTo[];
}

export class Cards {
  readonly #chat: OfTheChat;
  /** By the tool's call, until its message comes. */
  readonly #read = new Map<string, object>();

  constructor(chat: OfTheChat = {}) {
    this.#chat = chat;
  }

  /** A call as the app names it. */
  call(name: string, args: unknown): ReturnType<typeof shownCall> {
    return shownCall(name, args, this.#chat);
  }

  /** The result of a tool that has ended. */
  resultOf(end: ToolEnd): object {
    const read = readBeside(end, this.#chat);
    this.#read.set(end.toolCallId, read);
    return { ...end.result, details: { ...end.result?.details, ...read } };
  }

  /** A message as the app shows it. */
  shown<Said extends PiMessage>(message: Said): Said {
    if (message.role === "assistant" && message.stopReason === "aborted")
      return shown({ ...message, errorMessage: "Stopped" } as never, this.#chat);
    if (message.role !== "toolResult") return shown(message as never, this.#chat);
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

function readBeside(
  { toolCallId, toolName, result, durationMs }: ToolEnd,
  { helpers }: OfTheChat,
): object {
  const said = result?.structuredContent;
  switch (toolName) {
    case "todo":
      return { phases: phasesOf(result?.details?.tasks) };
    case "bash": {
      const code = (said as { readonly exit_code?: number } | undefined)?.exit_code;
      return {
        ...(durationMs === undefined ? {} : { wallTimeMs: Math.round(durationMs) }),
        ...(code ? { exitCode: code } : {}),
      };
    }
    case "web_search":
      return foundOf(said as Found | undefined);
    case "subagent":
      return { results: helpers?.(toolCallId) ?? [] };
    case "bg_run":
    case "bg_status":
    case "bg_logs":
    case "bg_kill": {
      const { task, tasks = task === undefined ? [] : [task] } = (result?.details ?? {}) as {
        readonly task?: Task;
        readonly tasks?: readonly Task[];
      };
      const jobs = tasks.map((each) => {
        const { type, label, status, startTime, endTime = Date.now() } = rowOf(each);
        return { id: each.id, type, label, status, durationMs: endTime - startTime };
      });
      return toolName === "bg_run" ? { async: ofJob(tasks[0]) } : { jobs };
    }
    default:
      return {};
  }
}

const ofJob = (task: Task | undefined): object | undefined =>
  task && { state: task.status, jobId: task.id };

interface Found {
  readonly queries: readonly {
    readonly provider?: string;
    readonly results: readonly { readonly title: string; readonly url: string }[];
  }[];
}

/** What a search found, each page once. */
function foundOf(found: Found | undefined): object {
  if (found === undefined) return {};
  const provider = [...new Set(found.queries.flatMap(({ provider = [] }) => provider))].join(", ");
  const pages = found.queries.flatMap(({ results }) => results);
  const sources = [...new Map(pages.map(({ title, url }) => [url, { title, url }])).values()];
  return { response: { provider, sources } };
}
