import { isJsonObject } from "./parser";

/** A tool output or bash output longer than this is shortened to its head and tail. */
export const OUTPUT_CUT_BYTES = 64 * 1024;

/** Per tool: the `details` fields of its result that no card draws and that weigh most. */
const UNREAD_TOOL_DETAILS: Readonly<Record<string, readonly string[]>> = {
  // `trace`: the run's syntax tree with per-node timings: about 5 KB a command, 10 MB in a long chat's last 6,000
  // entries. `changes`: a card per file the command changed, with its whole text; omp 19.4 wrote them uncapped (one
  // test run: 1,000 files, 7 MB in one entry, a 14.6 MB window that held a cross-border link for a minute, Dec 19).
  bash: ["trace", "changes"],
  eval: ["changes"],
  // The card draws `diff` and `perFileResults`; the texts are the call's own arguments again.
  edit: ["newText", "oldText"],
  read: ["displayContent"],
};
/** An assistant message's fields for omp's next request, never shown; a refused one holds that request whole. */
const UNREAD_ASSISTANT_FIELDS = [
  "inputTransformations",
  "requestControls",
  "contextSnapshot",
  "providerPayload",
  "fallbackCreditHandle",
];

/** An assistant message without what omp keeps in it for its own next request. */
export function readOfReply(message: Record<string, unknown>): Record<string, unknown> {
  const next = { ...message };
  for (const field of UNREAD_ASSISTANT_FIELDS) delete next[field];
  if (Array.isArray(message.content))
    next.content = message.content.map((part) => {
      if (!isJsonObject(part) || part.type !== "thinking" || !("thinkingSignature" in part))
        return part;
      const { thinkingSignature: _signature, ...rest } = part;
      return rest;
    });
  return next;
}

/** Shortens one long text to its head (three quarters of `limit`) and tail, with a note of how much was left out. */
export function cutText(
  text: string,
  limit: number,
): { text: string; shownBytes: number; totalBytes: number } | undefined {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= limit) return undefined;
  const headBytes = Math.floor((limit * 3) / 4);
  const tailBytes = limit - headBytes;
  const head = bytes.subarray(0, headBytes).toString("utf8");
  const tail = bytes.subarray(bytes.length - tailBytes).toString("utf8");
  const omitted = bytes.length - limit;
  return {
    text: `${head}\n… ${omitted} bytes left out (load the full output to see them) …\n${tail}`,
    shownBytes: limit,
    totalBytes: bytes.length,
  };
}

/**
 * A tool's `details` as a window or a running job's update carries them; undefined when nothing changes. Its unread
 * fields are left out; an eval cell's `statusEvents` too (each browser step with its whole script: 488 KB a step, 3 MB in
 * one result, Nov 28); and a bash run's command cards (`toolCommands`) are kept with any text in them over the output cut
 * shortened as output is (a card's nested result held 531 KB, Dec 17).
 */
export function withoutUnreadDetails(
  toolName: string,
  details: unknown,
): Record<string, unknown> | undefined {
  if (!isJsonObject(details)) return undefined;
  const unread = UNREAD_TOOL_DETAILS[toolName] ?? [];
  let next: Record<string, unknown> | undefined;
  const edit = (): Record<string, unknown> => {
    next ??= { ...details };
    return next;
  };
  for (const field of unread) if (field in details) delete edit()[field];
  if (
    Array.isArray(details.cells) &&
    details.cells.some((cell) => isJsonObject(cell) && "statusEvents" in cell)
  ) {
    edit().cells = details.cells.map((cell) => {
      if (!isJsonObject(cell) || !("statusEvents" in cell)) return cell;
      const { statusEvents: _events, ...rest } = cell;
      return rest;
    });
  }
  if (Array.isArray(details.toolCommands)) {
    const commands = withLongTextsCut(details.toolCommands);
    if (commands !== details.toolCommands) edit().toolCommands = commands;
  }
  return next;
}

/** `value` with every text over the output cut shortened as output is; the same value when none is that long. */
function withLongTextsCut(value: unknown): unknown {
  if (typeof value === "string") return cutText(value, OUTPUT_CUT_BYTES)?.text ?? value;
  if (Array.isArray(value)) {
    const items = value.map(withLongTextsCut);
    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  if (!isJsonObject(value)) return value;
  let next: Record<string, unknown> | undefined;
  for (const [key, item] of Object.entries(value)) {
    const shown = withLongTextsCut(item);
    if (shown === item) continue;
    next ??= { ...value };
    next[key] = shown;
  }
  return next ?? value;
}
