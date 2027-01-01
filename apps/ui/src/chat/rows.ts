import type {
  AssistantMessage,
  ChatMessage,
  SessionEntry,
  ToolResultMessage,
} from "@omp-app/contracts/chat";
import { noModelOf, signedOutOf } from "@omp-app/contracts/chat-host";
import { silentAbort } from "../vendor/collab-web/lib/abort";
import { thinkingKey } from "../vendor/collab-web/lib/fold";
import type { ActiveTool } from "../vendor/collab-web/lib/types";
import { partOf, type ThinkingFrom, thinkingFrom } from "../vendor/collab-web/lib/whole";
import { failureWords } from "./failureWords";
import type { ChatNotice, ChatSnapshot } from "./store";

/** A `!` (bash) or `$` (Python) run: the command, what it printed and how it ended; `running` while omp runs it. */
export interface ShellRunView {
  readonly method: "bash" | "python";
  readonly input: string;
  readonly output: string;
  readonly exitCode: number | undefined;
  readonly cancelled: boolean;
  readonly truncated: boolean;
  readonly excludeFromContext: boolean;
  readonly running: boolean;
  /** A saved run whose output the window brought cut (`outputCut`): its entry, from which the whole output is read. */
  readonly cutEntry?: string;
}

/**
 * One item of the transcript list: an entry collab-web draws, a failed request, the reply being written, running tools,
 * or "thinking…".
 */
export type TranscriptRow =
  | { readonly kind: "entry"; readonly key: string; readonly entry: SessionEntry }
  | {
      readonly kind: "failure";
      readonly key: string;
      readonly error: string;
      /** The chat's last word: nothing was said or started after it, so it can be retried. */
      readonly latest: boolean;
      /** How many times it failed so, one try after the other (`foldTries`). */
      readonly tries: number;
    }
  | {
      readonly kind: "stream";
      readonly key: string;
      readonly message: AssistantMessage;
      readonly pending: boolean;
    }
  | {
      readonly kind: "tools";
      readonly key: string;
      readonly tools: readonly ActiveTool[];
      readonly first: boolean;
    }
  /** `said`: more than that omp works: a message still on its way, a Stop omp has not followed yet. */
  | {
      readonly kind: "working";
      readonly key: string;
      readonly said: string | null;
      /** The calls of the reply that just ended are about to run. */
      readonly starts: boolean;
    }
  | { readonly kind: "shell"; readonly key: string; readonly run: ShellRunView }
  | { readonly kind: "notice"; readonly key: string; readonly notice: ChatNotice }
  | {
      readonly kind: "toolgroup";
      readonly key: string;
      readonly items: readonly GroupItem[];
      /** omp works on after the group's last call, nothing else showing it: the group's head says so. */
      readonly busy?: true;
    };

/** One thing a group of tool calls holds, in order: a call, the thinking between calls, or a line leading into one. */
export type GroupItem =
  | {
      readonly kind: "call";
      readonly id: string;
      readonly name: string;
      readonly intent?: string;
      readonly args: unknown;
      /** Its long arguments came cut (`lightEntry`): an opened card reads them whole. */
      readonly argsCut?: true;
      /** From a reply still being written: the call runs until its result comes. */
      readonly pending: boolean;
    }
  | {
      readonly kind: "thinking";
      readonly key: string;
      readonly text: string;
      readonly redacted: boolean;
      /** It came cut: where the whole of it is. */
      readonly cutFrom?: ThinkingFrom;
    }
  /** A one-line lead-in the model wrote before a call ("Checking the queue:"); the group's title while it is the last. */
  | { readonly kind: "lead"; readonly key: string; readonly text: string };

/** The longest one-line text that reads as leading into the next call. */
const LEAD_IN_MAX = 200;

/** A one-line text ending in a colon, short: what the model says it does next, not an answer or a finding. */
export function isLeadIn(text: string): boolean {
  const line = text.trim();
  return line.length > 0 && line.length < LEAD_IN_MAX && line.endsWith(":") && !line.includes("\n");
}

/**
 * A lead-in as a group's title: plain words. The line keeps its Markdown where it is drawn in the group; the title is
 * one line of text, so `**7.341**` reads 7.341 there, not with its stars. Code marks go, a link keeps its words, and a
 * star or underscore inside a word (`snake_case`, `2*3*4`) stays.
 */
export function leadTitle(text: string): string {
  return text
    .trim()
    .replace(/:$/, "")
    .replace(/!?\[([^\]\n]*)\]\([^)\s]*\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])/g, "$1")
    .replace(/(?<!\w)_(?=\S)(.+?)(?<=\S)_(?!\w)/g, "$1")
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "$1")
    .replaceAll("`", "");
}

/** "bash 3 · read 2 · edit 1": a group's calls by tool, most used first (its title without a lead-in or a running call). */
export function countsByTool(names: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => (count === 1 ? name : `${name} ${count}`))
    .join(" · ");
}

/** A `!` or `$` run omp saved in the session (its `bashExecution` and `pythonExecution` messages). */
function savedShellRun(entry: SessionEntry): ShellRunView | null {
  if (entry.type !== "message") return null;
  const message = entry.message as unknown as Record<string, unknown> & { readonly role: string };
  if (message.role !== "bashExecution" && message.role !== "pythonExecution") return null;
  const input = message.role === "bashExecution" ? message.command : message.code;
  return {
    method: message.role === "bashExecution" ? "bash" : "python",
    input: typeof input === "string" ? input : "",
    output: typeof message.output === "string" ? message.output : "",
    exitCode: typeof message.exitCode === "number" ? message.exitCode : undefined,
    cancelled: message.cancelled === true,
    truncated: message.truncated === true,
    excludeFromContext: message.excludeFromContext === true,
    running: false,
    ...("outputCut" in message ? { cutEntry: entry.id } : {}),
  };
}

/** Whether a reply holds nothing to read: one that failed before its first word comes with an empty text in it. */
const saidNothing = ({ content }: AssistantMessage): boolean =>
  content.every((block) => block.type === "text" && block.text.trim() === "");

/** A reply that ended in an error, with what omp said about it. */
function failure(entry: SessionEntry): { readonly error: string; readonly empty: boolean } | null {
  if (entry.type !== "message" || entry.message.role !== "assistant") return null;
  const message = entry.message as AssistantMessage;
  if (message.stopReason !== "error") return null;
  return {
    error: failureWords(message) || "The request failed.",
    empty: saidNothing(message),
  };
}

/**
 * What Retry sends, omp's own command: it stands at the chat's end until its turn is over, and no file has it. The reply
 * that is written again says it all. Drawn, it was a message nobody wrote, and what was under it moved up as it went.
 */
export const isRetry = (text: string): boolean => /^\/retry(?:\s|$)/.test(text);

/** Whether collab-web's `EntryRow` draws anything for the entry: tool results show inside their call's card. */
export function drawn(entry: SessionEntry): boolean {
  switch (entry.type) {
    case "message": {
      // A failed reply with nothing in it is only its failure row.
      if (failure(entry)?.empty === true) return false;
      // `custom` is omp's own message kind (a background job's notice), live before the file holds it.
      const role: string = entry.message.role;
      if (role === "custom") return (entry.message as { display?: unknown }).display === true;
      // A reply omp stopped itself before it said anything (a plan's review) has nothing to draw.
      if (role === "assistant") {
        const reply = entry.message as AssistantMessage;
        return !saidNothing(reply) || !silentAbort(reply);
      }
      const { content } = entry.message as { readonly content?: unknown };
      return role === "user" && !(typeof content === "string" && isRetry(content));
    }
    case "custom_message":
      return entry.customType === "collab-prompt" || entry.display === true;
    case "compaction":
    case "branch_summary":
    case "model_change":
    case "thinking_level_change":
      return true;
    default:
      return false;
  }
}

/**
 * A key that stays the same when a message first shown from the live stream is read back from the file under omp's
 * own entry id: the message's role and time.
 */
export function entryKey(entry: SessionEntry): string {
  return keyOfEntry(entry) ?? entry.id;
}

/**
 * The key of an entry's message, null for one that holds none. The file has a notice (`custom`) as an entry of its own
 * kind, where omp keeps its message's time.
 */
export function keyOfEntry(entry: SessionEntry): string | null {
  if (entry.type === "message") return keyOfMessage(entry.message);
  return entry.type === "custom_message"
    ? keyOfMessage({ ...entry, role: "custom", timestamp: Date.parse(entry.timestamp) })
    : null;
}

/**
 * Where the row of a kept key is; -1 for none. An app from before keyed a notice by its entry's id: a chat left with one at
 * the top read older messages for it, and opened at its end.
 */
export const rowAt = (rows: readonly TranscriptRow[], key: unknown): number =>
  rows.findIndex((row) => row.key === key || (row.kind === "entry" && row.entry.id === key));

/**
 * A message's role and time: its entry's key, which the reply being written has before it is one. A tool's result goes by
 * its call: of two that ended in the same millisecond one was taken for the other, and its step showed no output until the
 * whole turn was over (1 of 90 in the owner's chats, 2026-12-24). What the app left in the chat goes by the id it gave it.
 */
export function keyOfMessage(message: unknown): string | null {
  const { role, timestamp, toolCallId, customType, details } = message as {
    readonly role: string;
    readonly timestamp?: number;
    readonly toolCallId?: string;
    readonly customType?: string;
    readonly details?: { readonly id?: string };
  };
  const id = toolCallId ?? (customType === "app-notice" ? details?.id : undefined) ?? timestamp;
  return id === undefined ? null : `m:${role}:${id}`;
}

type Choice = Extract<SessionEntry, { type: "model_change" | "thinking_level_change" }>;

/** Whether the entry says that the chat goes on with another model or thinking level. */
export const isChoice = (entry: SessionEntry): entry is Choice =>
  entry.type === "model_change" || entry.type === "thinking_level_change";

/**
 * Whether the message stood on the screen when the choice was made, though the file has it after the choice: a reply is
 * written there once it is whole, and the message for which omp picked the level itself (`auto`) once that is done. A
 * message that waited for its turn has the time it was sent, and comes in below.
 */
function stoodBefore(message: ChatMessage, choice: Choice): boolean {
  const begun = message.timestamp;
  if (begun === undefined || begun >= Date.parse(choice.timestamp)) return false;
  return (
    message.role === "assistant" ||
    (message.role === "user" && "configured" in choice && choice.configured === "auto")
  );
}

/** The place of a notice that came before anything was said (`ChatNotice.after`): ahead of the first entry. */
export const FIRST = "";

/** The notices by the entry each came after. */
export type NoticePlaces = ReadonlyMap<string, readonly ChatNotice[]>;

export function noticePlaces(notices: readonly ChatNotice[]): NoticePlaces {
  const places = new Map<string, ChatNotice[]>();
  for (const notice of notices)
    if (notice.after !== null)
      places.set(notice.after, [...(places.get(notice.after) ?? []), notice]);
  return places;
}

/** What a background job reported, as its call's result, made once: its card is drawn again only when it says more. */
const REPORTED = new WeakMap<
  object,
  { readonly of: ToolResultMessage; readonly result: ToolResultMessage }
>();

/**
 * The results of tool calls, by call id: each card shows its call's result, or, for a command its call left running in
 * the background, what the job reported last (`jobs`, #2800), so the card fills and settles with the job.
 */
export function toolResults(
  entries: readonly SessionEntry[],
  jobs: ReadonlyMap<string, unknown> = new Map(),
): ReadonlyMap<string, ToolResultMessage> {
  const results = new Map<string, ToolResultMessage>();
  for (const entry of entries) {
    if (entry.type === "message" && entry.message.role === "toolResult") {
      results.set(entry.message.toolCallId, entry.message);
    }
  }
  for (const [id, frame] of jobs) {
    const result = results.get(id);
    const report = frame as { readonly content?: unknown; readonly details?: unknown };
    if (result === undefined || !Array.isArray(report.content)) continue;
    const known = REPORTED.get(report);
    if (known?.of === result) {
      results.set(id, known.result);
      continue;
    }
    // What the job reported is whole: nothing of the file's own answer to the call ("runs in the background") is read.
    const {
      outputCut: _output,
      detailsCut: _details,
      ...call
    } = result as ToolResultMessage & {
      readonly outputCut?: unknown;
      readonly detailsCut?: unknown;
    };
    const made: ToolResultMessage = {
      ...call,
      content: report.content as ToolResultMessage["content"],
      details: report.details,
    };
    REPORTED.set(report, { of: result, result: made });
    results.set(id, made);
  }
  return results;
}

/** What a transcript's rows are made of. */
export type RowSource = Pick<
  ChatSnapshot,
  "entries" | "stream" | "streamDone" | "activeTools" | "working" | "shell" | "notices" | "hasOlder"
> &
  Partial<Pick<ChatSnapshot, "activity" | "phase" | "failing">>;
export type FailureRow = Extract<TranscriptRow, { kind: "failure" }>;

/**
 * The rows of a session's entries, worked out entry by entry, so a chat that goes on adds to what it had
 * (`TranscriptRows`).
 */
export class EntryRows {
  readonly rows: TranscriptRow[] = [];
  /** The entries ahead of these, worked out already. */
  readonly #before: EntryRows | null;
  readonly #seen = new Map<string, number>();
  readonly #calls = new Set<string>();
  /** The entries' keys, and the notices that stand among their rows. */
  readonly #keys = new Set<string>();
  readonly #notices = new Set<ChatNotice>();
  // The model and thinking level a chat starts with are its settings, not changes: drawn from its first message on.
  #started: boolean;
  /** The choices no row has yet: what the next message is says whether they stand above it. */
  #held: readonly Choice[];
  /** Undefined while these entries say nothing of it. */
  #failure: FailureRow | null | undefined;

  /** `from`: the rows of the entries ahead of these, or whether older ones are left to read. */
  constructor(from: EntryRows | boolean) {
    this.#before = typeof from === "boolean" ? null : from;
    this.#started = typeof from === "boolean" ? from : from.#started;
    this.#held = typeof from === "boolean" ? [] : from.#held;
  }

  /** The last failure row, while no message has come after it. */
  get lastFailure(): FailureRow | null {
    return this.#failure === undefined ? (this.#before?.lastFailure ?? null) : this.#failure;
  }

  /** Whether one of the replies so far holds this tool call. */
  holds(callId: string): boolean {
    return this.#calls.has(callId) || this.#before?.holds(callId) === true;
  }

  /** Whether the entry of this key is one of them. */
  has(key: string): boolean {
    return this.#keys.has(key) || this.#before?.has(key) === true;
  }

  /** Whether the notice stands after one of the entries. */
  places(notice: ChatNotice): boolean {
    return this.#notices.has(notice) || this.#before?.places(notice) === true;
  }

  /** Whether these rows hold what they would with `notices`: none of theirs is gone, and none of those is missing. */
  fits(notices: readonly ChatNotice[]): boolean {
    const missing = ({ after }: ChatNotice): boolean =>
      after !== null && (this.#keys.has(after) || (after === FIRST && this.#keys.size > 0));
    return (
      notices.every((notice) => this.#notices.has(notice) || !missing(notice)) &&
      [...this.#notices].every((notice) => notices.includes(notice))
    );
  }

  #timesSeen(key: string): number {
    const before = this.#before === null ? 0 : this.#before.#timesSeen(key);
    return this.#seen.get(key) ?? before;
  }

  /** The next entry, and what came after it of `notices`. */
  add(entry: SessionEntry, notices: NoticePlaces): void {
    const before = this.#before === null ? 0 : this.#before.#keys.size;
    if (before + this.#keys.size === 0) this.#place(notices.get(FIRST));
    if (isChoice(entry)) {
      if (this.#started) this.#held = [...this.#held, entry];
      else {
        // No row for it, but what came after it stands here.
        const key = entryKey(entry);
        this.#keys.add(key);
        this.#place(notices.get(key));
      }
      return;
    }
    const held = this.#held;
    this.#held =
      entry.type === "message" ? held.filter((choice) => stoodBefore(entry.message, choice)) : [];
    for (const choice of held) if (!this.#held.includes(choice)) this.#put(choice, notices);
    this.#put(entry, notices);
  }

  /** The rows of the choices that stand after all entries so far, those made while `stream` was written last. */
  choices(stream: AssistantMessage | null): {
    readonly above: readonly TranscriptRow[];
    readonly below: readonly TranscriptRow[];
  } {
    const rowOf = (entry: Choice): TranscriptRow => ({
      kind: "entry",
      key: entryKey(entry),
      entry,
    });
    const isBelow = (choice: Choice): boolean => stream !== null && stoodBefore(stream, choice);
    return {
      above: this.#held.filter((choice) => !isBelow(choice)).map(rowOf),
      below: this.#held.filter(isBelow).map(rowOf),
    };
  }

  #put(entry: SessionEntry, notices: NoticePlaces): void {
    this.#draw(entry);
    const key = entryKey(entry);
    this.#keys.add(key);
    this.#place(notices.get(key));
  }

  #place(notices: readonly ChatNotice[] = []): void {
    for (const notice of notices) {
      if (this.places(notice)) continue;
      this.#notices.add(notice);
      this.rows.push({ kind: "notice", key: `notice:${notice.id}`, notice });
    }
  }

  #draw(entry: SessionEntry): void {
    if (entry.type === "message") this.#started = true;
    if (entry.type === "message" && entry.message.role === "assistant") {
      for (const block of entry.message.content)
        if (block.type === "toolCall") this.#calls.add(block.id);
    }
    const failed = failure(entry);
    // A message after a failure, or a reply that went through, means the failure is no longer the last word.
    const role = entry.type === "message" ? entry.message.role : null;
    if (role === "user" || (role === "assistant" && failed === null)) this.#failure = null;
    const base = entryKey(entry);
    const run = savedShellRun(entry);
    if (run !== null) {
      this.rows.push({ kind: "shell", key: base, run });
      return;
    }
    if (drawn(entry)) {
      const count = this.#timesSeen(base);
      this.#seen.set(base, count + 1);
      this.rows.push({ kind: "entry", key: count === 0 ? base : `${base}#${count}`, entry });
    }
    if (failed !== null) {
      this.#failure = {
        kind: "failure",
        key: `${base}:failure`,
        error: failed.error,
        latest: false,
        tries: 1,
      };
      this.rows.push(this.#failure);
    }
  }
}

/**
 * The rows after the saved ones: the reply being written, the tools running, "thinking…", a `!` run, the notices that
 * stand after none of them.
 */
export function liveRows(source: RowSource, saved: EntryRows): TranscriptRow[] {
  const choices = saved.choices(source.stream);
  const rows: TranscriptRow[] = [...choices.above];
  // A reply that has only begun draws nothing: "thinking…" stands until its first words, or neither would show.
  const stream = source.stream === null || !hasWords(source.stream) ? null : source.stream;
  if (stream !== null) {
    // The key its entry will have: once it is written the row goes on as it stands. Under a key of its own the whole
    // reply was made again as it ended, its pictures and figures with it.
    const key = keyOfMessage(stream);
    rows.push({
      kind: "stream",
      key: key === null || saved.has(key) ? `live:stream:${stream.timestamp}` : key,
      message: stream,
      pending: !source.streamDone,
    });
  }
  const tools = [...source.activeTools.values()].filter(
    (tool) =>
      !saved.holds(tool.toolCallId) &&
      !(
        stream?.content.some(
          (block) => block.type === "toolCall" && block.id === tool.toolCallId,
        ) ?? false
      ),
  );
  if (tools.length > 0)
    rows.push({
      kind: "tools",
      key: `live:tools:${tools[0]?.toolCallId ?? ""}`,
      tools,
      first: stream === null,
    });
  // A reply from before the chat was opened again stands still until the server is there: it is not the end of it.
  const still = stream === null || source.phase === "connecting";
  if (source.working && still && source.activeTools.size === 0 && !replyOver(source)) {
    const label = source.activity?.label;
    rows.push({
      kind: "working",
      key: "live:working",
      said: label === "Sending" || label === "Stopping" ? `${label}…` : null,
      starts: lastStop(source) === "toolUse",
    });
  }
  rows.push(...choices.below);
  if (source.shell !== null) {
    rows.push({
      kind: "shell",
      key: "live:shell",
      run: {
        method: source.shell.method,
        input: source.shell.input,
        output: "",
        exitCode: undefined,
        cancelled: false,
        truncated: false,
        excludeFromContext: source.shell.excludeFromContext,
        running: true,
      },
    });
  }
  for (const notice of source.notices)
    if (!saved.places(notice)) rows.push({ kind: "notice", key: `notice:${notice.id}`, notice });
  return rows;
}

const hasWords = (message: AssistantMessage): boolean =>
  message.content.some((block) => {
    if (block.type === "text") return /\S/.test(block.text);
    return block.type !== "thinking" || /\S/.test(block.thinking);
  });

/**
 * Whether the chat's last word is a reply that ended, or was stopped: omp says a moment later that it rests, and
 * "thinking…" flashed under the reply until then. One that calls tools goes on; one that failed may be tried again, which
 * is told right after it.
 */
function replyOver(source: RowSource): boolean {
  const reason = lastStop(source);
  return (
    reason === "stop" || reason === "length" || reason === "aborted" || source.failing === true
  );
}

/** Why the reply that is the chat's last word ended; undefined when something else is. */
function lastStop({ entries }: RowSource): string | undefined {
  const last = entries.findLast((entry) => !isChoice(entry));
  if (last?.type !== "message" || last.message.role !== "assistant") return undefined;
  return last.message.stopReason;
}

/** The failure that is the chat's last word, which offers Retry: none while omp works or writes. */
export const latestFailure = (source: RowSource, saved: EntryRows): FailureRow | null =>
  source.working || source.stream !== null ? null : saved.lastFailure;

/**
 * The rows with a request that failed again as it was tried again, and nothing said between, as one: a chat whose sign-in
 * had ended got a row for every try (Dec 24). It keeps the first's key, so its view stays, and says what failed last.
 */
export function foldTries(rows: readonly TranscriptRow[]): readonly TranscriptRow[] {
  if (!rows.some((row, at) => row.kind === "failure" && rows[at + 1]?.kind === "failure"))
    return rows;
  const out: TranscriptRow[] = [];
  for (const row of rows) {
    const last = out.at(-1);
    if (row.kind === "failure" && last?.kind === "failure")
      out[out.length - 1] = { ...row, key: last.key, tries: last.tries + row.tries };
    else out.push(row);
  }
  return out;
}

/** The sign-in a text says is missing: a provider's, by its name, or any at all, for a chat without a model. */
const missingIn = (text: string): string | undefined =>
  signedOutOf(text)?.name ?? noModelOf(text)?.title;

/**
 * The rows without the notices that say again which sign-in the chat's last word says is missing: a chat that stopped
 * for it is told the same as it opens, and stops once more after that when it is tried again.
 */
export function saidOnce(
  rows: readonly TranscriptRow[],
  failure: FailureRow,
): readonly TranscriptRow[] {
  const missing = missingIn(failure.error);
  if (missing === undefined) return rows;
  const said = rows.filter(
    (row) => row.kind !== "notice" || missingIn(row.notice.text) !== missing,
  );
  // Tries that only such a notice stood between are one after the other now.
  return said.length === rows.length ? rows : foldTries(said);
}

/** A transcript's rows, each reply whole, worked out from scratch (`TranscriptRows` works out what is new only). */
export function buildRows(source: RowSource): readonly TranscriptRow[] {
  const saved = new EntryRows(source.hasOlder);
  const notices = noticePlaces(source.notices);
  for (const entry of source.entries) saved.add(entry, notices);
  const latest = latestFailure(source, saved);
  const rows = [
    ...foldTries(saved.rows.map((row) => (row === latest ? { ...latest, latest: true } : row))),
    ...liveRows(source, saved),
  ];
  return latest === null ? rows : saidOnce(rows, latest);
}

type ReplyBlock = AssistantMessage["content"][number];

/** A piece of the list as grouping sees it: a row it leaves whole, or one block of a reply (or one running tool). */
type Piece =
  | { readonly whole: TranscriptRow }
  | { readonly source: TranscriptRow; readonly index: number; readonly item: GroupItem | null };

/**
 * The item a reply's block is in a group, or null when it breaks one. `settled` says the block is finished: a text still
 * being written ("Results:" may go on to a list) is a lead-in only once a later block follows it.
 */
function blockItem(
  block: ReplyBlock,
  key: string,
  pending: boolean,
  settled: boolean,
  cutFrom: ThinkingFrom | undefined,
): GroupItem | null {
  switch (block.type) {
    case "toolCall":
      return {
        kind: "call",
        id: block.id,
        name: block.name,
        ...(block.intent === undefined ? {} : { intent: block.intent }),
        args: block.arguments,
        ...("argsCut" in block ? { argsCut: true as const } : {}),
        pending,
      };
    case "thinking":
      return {
        kind: "thinking",
        key,
        text: block.thinking,
        redacted: false,
        ...(cutFrom === undefined ? {} : { cutFrom }),
      };
    case "redactedThinking":
      return { kind: "thinking", key, text: "", redacted: true };
    case "text":
      return settled && isLeadIn(block.text)
        ? { kind: "lead", key, text: block.text.trim() }
        : null;
    default:
      return null;
  }
}

interface ReplyDrawn {
  readonly message: AssistantMessage;
  /** It is still being written. */
  readonly pending: boolean;
}

/** The reply a row draws: a saved one, or the one being written; null for any other row. */
export function replyOf(row: TranscriptRow): ReplyDrawn | null {
  if (row.kind === "stream") return { message: row.message, pending: row.pending };
  if (
    row.kind !== "entry" ||
    row.entry.type !== "message" ||
    row.entry.message.role !== "assistant"
  )
    return null;
  return { message: row.entry.message as AssistantMessage, pending: false };
}

/**
 * The reply a row draws, when its blocks may go in a group. One that failed or was stopped stays whole, as its stop chip
 * speaks for all of it.
 */
function groupedReplyOf(row: TranscriptRow): ReplyDrawn | null {
  const reply = replyOf(row);
  if (reply === null || reply.pending || row.kind === "stream") return reply;
  const { stopReason } = reply.message;
  return stopReason === "error" || stopReason === "aborted" ? null : reply;
}

const THINKING: ReadonlySet<string> = new Set(["thinking", "redactedThinking"]);

/** Some of a reply's blocks, each thinking with its place in the reply (`partOf`), by which it stays open. */
const pick = (content: AssistantMessage["content"], indices: readonly number[]) =>
  indices.flatMap((index) => {
    const block = content[index];
    if (block === undefined) return [];
    return THINKING.has(block.type) ? { ...block, part: partOf(block, index) } : block;
  });

/** The pieces of saved entries' rows, which never change. */
const PIECES = new WeakMap<TranscriptRow, readonly Piece[]>();

function piecesOf(row: TranscriptRow): readonly Piece[] {
  if (row.kind !== "entry") return makePieces(row);
  let pieces = PIECES.get(row);
  if (pieces === undefined) {
    pieces = makePieces(row);
    PIECES.set(row, pieces);
  }
  return pieces;
}

/** Whether a row draws one tool call and, beside it, nothing a group would not hold. */
function onlyCall(row: TranscriptRow): boolean {
  const items = piecesOf(row).map((piece) => ("whole" in piece ? null : piece.item));
  return !items.includes(null) && items.filter((item) => item?.kind === "call").length === 1;
}

/** Whether nothing after this row can join what is in it: it ends with something no group holds. */
export function endsRun(row: TranscriptRow): boolean {
  const last = piecesOf(row).at(-1);
  return last === undefined || "whole" in last || last.item === null;
}

function makePieces(row: TranscriptRow): Piece[] {
  if (row.kind === "tools")
    return row.tools.map((tool, index) => ({
      source: row,
      index,
      item: {
        kind: "call",
        id: tool.toolCallId,
        name: tool.toolName,
        ...(tool.intent === undefined ? {} : { intent: tool.intent }),
        args: tool.args,
        pending: true,
      },
    }));
  const reply = groupedReplyOf(row);
  const pieces: Piece[] = [];
  reply?.message.content.forEach((block, index) => {
    // A blank text block draws nothing; it neither breaks a run nor needs a row.
    if (block.type === "text" && block.text.trim() === "") return;
    pieces.push({
      source: row,
      index,
      item: blockItem(
        block,
        (THINKING.has(block.type) ? thinkingKey(reply.message, partOf(block, index)) : undefined) ??
          `${row.key}:${index}`,
        reply.pending,
        !reply.pending || index < reply.message.content.length - 1,
        row.kind === "entry" ? thinkingFrom(block, row.entry.id, index) : undefined,
      ),
    });
  });
  return pieces.length === 0 ? [{ whole: row }] : pieces;
}

/** Derived replies by their entry and the blocks they keep, so a row redrawn with the same blocks keeps its object. */
const kept = new WeakMap<SessionEntry, Map<string, SessionEntry>>();

function keptEntry(entry: SessionEntry, indices: readonly number[]): SessionEntry {
  const sign = indices.join(",");
  const byEntry = kept.get(entry) ?? new Map<string, SessionEntry>();
  kept.set(entry, byEntry);
  const known = byEntry.get(sign);
  if (known !== undefined) return known;
  const message = (entry as Extract<SessionEntry, { type: "message" }>).message as AssistantMessage;
  const derived = {
    ...entry,
    message: { ...message, content: pick(message.content, indices) },
  } as SessionEntry;
  byEntry.set(sign, derived);
  return derived;
}

/** A row drawing only some of its source's blocks (or running tools), under a key of its own past the first. */
function partRow(source: TranscriptRow, indices: readonly number[], key: string): TranscriptRow {
  switch (source.kind) {
    case "tools":
      return {
        ...source,
        key,
        tools: indices.map((index) => source.tools[index]).filter((tool) => tool !== undefined),
      };
    case "stream":
      return {
        ...source,
        key,
        message: {
          ...source.message,
          content: pick(source.message.content, indices),
        },
      };
    case "entry":
      return { ...source, key, entry: keptEntry(source.entry, indices) };
    default:
      return source;
  }
}

/** The start of the key of a group that began as one. */
const GROUP_KEY = "group:";

/**
 * The transcript with each run of tool calls drawn as one group: two calls or more with no text, message or notice
 * between them (thinking may sit inside). A run can cross replies, the reply being written and the tools running now.
 * A reply's text around a group stays in rows of its own, the first under the reply's key.
 *
 * A group keeps the key it was first drawn under while it grows at either end: calls added as omp works, and older
 * calls in front once older entries load above it. `keys` (call id → the key of the row it was drawn in, kept by the
 * caller across draws) remembers them; a new group takes the key of a row that drew one of its calls alone, else its
 * first call's id. (Under a new key a list finds its reader's row nowhere: older calls joined the lone one at the top of
 * the screen, and the text jumped by all that had landed.)
 */
export function groupToolRuns(
  rows: readonly TranscriptRow[],
  keys: Map<string, string> = new Map(),
): readonly TranscriptRow[] {
  return groupRows(rows, keys, new Set(), new Set());
}

/**
 * `groupToolRuns` for a stretch of the transcript that no run crosses at either end: the groups before it have taken the
 * keys in `taken`, and its own go into `used` (the same set, when more stretches follow).
 */
export function groupRows(
  rows: readonly TranscriptRow[],
  keys: Map<string, string>,
  taken: ReadonlySet<string>,
  used: Set<string>,
): readonly TranscriptRow[] {
  const isTaken = (key: string): boolean => taken.has(key) || used.has(key);
  const pieces = rows.flatMap((row) => piecesOf(row));
  const itemAt = (at: number): GroupItem | null => {
    const piece = pieces[at];
    return piece === undefined || "whole" in piece ? null : piece.item;
  };
  const grouped = new Set<number>();
  let start = 0;
  for (let at = 0; at <= pieces.length; at++) {
    if (itemAt(at) !== null) continue;
    let calls = 0;
    for (let inRun = start; inRun < at; inRun++) if (itemAt(inRun)?.kind === "call") calls += 1;
    if (calls >= 2) for (let inRun = start; inRun < at; inRun++) grouped.add(inRun);
    start = at + 1;
  }
  // A reply that is one call alone: the group it may grow into goes on under its key.
  pieces.forEach((piece, at) => {
    if ("whole" in piece || piece.source.kind !== "entry" || grouped.has(at)) return;
    const { item, source } = piece;
    if (item?.kind === "call" && onlyCall(source)) keys.set(item.id, source.key);
  });
  if (grouped.size === 0) return rows;

  const split = new Set<TranscriptRow>();
  for (const at of grouped) {
    const piece = pieces[at];
    if (piece !== undefined && "source" in piece) split.add(piece.source);
  }
  const out: TranscriptRow[] = [];
  const partsMade = new Map<TranscriptRow, number>();
  let part: { readonly source: TranscriptRow; readonly indices: number[] } | null = null;
  let group: GroupItem[] = [];
  /** The replies the group holds whole: a key of theirs is no other row's. */
  let whole = new Set<string>();
  const flushPart = (): void => {
    if (part === null) return;
    const { source, indices } = part;
    part = null;
    if (!split.has(source)) {
      out.push(source);
      return;
    }
    const made = partsMade.get(source) ?? 0;
    partsMade.set(source, made + 1);
    out.push(partRow(source, indices, made === 0 ? source.key : `${source.key}:p${made}`));
  };
  // The group holds part of a reply still being written (its thinking, a call): omp works in it.
  let live = false;
  /** `last`: nothing comes after the group, so a live one is where omp's work shows. */
  const flushGroup = (last = false): void => {
    if (group.length === 0) return;
    const ids = group.flatMap((item) => (item.kind === "call" ? [item.id] : []));
    const known = ids
      .map((id) => keys.get(id))
      .find(
        (key) =>
          key !== undefined && !isTaken(key) && (key.startsWith(GROUP_KEY) || whole.has(key)),
      );
    let key = known ?? `${GROUP_KEY}${ids[0] ?? ""}`;
    // A run split in two (a message now between its calls) leaves the second half a key of its own.
    while (isTaken(key)) key = `${key}+`;
    used.add(key);
    for (const id of ids) keys.set(id, key);
    out.push({ kind: "toolgroup", key, items: group, ...(last && live ? { busy: true } : {}) });
    group = [];
    whole = new Set();
    live = false;
  };
  pieces.forEach((piece, at) => {
    if ("whole" in piece) {
      flushPart();
      flushGroup();
      out.push(piece.whole);
      return;
    }
    if (grouped.has(at) && piece.item !== null) {
      flushPart();
      group.push(piece.item);
      if (onlyCall(piece.source)) whole.add(piece.source.key);
      if (piece.source.kind === "stream" && piece.source.pending) live = true;
      return;
    }
    flushGroup();
    if (part?.source !== piece.source) {
      flushPart();
      part = { source: piece.source, indices: [] };
    }
    part.indices.push(piece.index);
  });
  flushPart();
  flushGroup(true);
  return out;
}

/**
 * One sign that omp works: a group of tool calls last in the chat, while omp works between its steps, shows it in its
 * own head (the spinner a running call gives it) in place of the "thinking…" row under it. A single call that is about to
 * run spins itself in a moment: the row flashed under it. It stays where nothing else shows work (after your message,
 * after a reply's text).
 */
export function workingInGroup(rows: readonly TranscriptRow[]): readonly TranscriptRow[] {
  const at = rows.findIndex((row) => row.kind === "working");
  const before = at > 0 ? rows[at - 1] : undefined;
  const working = rows[at];
  if (before?.kind !== "toolgroup")
    return working?.kind === "working" && working.starts
      ? rows.filter((row) => row !== working)
      : rows;
  return [...rows.slice(0, at - 1), { ...before, busy: true }, ...rows.slice(at + 1)];
}
