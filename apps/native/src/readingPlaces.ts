/**
 * Where the person was reading in each chat they left away from its end: the row at the top of the screen and how far
 * down into it the screen's top was. On the phone, so that it is there after iOS ended the app too (it does so daily);
 * a chat left at its end has none.
 */
import { File, Paths } from "expo-file-system";
import type { TranscriptRow } from "../../ui/src/chat/rows";

export interface KeptPlace {
  /** The row's key. */
  readonly key: string;
  /**
   * A tool call the row draws, for a row of calls: its key is made anew when the chat opens, from the calls read by
   * then.
   */
  readonly call?: string;
  readonly into: number;
}

/** The chats a place is kept of; the one left longest ago goes first. */
const KEPT = 20;
const file = () => new File(Paths.document, "reading-places.json");
/** By chat, the newest last. Null until read. */
let places: Map<string, KeptPlace> | null = null;

function all(): Map<string, KeptPlace> {
  if (places !== null) return places;
  try {
    const on = file();
    places = new Map(on.exists ? (JSON.parse(on.textSync()) as [string, KeptPlace][]) : []);
  } catch {
    // Not readable: every chat opens at its end, as one never left does.
    places = new Map();
  }
  return places;
}

export const readingPlaceOf = (threadId: string): KeptPlace | null => all().get(threadId) ?? null;

/** Keeps where a chat is being read; null: at its end. */
export function keepReadingPlace(threadId: string, place: KeptPlace | null): void {
  const kept = all();
  const was = kept.get(threadId);
  if (place === null ? was === undefined : was?.key === place.key && was.into === place.into)
    return;
  kept.delete(threadId);
  if (place !== null) kept.set(threadId, place);
  for (const oldest of [...kept.keys()].slice(0, -KEPT)) kept.delete(oldest);
  try {
    void file().write(JSON.stringify([...kept]));
  } catch {
    // Kept for this run of the app only.
  }
}

/** The calls a row draws, first to last. */
function callsOf(row: TranscriptRow): readonly string[] {
  if (row.kind === "toolgroup")
    return row.items.flatMap((item) => (item.kind === "call" ? [item.id] : []));
  if (row.kind === "tools") return row.tools.map((tool) => tool.toolCallId);
  if (row.kind !== "entry" || row.entry.type !== "message") return [];
  const { message } = row.entry;
  return message.role === "assistant"
    ? message.content.flatMap((block) => (block.type === "toolCall" ? [block.id] : []))
    : [];
}

/** The place `into` points down into `row`. */
export function placeIn(row: TranscriptRow, into: number): KeptPlace {
  // A reply being read while it is written has the finished one's key by the next opening.
  const key = row.key.replace(/^live:stream:/, "m:assistant:");
  const call = row.kind === "toolgroup" || row.kind === "tools" ? callsOf(row)[0] : undefined;
  return { key, into, ...(call === undefined ? {} : { call }) };
}

/** Which of `rows` the place is in; -1 while none is. */
export function rowOfPlace(rows: readonly TranscriptRow[], { key, call }: KeptPlace): number {
  if (call !== undefined) return rows.findIndex((row) => callsOf(row).includes(call));
  return rows.findIndex((row) => row.key === key);
}

/** Forgets what was read this launch, for tests. */
export function forgetReadPlaces(): void {
  places = null;
}
