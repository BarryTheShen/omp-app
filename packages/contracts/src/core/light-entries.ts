/**
 * A chat's entries as its closed rows show them (`SessionEntryWindowArgs.light`): replies and the person's messages
 * whole, and of each tool step only what its one line says. Commands, outputs, thinking and omp's bookkeeping were 98 %
 * of a long chat's history (49 KB of replies in 4 MB of windows, 2026-12-22), which a reader scrolling up over a slow
 * link waited for without seeing any of it. What is left out is marked where it was (`argsCut`, `outputCut`,
 * `thinkingCut`, `contentCut`), and an opened step, thinking block or notice reads its whole entry (`readEntryOutput`).
 */

import { splitAppNotice, withAppNotice } from "./app-notice";

type Json = Record<string, unknown>;

/** The longest text kept of a step's arguments and details: its line shows at most 120 characters of one. */
const LINE_CHARS = 120;
/** A path or an address is told by its end, and a search's pattern shows as far as the line is wide: whole up to this. */
const LONG_KEYS: ReadonlySet<string> = new Set([
  "path",
  "file_path",
  "file",
  "url",
  "program",
  "pattern",
]);
const LONG_CHARS = 1_000;
/** Of a list past its first items a line shows the number only ("5 tasks", "+3 more"): they stay, cut to a stub. */
const FIRST_ITEMS = 3;
const STUB_CHARS = 16;
const MOST_ITEMS = 200;
/** Deeper than any line reads. */
const MOST_DEPTH = 6;
/** A notice folds to its first line (`noticeStart`); one shorter than this may show whole, and stays whole. */
const NOTICE_CHARS = 600;

/** What rows read of a reply beside its parts; the rest is bookkeeping (the Usage panel reads omp's own statistics). */
const REPLY_FIELDS = ["role", "timestamp", "stopReason", "errorMessage", "errorId"];
/** What a step reads of its result beside its output and details. */
const RESULT_FIELDS = ["role", "toolCallId", "toolName", "timestamp"];

/**
 * What each tool's closed line reads of its result's `details` (the web's `Summary` of that tool, the plan card for
 * `propose` run in a command); the ones not named keep every short value.
 */
const LINE_DETAILS: Readonly<Record<string, readonly string[]>> = {
  bash: ["toolCommands"],
  read: [],
  write: ["xdev"],
  edit: ["diff"],
  apply_patch: ["diff"],
  glob: [],
  grep: [],
  find: [],
  todo: [],
  task: [],
  wait: ["waited"],
  web_search: [],
};
/** Tools whose line needs their whole arguments: a question's form gives its first heading and its number of fields. */
const WHOLE_ARGUMENTS: ReadonlySet<string> = new Set(["ask"]);
/** Tools whose line reads the first words of their output ("Found 4 relevant memories"). */
const FIRST_WORDS: ReadonlySet<string> = new Set(["recall"]);

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `text` cut to `limit` characters, never in the middle of a surrogate pair. */
function start(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const last = text.charCodeAt(limit - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit);
}

/**
 * `value` with its texts cut to `limit` characters and those of a list past its first items to `rest`; the same value
 * when nothing is cut.
 */
function lineValue(value: unknown, limit = LINE_CHARS, rest = STUB_CHARS, depth = 0): unknown {
  if (typeof value === "string") return start(value, limit);
  if (value === null || typeof value !== "object") return value;
  if (depth >= MOST_DEPTH) return Array.isArray(value) ? [] : {};
  if (Array.isArray(value)) {
    const items = value
      .slice(0, MOST_ITEMS)
      .map((item, index) => lineValue(item, index < FIRST_ITEMS ? limit : rest, rest, depth + 1));
    return items.length === value.length && items.every((item, index) => item === value[index])
      ? value
      : items;
  }
  let next: Json | undefined;
  for (const [key, item] of Object.entries(value)) {
    const longest = LONG_KEYS.has(key) && limit !== STUB_CHARS ? LONG_CHARS : limit;
    const shown = lineValue(item, longest, rest, depth + 1);
    if (shown === item) continue;
    next ??= { ...value };
    next[key] = shown;
  }
  return next ?? value;
}

/** The lines of a patch its card counts files and changes by (`edit.tsx`): file headers and each change's first line. */
const PATCH_HEAD =
  /^(?:\[.+\]\s*|\*{3} (?:Update|Add|Delete) File:.*|@{2}:open .*|@{2}:(?:repn?|before|after)\s*|(?:replace|insert|delete)\b.*)$/;

function patchHeads(patch: string): string {
  const heads = patch
    .split("\n")
    .filter((line) => PATCH_HEAD.test(line))
    .slice(0, MOST_ITEMS)
    .map((line) => start(line, LONG_CHARS));
  return heads.length === 0 ? start(patch, LINE_CHARS) : heads.join("\n");
}

/** A call's arguments as its line shows them; the same object when nothing is cut. */
function lineArguments(tool: string, args: unknown): unknown {
  if (!isObject(args) || WHOLE_ARGUMENTS.has(tool)) return args;
  const shown = lineValue(args) as Json;
  if (shown === args) return args;
  if (tool === "edit" || tool === "apply_patch") {
    const patches = ["input", "_input"].filter((key) => typeof args[key] === "string");
    return {
      ...shown,
      ...Object.fromEntries(patches.map((key) => [key, patchHeads(args[key] as string)])),
    };
  }
  // The line says how many lines were written.
  if (tool === "write" && typeof args.content === "string" && shown.content !== args.content)
    return { ...shown, contentLines: args.content.split("\n").length };
  return shown;
}

/** The lines a diff adds and removes, which an edit's line shows in its place. */
export function diffStats(diff: string): { readonly added: number; readonly removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+")) added += 1;
    else if (line.startsWith("-")) removed += 1;
  }
  return { added, removed };
}

function lineDetails(tool: string, details: Json): Json {
  const read = LINE_DETAILS[tool];
  const kept: Json = {};
  let cut = false;
  for (const [key, value] of Object.entries(details)) {
    if (read !== undefined && !read.includes(key)) cut = true;
    else if (key === "diff" && typeof value === "string") {
      kept.diffStats = diffStats(value);
      cut = true;
    } else {
      // Every command a `bash` call ran has a card of its own under it, the fourth as the first.
      kept[key] = lineValue(value, LINE_CHARS, LINE_CHARS);
      if (kept[key] !== value) cut = true;
    }
  }
  return cut ? kept : details;
}

/** `value` with only these of its fields, those it has. */
function only(value: Json, fields: readonly string[]): Json {
  return Object.fromEntries(
    fields.flatMap((field) => (value[field] === undefined ? [] : [[field, value[field]]])),
  );
}

function lightReply(message: Json): Json {
  const { content } = message;
  if (!Array.isArray(content)) return { ...only(message, REPLY_FIELDS), content };
  return {
    ...only(message, REPLY_FIELDS),
    content: content.map((part, index) => {
      if (!isObject(part)) return part;
      // Its place goes with it: a reply drawn in several rows has only some of its parts in each.
      if (part.type === "thinking" && typeof part.thinking === "string" && part.thinking !== "")
        return { type: "thinking", thinking: "", thinkingCut: true, part: index };
      if (part.type === "redactedThinking") return { type: "redactedThinking" };
      if (part.type !== "toolCall" || typeof part.name !== "string") return part;
      // `harness`: the call as another harness than omp made it, for that alone.
      const { harness: _harness, ...call } = part;
      const args = lineArguments(part.name, part.arguments);
      return args === part.arguments ? call : { ...call, arguments: args, argsCut: true };
    }),
  };
}

function lightResult(message: Json): Json {
  const tool = typeof message.toolName === "string" ? message.toolName : "";
  const content = Array.isArray(message.content) ? message.content : [];
  const first = FIRST_WORDS.has(tool)
    ? content.find((part) => isObject(part) && typeof part.text === "string")
    : undefined;
  const details = isObject(message.details) ? lineDetails(tool, message.details) : undefined;
  return {
    ...only(message, RESULT_FIELDS),
    ...(message.isError === true ? { isError: true } : {}),
    content: isObject(first) ? [{ type: "text", text: start(String(first.text), LINE_CHARS) }] : [],
    ...(details === undefined || Object.keys(details).length === 0 ? {} : { details }),
    ...(content.length > 0 || details !== message.details ? { outputCut: true } : {}),
  };
}

/** The start of a notice's text. One of the app's stays in its block, without which no app could read what it is. */
function noticeStart(text: string): string {
  if (text.length <= NOTICE_CHARS) return text;
  const notice = splitAppNotice(text);
  return notice === null
    ? start(text, NOTICE_CHARS)
    : withAppNotice(notice.source, start(notice.text.trim(), NOTICE_CHARS));
}

/** One of omp's notices (`custom_message`, a `custom` message) with a long text cut to the line it folds to. */
function lightNotice({ harness: _harness, ...notice }: Json): Json {
  const { content, details } = notice;
  const cutText = (part: unknown): unknown => {
    if (!isObject(part) || typeof part.text !== "string") return part;
    const text = noticeStart(part.text);
    return text === part.text ? part : { ...part, text };
  };
  const said =
    typeof content === "string"
      ? noticeStart(content)
      : Array.isArray(content)
        ? content.map(cutText)
        : content;
  const whole = Array.isArray(content)
    ? content.every((part, index) => part === (said as unknown[])[index])
    : said === content;
  const kept = lineValue(details, NOTICE_CHARS, NOTICE_CHARS);
  if (whole && kept === details) return notice;
  return {
    ...notice,
    content: said,
    ...(details === undefined ? {} : { details: kept }),
    contentCut: true,
  };
}

/** The roles of a message a row shows, or whose step does (a tool's result); `custom` when omp says to show it. */
const SHOWN_ROLES: ReadonlySet<unknown> = new Set([
  "user",
  "assistant",
  "toolResult",
  "bashExecution",
  "pythonExecution",
]);

/**
 * Whether no row and no step shows any of an entry (`drawn` in `apps/ui/src/chat/rows.ts`, beside tool results, which
 * their call's step shows): omp's records, what it tells the model, and the notices it does not show.
 */
export function undrawnEntry(entry: Json): boolean {
  switch (entry.type) {
    case "message": {
      const message = entry.message;
      if (!isObject(message)) return true;
      return message.role === "custom" ? message.display !== true : !SHOWN_ROLES.has(message.role);
    }
    case "custom_message":
      return entry.display !== true && entry.customType !== "collab-prompt";
    case "compaction":
    case "branch_summary":
    case "model_change":
    case "thinking_level_change":
      return false;
    default:
      return true;
  }
}

/**
 * Whether a reply's row reads when it ended: one that says something beside its steps and thinking shows it, and of one
 * that failed or was stopped the clock of a try after it goes by that.
 */
function tellsItsEnd(message: Json): boolean {
  if (message.stopReason === "error" || message.stopReason === "aborted") return true;
  return (
    Array.isArray(message.content) &&
    message.content.some(
      (part) => isObject(part) && part.type === "text" && String(part.text).trim() !== "",
    )
  );
}

/** An entry as its closed rows show it. A person's message, and a `!` or `$` run (shown open), stay as they came. */
export function lightEntry(entry: Json): Json {
  // No row reads an entry's parent (a window is one branch already) or the omp version that wrote it.
  const { parentId: _parent, runtime: _runtime, ...row } = entry;
  // A summary shows as a divider with its start as the tip.
  if (entry.type === "compaction" || entry.type === "branch_summary") {
    for (const key of ["summary", "shortSummary"])
      if (typeof row[key] === "string") row[key] = start(row[key] as string, NOTICE_CHARS);
    return row;
  }
  if (entry.type === "custom_message") return lightNotice(row);
  const message = entry.message;
  if (entry.type !== "message" || !isObject(message)) return row;
  switch (message.role) {
    case "assistant":
      return {
        ...only(entry, tellsItsEnd(message) ? ["type", "id", "timestamp"] : ["type", "id"]),
        message: lightReply(message),
      };
    case "toolResult":
      return { ...only(entry, ["type", "id"]), message: lightResult(message) };
    case "custom":
      return { ...row, message: lightNotice(message) };
    default:
      return row;
  }
}
