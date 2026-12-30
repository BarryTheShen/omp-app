import { StringDecoder } from "node:string_decoder";
import { openChatFile } from "./chat-file";
import { HELPER_DONE, isJsonObject, normalizeHeader, parseTitleSlotLine } from "./parser";
import { tailHashAt } from "./summary-resume";
import type { ParseWarning, SessionHeader } from "./types";

const CHUNK_BYTES = 1024 * 1024;

/** A parse warning as a scan records it: the listing adds the file it names. */
export type TranscriptWarning = Omit<ParseWarning, "sessionFile">;

/**
 * What one worker transcript's records say, read once from the file. A listing needs nothing else from a transcript, so
 * the cache keeps these facts rather than the file. How the worker ended also depends on its abort marker, which the
 * listing reads itself (`finalStatusOf` in `subagents.ts`).
 */
export interface TranscriptFacts {
  readonly header?: SessionHeader;
  readonly entryCount: number;
  readonly leafId: string | null;
  readonly agent: string | null;
  /** Whether the transcript holds a successful `yield`, the worker's own report that it finished (`HELPER_DONE`). */
  readonly sawSuccessfulYield: boolean;
  /** The stop reason of the last assistant message, or null when it records none. */
  readonly assistantStopReason: string | null;
  /** The error text of the last assistant message, or null when it records none. */
  readonly assistantError: string | null;
  /** Whether the last message is an assistant message that stopped normally. */
  readonly endedNormally: boolean;
  readonly warnings: readonly TranscriptWarning[];
}

/**
 * Where a read stopped, for the next one to go on from: a transcript only grows while its worker runs, and the tens of
 * megabytes a long one holds were read and parsed again each time its chat was opened.
 */
export interface TranscriptResume {
  /** The byte after the last complete line; a partial last line is read again. */
  readonly offset: number;
  /** A hash of that line (`tailHashAt`): the file still holds what was read. */
  readonly tailHash: string;
  readonly state: Readonly<Accumulator>;
}

export interface TranscriptRead {
  readonly facts: TranscriptFacts;
  readonly resume: TranscriptResume;
}

interface Accumulator {
  lineNumber: number;
  header: SessionHeader | undefined;
  logicalIndex: number;
  entryCount: number;
  leafId: string | null;
  agent: string | null;
  sawSuccessfulYield: boolean;
  assistantStopReason: string | null;
  assistantError: string | null;
  endedNormally: boolean;
  warnings: TranscriptWarning[];
}

function warning(
  code: ParseWarning["code"],
  message: string,
  line: number,
  partial = false,
): TranscriptWarning {
  return { code, message, line, ...(partial ? { partial: true } : {}) };
}

function consumeLine(raw: string, final: boolean, state: Accumulator): void {
  state.lineNumber += 1;
  const { lineNumber } = state;
  const line = raw.replace(/\r$/, "");
  if (line.trim().length === 0) return;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    state.warnings.push(
      warning(
        "malformed_line",
        final ? "Incomplete JSONL record" : "Malformed JSONL record",
        lineNumber,
        final,
      ),
    );
    return;
  }
  if (!isJsonObject(value)) return;
  if (lineNumber === 1 && parseTitleSlotLine(line) !== undefined) return;
  if (state.header === undefined && value.type === "session") {
    state.header = normalizeHeader(value);
    if (state.header !== undefined && state.logicalIndex !== 0) {
      state.warnings.push({
        code: "header_not_first",
        message: "Session header was not the first logical record",
        line: lineNumber,
      });
    }
  }
  state.logicalIndex += 1;
  if (value.type === "session") return;
  state.entryCount += 1;
  if (typeof value.id === "string") state.leafId = value.id;
  if (state.agent === null && value.type === "session_init" && typeof value.agent === "string") {
    state.agent = value.agent.length > 0 ? value.agent : null;
  }
  if (value.type === "custom" && value.customType === HELPER_DONE) state.sawSuccessfulYield = true;
  if (value.type !== "message" || !isJsonObject(value.message)) return;
  const message = value.message;
  state.endedNormally = message.role === "assistant" && message.stopReason === "stop";
  if (message.role === "assistant") {
    state.assistantStopReason = typeof message.stopReason === "string" ? message.stopReason : null;
    state.assistantError = typeof message.errorMessage === "string" ? message.errorMessage : null;
  }
  if (
    message.role === "toolResult" &&
    message.toolName === "yield" &&
    message.isError === false &&
    isJsonObject(message.details) &&
    message.details.status === "success"
  ) {
    state.sawSuccessfulYield = true;
  }
}

const copyOf = (state: Readonly<Accumulator>): Accumulator => ({
  ...state,
  warnings: [...state.warnings],
});

/**
 * Reads one worker transcript line by line and returns what its records say. With `prior` (where an earlier read of the
 * file stopped) only what was written since is read, while the file still holds the rest. `onRead` is called with the byte
 * count of each read. Throws when the file cannot be read.
 */
export async function readTranscriptFacts(
  file: string,
  prior?: TranscriptResume,
  onRead?: (bytes: number) => void,
): Promise<TranscriptRead> {
  let state: Accumulator = {
    lineNumber: 0,
    header: undefined,
    logicalIndex: 0,
    entryCount: 0,
    leafId: null,
    agent: null,
    sawSuccessfulYield: false,
    assistantStopReason: null,
    assistantError: null,
    endedNormally: false,
    warnings: [],
  };
  const handle = await openChatFile(file);
  const decoder = new StringDecoder("utf8");
  let carry = "";
  let offset = 0;
  let resume: TranscriptResume;
  let title: string | undefined;
  try {
    if (prior !== undefined && (await tailHashAt(handle, prior.offset)) === prior.tailHash) {
      state = copyOf(prior.state);
      offset = prior.offset;
    }
    const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
    for (let position = offset; ; ) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) break;
      onRead?.(bytesRead);
      const bytes = buffer.subarray(0, bytesRead);
      const lines = (carry + decoder.write(bytes)).split("\n");
      carry = lines.pop() ?? "";
      if (position === 0) title = parseTitleSlotLine(lines[0] ?? "")?.title;
      for (const line of lines) consumeLine(line, false, state);
      if (title && state.header !== undefined) {
        state.header = { ...state.header, title };
        title = undefined;
      }
      const newline = bytes.lastIndexOf(0x0a);
      if (newline !== -1) offset = position + newline + 1;
      position += bytesRead;
    }
    resume = { offset, tailHash: await tailHashAt(handle, offset), state: copyOf(state) };
    carry += decoder.end();
    if (carry.length > 0) consumeLine(carry, true, state);
  } finally {
    await handle.close();
  }
  if (state.header === undefined) {
    state.warnings.push({ code: "invalid_header", message: "No valid session header found" });
  }
  const facts: TranscriptFacts = {
    ...(state.header === undefined ? {} : { header: state.header }),
    entryCount: state.entryCount,
    leafId: state.leafId,
    agent: state.agent,
    sawSuccessfulYield: state.sawSuccessfulYield,
    assistantStopReason: state.assistantStopReason,
    assistantError: state.assistantError,
    endedNormally: state.endedNormally,
    warnings: state.warnings,
  };
  return { facts, resume };
}
