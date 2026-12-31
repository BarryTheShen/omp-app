/**
 * What was said in another chat of the person's, for an agent that looks into it by `session://<id>`: the address that the
 * words with a named chat give (`READING_A_CHAT`). omp has it for its own chats; this is for the other programs' agents, and
 * for omp's where the chat is another program's.
 */
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  type Entry,
  inWords,
  LAST_MESSAGES_TYPE,
  type LastMessage,
  lastMessages,
} from "./last-messages";

/** Tells a chat's program where the chats of every program lie: a list of folders, in JSON. */
export const CHATS_VARIABLE = "OMP_APP_CHATS";

export const chatFolders = (env: Readonly<Record<string, string | undefined>>): readonly string[] =>
  JSON.parse(env[CHATS_VARIABLE] ?? "[]");

/** How much of a chat's file is read, from its end: one that goes on for months has gigabytes. */
export const NEWEST_BYTES = 64 * 1024 * 1024;
/** After so many letters the program goes on with what else it does. */
const PIECE = 4 * 1024 * 1024;

export interface ChatOnDisk {
  readonly path: string;
  readonly size: number;
}

/** The chat with this id, or the only one whose id begins so, by its file's name (`<when it began>_<id>.jsonl`). */
export async function chatById(folders: readonly string[], id: string): Promise<ChatOnDisk | null> {
  if (id === "") return null;
  const wanted = id.toLowerCase();
  const found: string[] = [];
  // What is no folder has no list.
  for (const folder of folders)
    for (const project of await readdir(folder).catch(() => []))
      for (const name of await readdir(join(folder, project)).catch(() => []))
        if (name.endsWith(".jsonl") && name.slice(name.lastIndexOf("_") + 1).startsWith(wanted))
          found.push(join(folder, project, name));
  const path =
    found.find((each) => each.endsWith(`_${wanted}.jsonl`)) ??
    (found.length === 1 ? found[0] : undefined);
  return path === undefined ? null : { path, size: (await stat(path)).size };
}

/** The entries in the last `bytes` of a chat's file. */
export async function newestEntries<Kind>(
  { path, size }: ChatOnDisk,
  bytes = NEWEST_BYTES,
): Promise<Kind[]> {
  const from = Math.max(0, size - bytes);
  const text = await Bun.file(path).slice(from).text();
  const entries: Kind[] = [];
  // The first line began before that.
  let at = from === 0 ? 0 : text.indexOf("\n") + 1;
  let rested = at;
  while (at < text.length) {
    const end = text.indexOf("\n", at);
    const line = text.slice(at, end === -1 ? text.length : end);
    at += line.length + 1;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // The last one, on its way into the file, or one that a full disk cut off.
    }
    if (at - rested < PIECE) continue;
    rested = at;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return entries;
}

/** From which turn to which, counted from 1; the last is -1. */
export type Turns = readonly [from: number, to: number];

/** The turns an address asks for: one (`-1`) or a range (`-5,-1`). */
export function turnsOf(text: string): Turns {
  const [, from, to] = /^(-?\d+)(?:,(-?\d+))?$/.exec(text.trim()) ?? [];
  if (from === undefined)
    throw new Error(
      `session:// takes turns as one, like -1, or as a range, like -5,-1, not "${text}".`,
    );
  return [Number(from), Number(to ?? from)];
}

interface ChatEntry extends Entry {
  readonly parentId?: string | null;
}

/** What the chat goes by: its last entry and those before it, each by the one that follows it. Not what it went back from. */
function branchOf(entries: readonly ChatEntry[]): readonly ChatEntry[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const branch: ChatEntry[] = [];
  for (let entry = entries.at(-1); entry !== undefined; entry = byId.get(entry.parentId ?? "")) {
    branch.push(entry);
    byId.delete(entry.id);
  }
  return branch.reverse();
}

const ALL = {
  messages: Number.POSITIVE_INFINITY,
  ofThePerson: Number.POSITIVE_INFINITY,
  chars: Number.POSITIVE_INFINITY,
};

/** Its messages by turns: each begins with one of the person's. */
function turnsIn(messages: readonly LastMessage[]): LastMessage[][] {
  const turns: LastMessage[][] = [];
  for (const message of messages) {
    if (message.by !== "chat" || turns.length === 0) turns.push([]);
    turns.at(-1)?.push(message);
  }
  return turns;
}

/** These turns of a chat, or all, in words: what was said, without the chat's steps. */
export async function saidIn(
  chat: ChatOnDisk,
  id: string,
  turns: Turns = [1, -1],
  bytes = NEWEST_BYTES,
): Promise<string> {
  const entries = await newestEntries<ChatEntry>(chat, bytes);
  // A summary repeats the messages before it, which stand in the file as they were.
  const own = branchOf(entries).filter(({ customType }) => customType !== LAST_MESSAGES_TYPE);
  const all = turnsIn(lastMessages(own, null, ALL));
  const [from, to] = turns.map((turn) => (turn < 0 ? all.length + 1 + turn : turn)) as [
    number,
    number,
  ];
  const first = Math.max(1, from);
  const shown = all.slice(first - 1, Math.max(0, to));
  const last = first + shown.length - 1;
  const which =
    shown.length === 0
      ? `has no such turn: it has ${all.length}`
      : `turn${shown.length === 1 ? "" : "s"} ${first === last ? first : `${first} to ${last}`} of ${all.length}, without its steps`;
  const since = entries[0]?.timestamp?.slice(0, 16).replace("T", " ");
  const where =
    chat.size <= bytes
      ? `Its file, with all else: ${chat.path}`
      : `Its file is too long to be read whole (${(chat.size / 1e9).toFixed(1)} GB): the turns are counted from ${since} UTC on, and what was said before that is found by a search in it: ${chat.path}`;
  return [`Chat ${id}, ${which}. ${where}`, inWords(shown.flat(), "The agent there")]
    .filter(Boolean)
    .join("\n\n");
}
