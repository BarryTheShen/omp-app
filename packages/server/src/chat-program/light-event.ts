import { firstLetters } from "@omp-app/contracts";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import { readOfReply, withoutUnreadDetails } from "../modules/A1/sessions/tool-details";

/** The most of a running call's output that goes out: its cards show the last 2,048 characters (`ToolView`). */
const RUNNING_CHARS = 2_100;
/** The most of any one text beside it (a background job's details). */
const DETAIL_CHARS = 4_000;
/** The most of any one argument of a running call, which came whole when the call began. */
const ARGUMENT_CHARS = 256;

/**
 * What the pages and apps read of an event, and no more. omp tells the same thing several times: a tool's result comes
 * with the call's end, with its message's start, with its message's end and once more with the turn's end, each time
 * whole, and a running call's output so far with every update. The apps read the message's end; the other copies were
 * 45 % of what a busy chat sent (4 of 8.7 MB to one page in eight minutes, 2026-12-22), and over a cross-border link
 * they held up every answer behind them.
 *
 * - `agent_end` carried every message of the run: a long run's end was a 3.9 MB frame, and a phone on a lossy link
 *   waited minutes for the small answers queued behind it (the owner's thread replies took 181 s, 2026-12-20). The apps
 *   read how the run's last reply ended (its role, `stopReason` and `errorMessage`: the inbox's "done" or "error", omp's
 *   own `#settledRunStatus` rule), so it goes out with that reply alone and without its content.
 * - `auto_compaction_end` carried the summary and what it kept (a 1 MB frame, 2026-12-20): they read only that it ended, and
 *   the server whether there is a summary now, so its `result` goes out empty.
 * - `turn_end` carried the turn's reply and all its tool results: they read nothing of it.
 * - `message_start`: only a reply's start is read (it streams from there); any other message comes whole with its end.
 * - `message_end` of a reply: what omp keeps in it for its own next request goes, as in a chat's windows. It was 56 % of a
 *   day's replies (8.7 of 15.5 MB, 2026-12-28), nearly all of it the thinking's signatures; and a reply the provider
 *   refused holds the whole request, to ask for it once more, so each refusal sent 730 KB with this and 730 KB with the
 *   run's end.
 * - `tool_execution_end`: a plan the call proposed (`propose`, also run by `bash` or `write`) and the to-do list are
 *   read of the result; its output comes with its message.
 * - `tool_execution_update`: the end of the output so far, and a background job's details without the fields no card
 *   draws: a command's trace grew to 1 MB while it ran, sent anew at each of its updates (2026-12-23).
 *
 * Any other event is as it was.
 */
export function lightEvent(event: ChatEvent): ChatEvent {
  switch (event.type) {
    case "agent_end": {
      const last = event.messages.findLast((message) => message.role === "assistant");
      return {
        ...event,
        messages: last === undefined ? [] : [{ ...ofReply(last), content: [] }],
      };
    }
    case "auto_compaction_end": {
      const { result, ...rest } = event;
      return { ...rest, result: result === undefined ? undefined : ({} as typeof result) };
    }
    case "turn_end":
      return {
        ...event,
        message: { role: event.message.role },
        toolResults: [],
      } as unknown as ChatEvent;
    case "message_start":
      return event.message.role === "assistant"
        ? event
        : ({ ...event, message: { role: event.message.role } } as unknown as ChatEvent);
    case "message_end":
      return event.message.role === "assistant"
        ? ({ ...event, message: ofReply(event.message) } as ChatEvent)
        : event.message.role === "toolResult"
          ? ofResult(event)
          : event;
    case "tool_execution_end":
      return { ...event, result: readOfResult(event.toolName, event.result) } as ChatEvent;
    case "tool_execution_update":
      return {
        ...event,
        args: heads(event.args),
        partialResult: runningResult(event.toolName, event.partialResult),
      } as ChatEvent;
    default:
      return event;
  }
}

/** A reply as the pages and apps read it. */
function ofReply<Reply extends object>(message: Reply): Reply {
  return readOfReply(message as Record<string, unknown>) as Reply;
}

/** A tool's result without what its harness keeps in it: a page of the web once more, whole. */
function ofResult(end: ChatEvent & { readonly message: object }): ChatEvent {
  const { harness, structuredContent, ...message } = end.message as {
    readonly harness?: unknown;
    readonly structuredContent?: unknown;
  };
  return (harness ?? structuredContent) === undefined ? end : ({ ...end, message } as ChatEvent);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A finished call's result as its end carries it: the plan it proposed or the to-do list, without its output. */
function readOfResult(toolName: string, result: unknown): unknown {
  const details = isRecord(result) ? result.details : undefined;
  const nothing = { content: [] };
  if (!isRecord(details)) return nothing;
  if (toolName === "todo" || toolName === "propose") return { content: [], details };
  if (toolName === "bash") {
    const runs = Array.isArray(details.toolCommands) ? details.toolCommands : [];
    const proposed = runs.filter((run) => isRecord(run) && run.tool === "propose");
    return proposed.length === 0 ? nothing : { content: [], details: { toolCommands: proposed } };
  }
  if (toolName === "write" && isRecord(details.xdev) && details.xdev.tool === "propose")
    return { content: [], details: { xdev: details.xdev } };
  return nothing;
}

/** A running call's result so far: the end of its output, and its details only while a job runs in the background. */
function runningResult(toolName: string, partial: unknown): unknown {
  if (typeof partial === "string") return tail(partial, RUNNING_CHARS);
  if (!isRecord(partial)) return partial;
  const { details, content, ...rest } = partial;
  const job = isRecord(details) && isRecord(details.async);
  return {
    ...rest,
    content: Array.isArray(content)
      ? content.map((block) =>
          isRecord(block) && typeof block.text === "string"
            ? { ...block, text: tail(block.text, job ? DETAIL_CHARS : RUNNING_CHARS) }
            : block,
        )
      : content,
    ...(job ? { details: tails(withoutUnreadDetails(toolName, details) ?? details) } : {}),
  };
}

function tail(text: string, most: number): string {
  return text.length > most ? `…${text.slice(-most)}` : text;
}

/** Every text in `value` cut to its end. */
function tails(value: unknown): unknown {
  if (typeof value === "string") return tail(value, DETAIL_CHARS);
  if (Array.isArray(value)) return value.map(tails);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, tails(each)]));
}

/** Every text in `value` cut to its start. */
function heads(value: unknown): unknown {
  if (typeof value === "string")
    return value.length > ARGUMENT_CHARS ? `${firstLetters(value, ARGUMENT_CHARS)}…` : value;
  if (Array.isArray(value)) return value.map(heads);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, heads(each)]));
}
