import type { FileHandle } from "node:fs/promises";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { AppFailure, EntryId, lightEntry, undrawnEntry } from "@omp-app/contracts";
import { withSecretPlaceholders } from "../../../omp-host/user-text";
import { openChatFile } from "./chat-file";
import { isJsonObject } from "./parser";

/** A tool output or bash output longer than this is shortened to its head and tail. */
export const OUTPUT_CUT_BYTES = 64 * 1024;
/** The serialized entries of one window: about 4 MB, well under the 5 MB first-frame goal. */
export const DEFAULT_WINDOW_BYTES = 4 * 1024 * 1024;
/** The largest saved picture a window carries: no card draws a bigger one. */
export const IMAGE_BLOB_MAX_BYTES = 4 * 1024 * 1024;
/** omp saves a picture beside the session and keeps `blob:sha256:<hex>` in place of its bytes. */
const IMAGE_BLOB_REF = /^blob:sha256:([0-9a-f]{64})$/;

const SCAN_CHUNK_BYTES = 1024 * 1024;
const HEAD_FINGERPRINT_BYTES = 256;
/** Bytes kept from just before an index's end: a rewrite that moved anything before them changes them. */
const TAIL_FINGERPRINT_BYTES = 256;
/** The entries of the indexes kept, all files together: a chat of months holds 300,000. */
const CACHED_ENTRIES = 1_000_000;
const NEWLINE = 10;
const CLOSE_BRACE = 0x7d;
/**
 * A character of a JSON string that is printable ASCII and neither a quote nor a backslash. The index decodes a line's
 * ends as latin1, which reads these as UTF-8 does; a line whose type or id holds any other character is parsed whole.
 */
const PLAIN = String.raw`[ !#-\[\]-~]`;
/**
 * An entry line's head as omp writes most entries, `{"type":…,"id":…,"parentId":…`: the index reads these three from it
 * and never parses the rest of the line, which can hold megabytes of tool output or pictures.
 */
const ENTRY_HEAD = new RegExp(
  String.raw`^\{"type":"(${PLAIN}*)","id":"(${PLAIN}+)","parentId":(?:null|"(${PLAIN}*)")[,}]`,
);
/** The type at the head of a line whose id comes later. */
const ENTRY_TYPE = new RegExp(String.raw`^\{"type":"(${PLAIN}*)"`);
/**
 * The end of a line omp writes with its id last (`custom` and `custom_message` entries, after their data), with the
 * `runtime` object of strings omp 18.12 added after the timestamp: only the line's own object can end there, as an
 * object inside it would leave one more brace at the end. A line in neither shape is parsed whole.
 */
const ENTRY_TAIL = new RegExp(
  `,"id":"(${PLAIN}+)","parentId":(?:null|"(${PLAIN}*)"),"timestamp":"${PLAIN}*"` +
    String.raw`(?:,"runtime":\{(?:"${PLAIN}*":"${PLAIN}*"(?:,"${PLAIN}*":"${PLAIN}*")*)?\})?\}$`,
);
/** Enough of a line's start for its head, and of its end for its tail, with ids as long as a UUID. */
const ENTRY_HEAD_BYTES = 160;
const ENTRY_TAIL_BYTES = 192;

/** Where one entry's JSON line sits in the file. */
export interface EntryRecord {
  readonly parentId: EntryId | null;
  readonly offset: number;
  /** The line's length, including its newline. */
  readonly length: number;
}

/** A session file's entries by id, scanned up to `scannedTo`: the end of its last complete line. */
export interface FileIndex {
  /** The file's size and mtime when it was indexed: an unchanged pair means the index is current. */
  readonly size: number;
  readonly mtimeMs: number;
  /** The file's first bytes when it was indexed (`HEAD_FINGERPRINT_BYTES`). */
  readonly head: Buffer;
  readonly scannedTo: number;
  /** The bytes just before `scannedTo` when it was indexed. */
  readonly tail: Buffer;
  /**
   * Grows with the file: the next index of a file that was only appended to has the same map. A copy of a long chat's for
   * each opening held the server for a tenth of a second.
   */
  readonly records: Map<EntryId, EntryRecord>;
  readonly fileLastId: EntryId | null;
  /** Where the chat goes on, by its last entry (`leafAfter`). */
  readonly leafId: EntryId | null;
}

export interface WindowRequest {
  readonly leafId?: EntryId;
  readonly before?: EntryId;
  readonly byteBudget?: number;
  /** A tool or bash output over this many bytes is cut to its head and tail: `OUTPUT_CUT_BYTES` by default. */
  readonly outputBytes?: number;
  /** A reply's thinking over this many characters is cut to its start (`thinkingCut`); none is cut without it. */
  readonly thinkingBytes?: number;
  /** A tool result's `details` that only an opened card draws are left out (`detailsCut`); all kept without it. */
  readonly detailsCut?: boolean;
  /** Entries as their closed rows show them (`lightEntry`), those no row draws left out. */
  readonly light?: boolean;
  /** Also count the branch's entries older than a window read before an entry (`olderEntries`), once they are known. */
  readonly countOlder?: boolean;
  /** The reader may scroll up from this window: the file's index is built meanwhile, so the earlier windows are ready. */
  readonly prepareOlder?: boolean;
  /** omp's blob folder beside the sessions: where the pictures a window's references point at are kept. */
  readonly blobsDir?: string;
  /** The newest entry the reader kept: only the entries after it, when the branch reaches it within the budget. */
  readonly since?: EntryId;
}

export interface WindowResult {
  readonly leafId: EntryId | null;
  readonly fileLastId: EntryId | null;
  readonly entries: Record<string, unknown>[];
  readonly oldestId: EntryId | null;
  readonly hasOlder: boolean;
  /** The branch's entries older than the window, when asked (`countOlder`) for a window before an entry. */
  readonly olderEntries?: number;
  /** Only when asked (`since`): whether the entries are those after it ("found") or the usual window ("missing"). */
  readonly since?: "found" | "missing";
}

/** The index of each file, the least recently read first. */
const cache = new Map<string, FileIndex>();

function keepIndex(file: string, index: FileIndex): FileIndex {
  cache.delete(file);
  cache.set(file, index);
  let entries = 0;
  for (const { records } of cache.values()) entries += records.size;
  for (const [oldest, { records }] of cache) {
    if (entries <= CACHED_ENTRIES || oldest === file) break;
    cache.delete(oldest);
    entries -= records.size;
  }
  return index;
}

/**
 * The last branch a window was read along, by the entries it is in: a reader paging up reads along one branch, and walking
 * a long chat's again for each window, and each time it had grown, took a tenth of a second.
 */
interface WalkedBranch {
  readonly leafId: EntryId;
  readonly path: EntryId[];
}
const branches = new WeakMap<ReadonlyMap<EntryId, EntryRecord>, WalkedBranch>();

function notFound(message: string): AppFailure {
  return new AppFailure({ code: "not_found", message, retryable: false });
}

async function readBytes(handle: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

/** Parses one complete line. Only entries with a string id take part in a branch. */
function parseEntryLine(
  line: Buffer,
  offset: number,
  length: number,
): { id: EntryId; record: EntryRecord; entry: Record<string, unknown> } | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line.toString("utf8"));
  } catch {
    return undefined;
  }
  if (!isJsonObject(value) || typeof value.id !== "string" || value.id.length === 0)
    return undefined;
  if (value.type === "session" || value.type === "title") return undefined;
  const id = EntryId.parse(value.id);
  const parentId =
    typeof value.parentId === "string" && value.parentId.length > 0
      ? EntryId.parse(value.parentId)
      : null;
  return { id, record: { parentId, offset, length }, entry: value };
}

/**
 * Where omp goes on after it wrote an entry: from it, except after one written beside the branch it was on, which says
 * where that was (`activeLeafId`, null for no entry): a title's cost that came in after the reply, a compaction's, a late
 * result of a background command. Read as the chat's end, such an entry hid the newest messages, until the next one was
 * written (up to 14 messages, for minutes to hours in long chats, Dec 2026).
 */
function leafAfter(id: EntryId, entry: Record<string, unknown>): EntryId | null {
  const { activeLeafId } = entry;
  if (activeLeafId === undefined) return id;
  return typeof activeLeafId === "string" && activeLeafId !== ""
    ? EntryId.parse(activeLeafId)
    : null;
}

/** The answer for a line in neither of omp's shapes: it is parsed whole. */
const WHOLE_LINE = Symbol("whole line");

/**
 * One line's id and parent for the index, from its head, or from its type at the head and its id at its tail, when it
 * has omp's shape; undefined for a line no branch holds, as `parseEntryLine` skips. The strings the patterns take are
 * never empty, which is all an entry id asks.
 */
function indexShape(
  head: Buffer,
  tail: Buffer,
): { id: EntryId; parentId: EntryId | null } | undefined | typeof WHOLE_LINE {
  if (tail[tail.length - 1] !== CLOSE_BRACE) return WHOLE_LINE;
  const text = head.toString("latin1");
  let type: string | undefined;
  let id: string | undefined;
  let parentId: string | undefined;
  const whole = ENTRY_HEAD.exec(text);
  if (whole !== null) {
    [, type, id, parentId] = whole;
  } else {
    type = ENTRY_TYPE.exec(text)?.[1];
    const end = type === undefined ? null : ENTRY_TAIL.exec(tail.toString("latin1"));
    if (end !== null) [, id, parentId] = end;
  }
  if (type === undefined || id === undefined) return WHOLE_LINE;
  if (type === "session" || type === "title") return undefined;
  return {
    id: id as EntryId,
    parentId: parentId === undefined || parentId === "" ? null : (parentId as EntryId),
  };
}

/** One line's id and parent from the whole line, read again from the file. `length` counts the newline. */
async function indexWhole(
  handle: FileHandle,
  offset: number,
  length: number,
): Promise<{ id: EntryId; parentId: EntryId | null } | undefined> {
  const parsed = parseEntryLine(await readBytes(handle, offset, length - 1), offset, length);
  return parsed === undefined ? undefined : { id: parsed.id, parentId: parsed.record.parentId };
}

interface BackwardLine {
  readonly line: Buffer;
  readonly offset: number;
  readonly length: number;
}

/** Reads complete JSONL lines newest first, leaving an incomplete final line out. */
async function* readLinesBackwards(handle: FileHandle, size: number): AsyncGenerator<BackwardLine> {
  let end = size;
  let carry: Buffer | undefined;
  let skipIncompleteTail = true;
  while (end > 0) {
    const from = Math.max(0, end - SCAN_CHUNK_BYTES);
    const chunk = await readBytes(handle, from, end - from);
    if (chunk.length === 0) return;
    end = from;

    const buffer = carry === undefined ? chunk : Buffer.concat([chunk, carry]);
    carry = undefined;
    let scanEnd = buffer.length;
    if (skipIncompleteTail) {
      const lastNewline = buffer.lastIndexOf(NEWLINE);
      if (lastNewline === -1) {
        carry = buffer;
        continue;
      }
      scanEnd = lastNewline + 1;
      skipIncompleteTail = false;
    }

    let lineEnd = scanEnd - 1;
    while (lineEnd >= 0) {
      const previousNewline = lineEnd === 0 ? -1 : buffer.lastIndexOf(NEWLINE, lineEnd - 1);
      const lineStart = previousNewline + 1;
      if (previousNewline === -1 && from > 0) {
        carry = buffer.subarray(0, lineEnd + 1);
        break;
      }
      yield {
        line: buffer.subarray(lineStart, lineEnd),
        offset: from + lineStart,
        length: lineEnd - lineStart + 1,
      };
      lineEnd = previousNewline;
    }
  }
}

const NO_BYTES = Buffer.alloc(0);

/**
 * Scans the complete lines from `from` to `to`; a partial last line is left for the next scan. Of a line only its first
 * and last bytes are looked at, so a line of megabytes (a tool's output, a picture) is never copied whole.
 */
async function scanRange(
  handle: FileHandle,
  from: number,
  to: number,
  records: Map<EntryId, EntryRecord>,
): Promise<{ scannedTo: number; lastId: EntryId | undefined }> {
  const chunk = Buffer.allocUnsafe(SCAN_CHUNK_BYTES);
  let position = from;
  // The line being read: where it starts, and its first and last bytes from earlier chunks.
  let lineStart = from;
  let head = NO_BYTES;
  let tail = NO_BYTES;
  let lastId: EntryId | undefined;
  while (position < to) {
    const { bytesRead } = await handle.read(
      chunk,
      0,
      Math.min(SCAN_CHUNK_BYTES, to - position),
      position,
    );
    if (bytesRead === 0) break;
    const view = chunk.subarray(0, bytesRead);
    let start = 0;
    let newline = view.indexOf(NEWLINE, start);
    while (newline !== -1) {
      const own = view.subarray(start, newline);
      const lineHead =
        head.length === 0
          ? own.subarray(0, ENTRY_HEAD_BYTES)
          : Buffer.concat([head, own.subarray(0, Math.max(0, ENTRY_HEAD_BYTES - head.length))]);
      const lineTail =
        tail.length === 0 || own.length >= ENTRY_TAIL_BYTES
          ? own.subarray(Math.max(0, own.length - ENTRY_TAIL_BYTES))
          : Buffer.concat([tail, own]).subarray(-ENTRY_TAIL_BYTES);
      const length = position + newline + 1 - lineStart;
      const shaped = indexShape(lineHead, lineTail);
      const indexed = shaped === WHOLE_LINE ? await indexWhole(handle, lineStart, length) : shaped;
      if (indexed !== undefined) {
        const { id, parentId } = indexed;
        const before = records.get(id);
        // The same entry again, elsewhere in the chat: the branch walked may go another way now.
        if (before !== undefined && before.parentId !== parentId) branches.delete(records);
        records.set(id, { parentId, offset: lineStart, length });
        lastId = id;
      }
      lineStart = position + newline + 1;
      head = NO_BYTES;
      tail = NO_BYTES;
      start = newline + 1;
      newline = view.indexOf(NEWLINE, start);
    }
    if (start < bytesRead) {
      // The line goes on in the next chunk: its first and last bytes are copied, since the chunk is read into again.
      const rest = view.subarray(start);
      if (head.length < ENTRY_HEAD_BYTES) {
        head = Buffer.concat([head, rest.subarray(0, ENTRY_HEAD_BYTES - head.length)]);
      }
      tail = Buffer.from(
        rest.length >= ENTRY_TAIL_BYTES
          ? rest.subarray(rest.length - ENTRY_TAIL_BYTES)
          : Buffer.concat([tail, rest]).subarray(-ENTRY_TAIL_BYTES),
      );
    }
    position += bytesRead;
  }
  return { scannedTo: lineStart, lastId };
}

/** Index builds running now, one per file: a read and the opening's own build share one scan. */
const building = new Map<string, Promise<FileIndex>>();

/**
 * Whether a file's first bytes still lead to the lines an index was made from: the same bytes (perhaps more of them), or
 * only the first line rewritten to its own length. omp keeps a chat's title in that line (`"type":"title"`, padded to
 * the same length) and rewrites it in place whenever the title changes, which moves no line after it.
 */
function sameStart(head: Buffer, previous: Buffer): boolean {
  if (head.subarray(0, previous.length).equals(previous)) return true;
  const lineEnd = previous.indexOf(NEWLINE);
  return (
    lineEnd !== -1 &&
    head.indexOf(NEWLINE) === lineEnd &&
    head.subarray(lineEnd, previous.length).equals(previous.subarray(lineEnd))
  );
}

/**
 * The index of one session file as it is now. A cached index is returned as it is while the file's size and mtime are
 * unchanged. A file no shorter whose first bytes still lead to the same lines (`sameStart`), and whose bytes just before
 * the indexed end are unchanged, had lines appended or its title rewritten, so only the lines after the indexed end are
 * scanned. Anything else is scanned from the first byte: omp also rewrites session files in place (its maintenance's
 * `rewriteEntries`), which moves every line after the first change, and an entry whose line moved anyway is caught when
 * it is read (`readEntry`). `fresh` asks for that full scan whatever the cache holds. A build already running for the
 * file is waited for, then the cache checked.
 */
export function indexSessionFile(file: string, fresh = false): Promise<FileIndex> {
  const running = building.get(file);
  if (running !== undefined && !fresh) {
    return running.then(
      () => buildIndex(file, false),
      () => buildIndex(file, false),
    );
  }
  const job = buildIndex(file, fresh);
  building.set(file, job);
  const done = (): void => {
    if (building.get(file) === job) building.delete(file);
  };
  job.then(done, done);
  return job;
}

/** One index build; only the size at its start is read. */
async function buildIndex(file: string, fresh: boolean): Promise<FileIndex> {
  const handle = await openChatFile(file);
  try {
    const { size, mtimeMs } = await handle.stat();
    const previous = fresh ? undefined : cache.get(file);
    if (previous !== undefined && previous.size === size && previous.mtimeMs === mtimeMs) {
      return keepIndex(file, previous);
    }
    const head = await readBytes(handle, 0, HEAD_FINGERPRINT_BYTES);
    const extend =
      previous !== undefined &&
      size >= previous.size &&
      sameStart(head, previous.head) &&
      (
        await readBytes(handle, previous.scannedTo - previous.tail.length, previous.tail.length)
      ).equals(previous.tail);
    const records = extend ? previous.records : new Map<EntryId, EntryRecord>();
    const scan = await scanRange(handle, extend ? previous.scannedTo : 0, size, records);
    const tailLength = Math.min(TAIL_FINGERPRINT_BYTES, scan.scannedTo);
    return keepIndex(file, {
      size,
      mtimeMs,
      head,
      scannedTo: scan.scannedTo,
      tail: await readBytes(handle, scan.scannedTo - tailLength, tailLength),
      records,
      fileLastId: scan.lastId ?? (extend ? previous.fileLastId : null),
      leafId:
        scan.lastId !== undefined
          ? await leafOf(handle, records, scan.lastId)
          : extend
            ? previous.leafId
            : null,
    });
  } finally {
    await handle.close();
  }
}

/**
 * Where the chat goes on, from its file's last entry. When that names an entry no longer in the file (omp took it back),
 * it is the last entry that names itself, as in omp.
 */
async function leafOf(
  handle: FileHandle,
  records: ReadonlyMap<EntryId, EntryRecord>,
  lastId: EntryId,
): Promise<EntryId | null> {
  const after = async (id: EntryId): Promise<EntryId | null> => {
    const record = records.get(id);
    if (record === undefined) return null;
    const { offset, length } = record;
    const parsed = parseEntryLine(await readBytes(handle, offset, length - 1), offset, length);
    return parsed === undefined ? null : leafAfter(id, parsed.entry);
  };
  const leafId = await after(lastId);
  if (leafId === null || records.has(leafId)) return leafId;
  for (const id of [...records.keys()].reverse()) if ((await after(id)) === id) return id;
  return null;
}

/**
 * The branch from `leafId` back to its root, newest first. Undefined when the leaf is not in the file. One that leads to
 * the end of the branch `walked` before goes on as that did.
 */
export function branchPath(
  records: ReadonlyMap<EntryId, EntryRecord>,
  leafId: EntryId,
  walked?: WalkedBranch,
): EntryId[] | undefined {
  if (!records.has(leafId)) return undefined;
  const path: EntryId[] = [];
  const seen = new Set<EntryId>();
  let current: EntryId | null = leafId;
  while (current !== null && !seen.has(current)) {
    if (current === walked?.leafId) return path.concat(walked.path);
    const record = records.get(current);
    if (record === undefined) break;
    seen.add(current);
    path.push(current);
    current = record.parentId;
  }
  return path;
}

function branchOf({ records }: FileIndex, leafId: EntryId): EntryId[] | undefined {
  const walked = branches.get(records);
  if (walked?.leafId === leafId) return walked.path;
  const path = branchPath(records, leafId, walked);
  if (path !== undefined) branches.set(records, { leafId, path });
  return path;
}

/** The index no longer matches the file: omp rewrote it in place after it was indexed. */
class StaleIndex extends Error {}

/**
 * Reads entry `id` where the index puts it. The line there must be that entry with that parent; anything else means the
 * file was rewritten after it was indexed.
 */
async function readEntry(
  file: string,
  id: EntryId,
  record: EntryRecord,
): Promise<Record<string, unknown>> {
  const text = await Bun.file(file)
    .slice(record.offset, record.offset + record.length)
    .text();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new StaleIndex();
  }
  if (!isJsonObject(value) || value.id !== id) throw new StaleIndex();
  const parentId =
    typeof value.parentId === "string" && value.parentId.length > 0 ? value.parentId : null;
  if (parentId !== record.parentId) throw new StaleIndex();
  return value;
}

/**
 * Runs `read` on the file's index. A read that finds the index stale indexes the file again from its first byte and
 * runs once more; a file rewritten again meanwhile is refused for now, to be asked again.
 */
async function withIndex<T>(file: string, read: (index: FileIndex) => Promise<T>): Promise<T> {
  try {
    return await read(await indexSessionFile(file));
  } catch (error) {
    if (!(error instanceof StaleIndex)) throw error;
  }
  try {
    return await read(await indexSessionFile(file, true));
  } catch (error) {
    if (!(error instanceof StaleIndex)) throw error;
    throw new AppFailure({
      code: "unavailable",
      message: "The session file changed while it was read; try again.",
      retryable: true,
    });
  }
}

/** Shortens one long text to its head (three quarters of `limit`) and tail, with a note of how much was left out. */
function cutText(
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
 * Shortens the text of a tool result or a bash execution that is over the cut limit (`limit` bytes). The message keeps
 * its place and identity; it gains `outputCut` with the bytes shown and the bytes in full.
 */
export function cutOutputs(
  entry: Record<string, unknown>,
  limit: number = OUTPUT_CUT_BYTES,
): Record<string, unknown> {
  const message = entry.message;
  if (!isJsonObject(message)) return entry;
  let shownBytes = 0;
  let totalBytes = 0;
  let changed = false;
  const cutPart = (part: unknown): unknown => {
    if (!isJsonObject(part) || part.type !== "text" || typeof part.text !== "string") return part;
    const cut = cutText(part.text, limit);
    if (cut === undefined) return part;
    changed = true;
    shownBytes += cut.shownBytes;
    totalBytes += cut.totalBytes;
    return { ...part, text: cut.text };
  };
  let nextMessage: Record<string, unknown> = message;
  if (message.role === "toolResult" && Array.isArray(message.content)) {
    nextMessage = { ...message, content: message.content.map(cutPart) };
  } else if (message.role === "bashExecution" && typeof message.output === "string") {
    const cut = cutText(message.output, limit);
    if (cut !== undefined) {
      changed = true;
      shownBytes += cut.shownBytes;
      totalBytes += cut.totalBytes;
      nextMessage = { ...message, output: cut.text };
    }
  }
  if (!changed) return entry;
  return { ...entry, message: { ...nextMessage, outputCut: { shownBytes, totalBytes } } };
}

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

/**
 * Leaves out what no page or phone draws, so a window holds only what is shown: thinking signatures and an assistant
 * message's request fields (omp's, for its next request), a compaction's carried data (its row shows the summary and the
 * tokens), and the heaviest unread fields of a tool's `details`. In a long chat they were about 70% of a window's bytes
 * (2026-12-03: 22.6 of 31.9 MB over its last 6,000 entries), which a phone on a relayed link waited seconds for. The
 * session file keeps them all; `readEntryOutput` still gives the whole entry.
 */
/**
 * A person's message with the secret placeholders omp kept only in its chips back in its text (`withSecretPlaceholders`).
 */
function withUserPlaceholders(entry: Record<string, unknown>): Record<string, unknown> {
  const message = entry.message;
  if (!isJsonObject(message) || message.role !== "user") return entry;
  const shown = withSecretPlaceholders(message);
  return shown === message ? entry : { ...entry, message: shown };
}

/** An entry as a window carries it: outputs, thinking and an opened card's details cut as the request asks. */
function cutForWindow(
  entry: Record<string, unknown>,
  request: WindowRequest,
): Record<string, unknown> {
  const cut = cutOutputs(entry, request.outputBytes);
  if (request.light === true) return lightEntry(cut);
  return cutClosedDetails(cutThinking(cut, request.thinkingBytes), request.detailsCut === true);
}

/**
 * Per tool: the `details` fields only an opened card draws (each card's closed line reads none of them: the web's
 * `Summary`, the iPhone app's `callSummary`). They were 44 % of a long chat's windows (Dec 21): a to-do call's `phases`
 * (the whole list, 37 KB a call), an edit's `perFileResults` (15 KB). An edit's `diff` stays: its line gives +/− counts.
 */
const OPENED_CARD_DETAILS: Readonly<Record<string, readonly string[]>> = {
  todo: ["phases"],
  edit: ["perFileResults"],
};

/**
 * A tool result without the `details` only an opened card draws, marked `detailsCut` (an opened card reads the whole
 * result, as for `outputCut`); the same entry when the client did not ask or nothing is left out.
 */
export function cutClosedDetails(
  entry: Record<string, unknown>,
  enabled: boolean,
): Record<string, unknown> {
  if (!enabled) return entry;
  const message = entry.message;
  if (
    !isJsonObject(message) ||
    message.role !== "toolResult" ||
    typeof message.toolName !== "string"
  )
    return entry;
  const fields = OPENED_CARD_DETAILS[message.toolName];
  const details = message.details;
  if (fields === undefined || !isJsonObject(details) || !fields.some((field) => field in details))
    return entry;
  const kept = { ...details };
  for (const field of fields) delete kept[field];
  return { ...entry, message: { ...message, details: kept, detailsCut: true } };
}

/**
 * A reply's thinking parts over `limit` characters, cut to their start and marked `thinkingCut`: a closed thinking block
 * shows none of it (9 % of a long chat's windows, Dec 21), and an opened one reads the whole entry. Nothing is cut
 * without a limit: a client that cannot read the whole entry back does not ask.
 */
export function cutThinking(
  entry: Record<string, unknown>,
  limit: number | undefined,
): Record<string, unknown> {
  if (limit === undefined) return entry;
  const message = entry.message;
  if (!isJsonObject(message) || message.role !== "assistant" || !Array.isArray(message.content))
    return entry;
  let changed = false;
  const content = message.content.map((part) => {
    if (
      !isJsonObject(part) ||
      part.type !== "thinking" ||
      typeof part.thinking !== "string" ||
      part.thinking.length <= limit
    )
      return part;
    changed = true;
    return { ...part, thinking: part.thinking.slice(0, limit), thinkingCut: true };
  });
  return changed ? { ...entry, message: { ...message, content } } : entry;
}

/**
 * omp's own records (`custom` entries: a tool's start, a background job's result), which no client draws: the web, the
 * iPhone app and the Qt app draw `custom_message` entries and `custom` messages, never these. They were an eighth of a
 * long chat's windows (63 of 512 KB, Dec 21), and a window leaves them out.
 */
function undrawn(entry: Record<string, unknown>, request: WindowRequest): boolean {
  return request.light === true ? undrawnEntry(entry) : entry.type === "custom";
}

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

export function leaveOutUnread(entry: Record<string, unknown>): Record<string, unknown> {
  if (entry.type === "compaction") {
    if (!("details" in entry) && !("preserveData" in entry)) return entry;
    const { details: _details, preserveData: _preserveData, ...rest } = entry;
    return rest;
  }
  const message = entry.message;
  if (!isJsonObject(message)) return entry;
  if (message.role === "assistant") return { ...entry, message: readOfReply(message) };
  if (message.role === "toolResult" && typeof message.toolName === "string") {
    const details = withoutUnreadDetails(message.toolName, message.details);
    return details === undefined ? entry : { ...entry, message: { ...message, details } };
  }
  return entry;
}

/**
 * A tool's `details` as a window or a running job's update carries them; undefined when nothing changes. Its unread fields are left out; an eval
 * cell's `statusEvents` too (each browser step with its whole script: 488 KB a step, 3 MB in one result, Nov 28); and a
 * bash run's command cards (`toolCommands`) are kept with any text in them over the output cut shortened as output is
 * (a card's nested result held 531 KB, Dec 17).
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

/**
 * The picture parts of one entry with their bytes: omp keeps a saved picture as `blob:sha256:<hex>`, so
 * the window reads the file and carries it as base64. A file that is missing or over the limit stays a
 * reference, and the card says the picture is not loaded.
 */
async function withImageBlobs(
  entry: Record<string, unknown>,
  blobsDir: string | undefined,
): Promise<Record<string, unknown>> {
  if (blobsDir === undefined) return entry;
  const resolved = await resolveImageBlobs(entry, blobsDir);
  return isJsonObject(resolved) ? resolved : entry;
}

async function resolveImageBlobs(value: unknown, blobsDir: string): Promise<unknown> {
  if (Array.isArray(value)) {
    return Promise.all(value.map((item) => resolveImageBlobs(item, blobsDir)));
  }
  if (!isJsonObject(value)) return value;
  if (value.type === "image" && typeof value.data === "string") {
    const hex = IMAGE_BLOB_REF.exec(value.data)?.[1];
    const bytes = hex === undefined ? undefined : await readImageBlob(blobsDir, hex);
    return bytes === undefined ? value : { ...value, data: bytes.toString("base64") };
  }
  const fields = await Promise.all(
    Object.entries(value).map(
      async ([key, item]) => [key, await resolveImageBlobs(item, blobsDir)] as const,
    ),
  );
  return Object.fromEntries(fields);
}

/** A saved picture's bytes, when its file is there and no bigger than the limit; otherwise undefined. */
async function readImageBlob(blobsDir: string, hex: string): Promise<Buffer | undefined> {
  const file = join(blobsDir, hex);
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > IMAGE_BLOB_MAX_BYTES) return undefined;
    return await readFile(file);
  } catch {
    return undefined;
  }
}

/**
 * Of the files read last, where the entries of their last windows are. The window before one of them is read back from
 * its line, as the newest window is from the file's end, and one of them whole at its place. Found through the index, the
 * first scroll up in a chat of 1.9 GB waited 3 to 8 s, until all of its file had been read: after each start of the
 * server, and again once four other chats had been opened (Dec 23).
 */
const served = new Map<string, Map<EntryId, EntryRecord>>();
const SERVED_FILES = 16;
const SERVED_OF_A_FILE = 4_000;

function keepServed(file: string, entries: ReadonlyMap<EntryId, EntryRecord>): void {
  const all = served.get(file) ?? new Map<EntryId, EntryRecord>();
  for (const [id, record] of entries) {
    all.delete(id);
    all.set(id, record);
  }
  for (const oldest of all.keys()) {
    if (all.size <= SERVED_OF_A_FILE) break;
    all.delete(oldest);
  }
  served.delete(file);
  served.set(file, all);
  for (const oldest of served.keys()) {
    if (served.size <= SERVED_FILES) break;
    served.delete(oldest);
  }
}

/** An entry of a window read lately with where it is, when it still is there: omp rewrites a file in place at times. */
async function readServed(
  file: string,
  id: EntryId,
): Promise<{ record: EntryRecord; entry: Record<string, unknown> } | undefined> {
  const record = served.get(file)?.get(id);
  if (record === undefined) return undefined;
  try {
    return { record, entry: await readEntry(file, id, record) };
  } catch (failure) {
    if (!(failure instanceof StaleIndex)) throw failure;
    served.delete(file);
    return undefined;
  }
}

/**
 * Reads the newest entries of one branch that fit the byte budget, oldest first; or those before `request.before`,
 * undefined when it is not known where that one is (`served`).
 */
async function readEntryWindowFromEnd(
  file: string,
  request: WindowRequest,
): Promise<WindowResult | undefined> {
  const budget = request.byteBudget ?? DEFAULT_WINDOW_BYTES;
  const chosen: Record<string, unknown>[] = [];
  let used = 0;
  let oldestId: EntryId | null = null;
  const places = new Map<EntryId, EntryRecord>();
  let fileLastId: EntryId | null = null;
  let leafId: EntryId | null = request.leafId ?? null;
  let leafFound = false;
  let nextParent: EntryId | null = null;
  let hasOlder = false;
  let sinceFound = false;

  const handle = await openChatFile(file);
  try {
    const { size } = await handle.stat();
    let end = size;
    if (request.before !== undefined) {
      const before = await readServed(file, request.before);
      if (before === undefined) return undefined;
      const last = await readFileEnd(handle, size);
      fileLastId = last.fileLastId;
      leafId ??= last.leafId;
      if (leafId === null) return undefined;
      leafFound = true;
      nextParent = before.record.parentId;
      end = nextParent === null ? 0 : before.record.offset;
    }
    for await (const line of readLinesBackwards(handle, end)) {
      const parsed = parseEntryLine(line.line, line.offset, line.length);
      if (parsed === undefined) continue;
      if (fileLastId === null) {
        fileLastId = parsed.id;
        leafId ??= leafAfter(parsed.id, parsed.entry);
        if (leafId === null) break;
      }

      if (!leafFound) {
        if (parsed.id !== leafId) continue;
        leafFound = true;
      } else {
        if (nextParent === null) break;
        if (parsed.id !== nextParent) continue;
      }

      // The reader's newest kept entry: what it has from here back stays, only the entries after it come.
      if (request.before === undefined && parsed.id === request.since) {
        sinceFound = true;
        hasOlder = true;
        break;
      }
      nextParent = parsed.record.parentId;
      if (undrawn(parsed.entry, request)) {
        if (nextParent === null) break;
        continue;
      }
      const entry = await withImageBlobs(
        cutForWindow(leaveOutUnread(withUserPlaceholders(parsed.entry)), request),
        request.blobsDir,
      );
      const size = Buffer.byteLength(JSON.stringify(entry), "utf8");
      if (chosen.length > 0 && used + size > budget) {
        hasOlder = true;
        break;
      }
      chosen.push(entry);
      used += size;
      oldestId = parsed.id;
      places.set(parsed.id, parsed.record);
      if (nextParent === null) break;
    }
    // The branch broke off before its start: the file was rewritten since that window.
    if (request.before !== undefined && !hasOlder && nextParent !== null) return undefined;
    keepServed(file, places);

    if (leafId === null) {
      return {
        leafId: null,
        fileLastId,
        entries: [],
        oldestId: null,
        hasOlder: false,
      };
    }
    if (!leafFound) {
      if (request.leafId === undefined) return await readEntryWindowFromIndex(file, request);
      throw notFound("That entry is not in this session file");
    }
    return {
      leafId,
      fileLastId,
      entries: chosen.reverse(),
      oldestId,
      hasOlder,
      // How many are older takes the index; that there are none does not.
      ...(request.before !== undefined && request.countOlder === true && !hasOlder
        ? { olderEntries: 0 }
        : {}),
      ...(request.since === undefined ? {} : { since: sinceFound ? "found" : "missing" }),
    };
  } finally {
    await handle.close();
  }
}

async function readEntryWindowFromIndex(
  file: string,
  request: WindowRequest,
): Promise<WindowResult> {
  return withIndex(file, async (index) => {
    const leafId = request.leafId ?? index.leafId;
    if (leafId === null) {
      return {
        leafId: null,
        fileLastId: index.fileLastId,
        entries: [],
        oldestId: null,
        hasOlder: false,
      };
    }
    const path = branchOf(index, leafId);
    if (path === undefined) throw notFound("That entry is not in this session file");
    let from = 0;
    if (request.before !== undefined) {
      const at = path.indexOf(request.before);
      if (at === -1) throw notFound("That entry is not on this branch");
      from = at + 1;
    }
    const budget = request.byteBudget ?? DEFAULT_WINDOW_BYTES;
    const chosen: Record<string, unknown>[] = [];
    let used = 0;
    let oldestId: EntryId | null = null;
    const places = new Map<EntryId, EntryRecord>();
    /** Entries of the branch from `from` through the oldest one kept, those left out among them. */
    let walked = 0;
    for (let next = from; next < path.length; next += 1) {
      const id = path[next];
      const record = id === undefined ? undefined : index.records.get(id);
      if (id === undefined || record === undefined) break;
      const read = await readEntry(file, id, record);
      if (undrawn(read, request)) continue;
      const entry = await withImageBlobs(
        cutForWindow(leaveOutUnread(withUserPlaceholders(read)), request),
        request.blobsDir,
      );
      const size = Buffer.byteLength(JSON.stringify(entry), "utf8");
      if (chosen.length > 0 && used + size > budget) break;
      chosen.push(entry);
      used += size;
      oldestId = id;
      places.set(id, record);
      walked = next - from + 1;
    }
    keepServed(file, places);
    const olderEntries = path.length - (from + walked);
    return {
      leafId,
      fileLastId: index.fileLastId,
      entries: chosen.reverse(),
      oldestId,
      hasOlder: olderEntries > 0,
      ...(request.countOlder === true ? { olderEntries } : {}),
      // A branch read through the index (an Edit's, or before an entry) is always the whole window.
      ...(request.since === undefined ? {} : { since: "missing" as const }),
    };
  });
}

/** The last entry of a chat's file, and where the chat goes on by it alone. */
async function readFileEnd(
  handle: FileHandle,
  size: number,
): Promise<{ readonly fileLastId: EntryId | null; readonly leafId: EntryId | null }> {
  for await (const line of readLinesBackwards(handle, size)) {
    const parsed = parseEntryLine(line.line, line.offset, line.length);
    if (parsed !== undefined)
      return { fileLastId: parsed.id, leafId: leafAfter(parsed.id, parsed.entry) };
  }
  return { fileLastId: null, leafId: null };
}

async function readFileLeaf(file: string): Promise<EntryId | null> {
  const handle = await openChatFile(file);
  try {
    return (await readFileEnd(handle, (await handle.stat()).size)).leafId;
  } finally {
    await handle.close();
  }
}

export async function readEntryWindow(file: string, request: WindowRequest): Promise<WindowResult> {
  if (request.before !== undefined) {
    // The index, once it is made: it also counts what is older. Until then nobody waits for it.
    const window = cache.has(file) ? undefined : await readEntryWindowFromEnd(file, request);
    return window ?? readEntryWindowFromIndex(file, request);
  }
  if (request.leafId !== undefined && (await readFileLeaf(file)) !== request.leafId) {
    return readEntryWindowFromIndex(file, request);
  }
  const window =
    (await readEntryWindowFromEnd(file, request)) ??
    (await readEntryWindowFromIndex(file, request));
  // The first window comes from the file's end; the earlier ones need the file's index and the branch walked in it,
  // which a long chat takes a moment to build: asked for, they are made now, so scrolling up finds them ready.
  if (request.prepareOlder === true && window.hasOlder && window.leafId !== null) {
    const leafId = window.leafId;
    indexSessionFile(file)
      .then((index) => branchOf(index, leafId))
      .catch(() => undefined);
  }
  return window;
}

/** How far back from the file's end a call's result is looked for: a turn still running wrote it, or the one before. */
const RESULT_SCAN_BYTES = 64 * 1024 * 1024;

/** The result of the call `toolCallId` as omp wrote it, the newest one when a call ran again. */
export async function readResultOutput(
  file: string,
  toolCallId: string,
  blobsDir?: string,
): Promise<Record<string, unknown>> {
  const handle = await openChatFile(file);
  try {
    const { size } = await handle.stat();
    for await (const { line, offset, length } of readLinesBackwards(handle, size)) {
      if (size - offset > RESULT_SCAN_BYTES) break;
      if (!line.includes(toolCallId)) continue;
      const parsed = parseEntryLine(line, offset, length);
      const message = parsed?.entry.message;
      if (
        parsed !== undefined &&
        isJsonObject(message) &&
        message.role === "toolResult" &&
        message.toolCallId === toolCallId
      )
        return await withImageBlobs(parsed.entry, blobsDir);
    }
  } finally {
    await handle.close();
  }
  throw notFound("That call has no result in this session file");
}

/** One entry as omp wrote it, with no output cut; with `blobsDir`, its saved pictures' bytes in it. */
export async function readEntryOutput(
  file: string,
  entryId: EntryId,
  blobsDir?: string,
): Promise<Record<string, unknown>> {
  const shown = await readServed(file, entryId);
  if (shown !== undefined) return withImageBlobs(shown.entry, blobsDir);
  return withIndex(file, async (index) => {
    const record = index.records.get(entryId);
    if (record === undefined) throw notFound("That entry is not in this session file");
    return withImageBlobs(await readEntry(file, entryId, record), blobsDir);
  });
}
