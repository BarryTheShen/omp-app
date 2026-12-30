/**
 * A pi chat's entries as the app's file has them (`chat-program/chat-file.ts`), and back. Each has the same id in both.
 *
 * What pi has of an entry and the app has no field for stands in the entry's `harness`. A kind of entry the app does not
 * know at all is an entry of the kind `custom` by the name of `pi`, with pi's own in it: the app passes over it.
 */

import { join } from "node:path";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ImageContent, SystemMessage, TextContent } from "@earendil-works/pi-ai";
import type { CompactionEntry, FileEntry, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { SessionEntry as AppEntry, ChatMessage, UserMessage } from "@omp-app/contracts/chat";
import { type ChatFile, type NewEntry, SPENT, WENT_BACK } from "../../chat-program/chat-file";
import { forModel } from "../../chat-program/for-model";
import { isHelperHead } from "../../chat-program/helpers";
import { asCalled, asTold, noticeOf } from "./forms";
import { Pictures } from "./pictures";

type WithoutBase<Entry> = Entry extends SessionEntry
  ? Omit<Entry, "id" | "parentId" | "timestamp">
  : never;
/** What pi says of an entry. */
export type PiEntry = WithoutBase<SessionEntry>;

/** What an entry's `harness` holds. */
interface OfPi {
  /**
   * The entry it follows in pi's session, where that is not the one before it in the file: the person's message stands
   * there first, and what pi puts before it (its instructions, a summary) comes after.
   */
  readonly follows?: string | null;
  readonly [field: string]: unknown;
}

/** The kind of the entries only pi knows. */
const PIS = "pi";
/** Those of the app's own whose last one is no state of a plugin's. */
const OURS: ReadonlySet<string> = new Set([PIS, SPENT, WENT_BACK]);

/** A new entry of pi's for the file. */
export function forFile(entry: PiEntry, follows?: string | null): NewEntry {
  const place: OfPi = follows === undefined ? {} : { follows };
  const more = (of: object): Pick<NewEntry, "harness"> => {
    const harness = { ...of, ...place };
    return Object.keys(harness).length === 0 ? {} : { harness };
  };
  switch (entry.type) {
    case "compaction": {
      const { type, summary, tokensBefore, ...rest } = entry;
      return { type, summary, tokensBefore, ...more(rest) };
    }
    case "branch_summary": {
      const { type, summary, ...rest } = entry;
      return { type, summary, ...more(rest) };
    }
    case "model_change":
      return { type: entry.type, model: `${entry.provider}/${entry.modelId}`, ...more({}) };
    case "thinking_level_change":
    case "custom":
      return { ...entry, ...more({}) };
    case "custom_message": {
      const { harness, ...notice } = noticeOf(entry);
      return { ...notice, ...more(harness ?? {}) } as NewEntry;
    }
    case "usage":
      return { type: "custom", customType: SPENT, data: entry, ...more({}) };
    case "message":
      if (entry.message.role === "bashExecution")
        return { type: "message", message: entry.message as ChatMessage, ...more({}) };
      break;
  }
  return { type: "custom", customType: PIS, data: entry, ...more({}) };
}

/**
 * What pi is given of a chat that goes on: what counts since the last summary, and, wherever they stand, the last entry of
 * each kind that a plugin builds itself up from again and what the chat is set to. `before`: only what came before this
 * entry.
 */
export async function forPi(file: ChatFile, before?: string): Promise<FileEntry[]> {
  const end = file.entries.findLastIndex(({ id }) => id === before);
  const entries = sinceSummary(inPisOrder(end < 0 ? file.entries : file.entries.slice(0, end)));
  const found: FileEntry[] = [
    {
      type: "session",
      version: 3,
      id: file.id,
      timestamp: new Date().toISOString(),
      cwd: file.folder,
    },
  ];
  let parentId: string | null = null;
  const add = (entry: PiEntry, { id, timestamp }: Pick<AppEntry, "id" | "timestamp">): void => {
    found.push({ ...entry, id, parentId, timestamp } as SessionEntry);
    parentId = id;
  };
  const summary = entries.findLast((entry) => entry.type === "compaction");
  // The instructions and tools as they were then: pi reads which tools a chat has from the first of these on.
  const { systemMessage } = ofPi(summary) as { readonly systemMessage?: SystemMessage };
  if (summary !== undefined && systemMessage !== undefined)
    add({ type: "message", message: systemMessage }, { ...summary, id: `${summary.id}-before` });
  const pictures = picturesOf(file);
  for (const entry of entries) {
    const said = await fromFile(entry, file, pictures);
    if (said !== null) add(said, entry);
  }
  return found;
}

/** The chat's pictures as its models get them. */
export const picturesOf = (file: ChatFile): Pictures =>
  new Pictures(join(file.helpers, "pictures"));

/** Of a chat that was summed up, what `forPi` gives pi; in the order of the file. */
export function counting(entries: readonly AppEntry[]): readonly AppEntry[] {
  const counted = new Set(sinceSummary(inPisOrder(entries)));
  return entries.filter((entry) => counted.has(entry));
}

/** The first entry that the chat's last summary left as it was. */
export const keptFrom = ({ entries }: ChatFile): string =>
  `${ofPi(entries.findLast(({ type }) => type === "compaction")).firstKeptEntryId}`;

const ofPi = (entry: object | undefined): OfPi =>
  (entry as { readonly harness?: OfPi } | undefined)?.harness ?? {};

/** The entries in the order pi made them. */
function inPisOrder(entries: readonly AppEntry[]): AppEntry[] {
  const ordered: AppEntry[] = [];
  for (const entry of entries) {
    const { follows } = ofPi(entry);
    if (follows === undefined) ordered.push(entry);
    else ordered.splice(ordered.findLastIndex(({ id }) => id === follows) + 1, 0, entry);
  }
  return ordered;
}

function sinceSummary(entries: readonly AppEntry[]): AppEntry[] {
  const summary = entries.findLastIndex((entry) => entry.type === "compaction");
  if (summary < 0) return [...entries];
  const { firstKeptEntryId } = ofPi(entries[summary]);
  const kept = entries.findIndex(({ id }) => id === firstKeptEntryId);
  const from = kept < 0 ? summary : kept;
  const last = new Map<string, AppEntry>();
  for (const entry of entries.slice(0, from)) {
    const kind = lastOf(entry);
    if (kind !== undefined) last.set(kind, entry);
  }
  return [...last.values(), ...entries.slice(from)];
}

/** The kind of an entry whose last one counts wherever it stands: a plugin's own, and what the chat is set to. */
function lastOf(entry: AppEntry): string | undefined {
  switch (entry.type) {
    case "custom":
      return OURS.has(entry.customType) ? undefined : `custom ${entry.customType}`;
    case "model_change":
    case "thinking_level_change":
      return entry.type;
    default:
      // Which kind of helper it is a transcript of: a helper's summary must not make another one of it.
      return isHelperHead(entry) ? "head" : undefined;
  }
}

/** An entry as pi made it; null for one that is the app's alone. */
async function fromFile(
  entry: AppEntry,
  { path }: ChatFile,
  pictures: Pictures,
): Promise<PiEntry | null> {
  const { follows: _, ...pis } = ofPi(entry);
  switch (entry.type) {
    case "message":
      return { type: "message", message: await messageForPi(entry.message, path, pictures) };
    case "compaction": {
      const { type, summary, tokensBefore } = entry;
      return { ...(pis as unknown as CompactionEntry), type, summary, tokensBefore };
    }
    case "branch_summary":
      return { fromId: "root", ...pis, type: entry.type, summary: entry.summary };
    case "model_change": {
      const slash = entry.model.indexOf("/");
      return {
        type: entry.type,
        provider: entry.model.slice(0, slash),
        modelId: entry.model.slice(slash + 1),
      };
    }
    case "thinking_level_change":
      return { type: entry.type, thinkingLevel: entry.thinkingLevel ?? "off" };
    case "custom":
      if (entry.customType === PIS || entry.customType === SPENT) return entry.data as PiEntry;
      if (entry.customType === WENT_BACK) return null;
      return { type: entry.type, customType: entry.customType, data: entry.data };
    case "custom_message": {
      const { type, customType, content, details, display } = entry;
      const told = asTold({ customType, content, details, display, harness: pis });
      return { type, ...told } as PiEntry;
    }
    default:
      return null;
  }
}

async function messageForPi(
  message: ChatMessage,
  chatFile: string,
  pictures: Pictures,
): Promise<AgentMessage> {
  if (message.role === "user") return asGiven(message, chatFile, pictures);
  return asCalled(message) as AgentMessage;
}

/** A person's message as pi was given it (`forModel`), a large picture as small as pi made it. */
async function asGiven(
  message: UserMessage,
  chatFile: string,
  pictures: Pictures,
): Promise<AgentMessage> {
  const { content, timestamp } = message;
  const parts = typeof content === "string" ? [{ type: "text" as const, text: content }] : content;
  const said: (TextContent | ImageContent)[] = [];
  const notes: string[] = [];
  for (const part of parts) {
    if (part.type === "text") {
      said.push({ type: "text", text: forModel(part.text, chatFile) });
      continue;
    }
    const made = await pictures.forModel(part);
    if (made === null) {
      notes.push("[Image omitted: could not be resized below the inline image size limit.]");
      continue;
    }
    said.push({ type: "image", data: made.data, mimeType: made.mimeType });
    if (made.note !== undefined) notes.push(made.note);
  }
  const [first] = said;
  if (notes.length > 0 && first?.type === "text")
    said[0] = { type: "text", text: `${first.text}\n\n${notes.join("\n")}` };
  return { role: "user", content: said, timestamp };
}
