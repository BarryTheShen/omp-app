/**
 * A chat's older messages kept on the phone, for scrolling up: what was read once, or ahead of the reader, shows at once
 * and is not read over the link again (117 of 195 loads took over 3 s on the owner's link, 2026-12-22, and each open of a
 * chat read the same ones again). `chatCache.ts` keeps each chat's newest entries; here are the parts before them, a
 * file each, named by the entry the part comes before, so one part leads to the next. omp never changes an entry it
 * wrote, nor what is before it, so a part stays true. The files are under iOS's `Caches/`, which it may clear.
 */
import type { SessionEntryWindow } from "@omp-app/contracts";
import { Directory, File, Paths } from "expo-file-system";

/** A stretch of a chat's entries, oldest first, and what is above it. */
export type KeptEntries = Pick<
  SessionEntryWindow,
  "entries" | "hasOlder" | "oldestId" | "olderEntries"
>;

/** How much of one chat's history is kept; past it the oldest parts go. */
export const HISTORY_BYTES = 4 * 1024 * 1024;

interface Part {
  /**
   * The entry it comes right before; null for a chat's newest entries of an earlier time, once more came than one read
   * brings: what lies between is not read yet, and the read that reaches them joins them (`keep`).
   */
  readonly before: string | null;
  readonly file: string;
  readonly oldest: string;
  readonly hasOlder: boolean;
  /** The times (ms since the epoch) between which its entries lie. */
  readonly from: number;
  readonly to: number;
  readonly bytes: number;
}

const folder = new Directory(Paths.cache, "chat-history");
/** Each chat's parts, once read this launch. */
const known = new Map<string, Part[]>();

function timeOf(entry: Record<string, unknown> | undefined): number {
  const at = (entry?.message as { readonly timestamp?: unknown } | undefined)?.timestamp;
  return typeof at === "number" ? at : Date.parse(String(entry?.timestamp));
}

function readFile<T>(name: string): T | null {
  try {
    const file = new File(folder, name);
    return file.exists ? (JSON.parse(file.textSync()) as T) : null;
  } catch {
    return null;
  }
}

function writeFile(name: string, text: string): void {
  if (!folder.exists) folder.create({ intermediates: true });
  new File(folder, name).write(text);
}

function removeFile(name: string): void {
  try {
    const file = new File(folder, name);
    if (file.exists) file.delete();
  } catch {
    // Left on the phone; nothing names it any more.
  }
}

/** One chat's history; `name` tells the chat and its server apart in file names. */
export function chatHistory(name: string) {
  const listFile = `${name}~parts.json`;
  const parts = (): readonly Part[] => {
    let list = known.get(name);
    if (list === undefined) {
      list = readFile<Part[]>(listFile) ?? [];
      known.set(name, list);
    }
    return list;
  };
  const setParts = (list: Part[]): void => {
    known.set(name, list);
    writeFile(listFile, JSON.stringify(list));
  };
  const add = (before: string | null, window: KeptEntries): void => {
    if (window.entries.length === 0 || window.oldestId === null) return;
    const text = JSON.stringify(window);
    const newest = window.entries.at(-1);
    const file = `${name}~${encodeURIComponent(before ?? `end-${String(newest?.id)}`)}.json`;
    writeFile(file, text);
    const times = window.entries.map(timeOf).filter(Number.isFinite);
    const part: Part = {
      before,
      file,
      oldest: window.oldestId,
      hasOlder: window.hasOlder,
      from: Math.min(...times),
      to: Math.max(...times),
      bytes: text.length,
    };
    const list = [...parts().filter((each) => each.file !== file), part];
    // The newest are the likeliest to be scrolled to again.
    list.sort((a, b) => b.to - a.to);
    let used = 0;
    const fits = list.filter((each) => {
      used += each.bytes;
      return used <= HISTORY_BYTES;
    });
    for (const dropped of list) if (!fits.includes(dropped)) removeFile(dropped.file);
    setParts(fits);
  };
  const drop = (part: Part): void => {
    removeFile(part.file);
    setParts(parts().filter((each) => each !== part));
  };
  /** A part's entries; null (and forgotten) when iOS cleared its file. */
  const read = (part: Part): KeptEntries | null => {
    const window = readFile<KeptEntries>(part.file);
    if (window === null) drop(part);
    return window;
  };
  return {
    /** The entries kept from before entry `before`, or null when they are not on the phone. */
    before(before: string): KeptEntries | null {
      const part = parts().find((each) => each.before === before);
      return part === undefined ? null : read(part);
    },
    /**
     * Keeps the entries read from before entry `before`. When they reach into a part kept from elsewhere (the chat's end
     * of an earlier time), what that part holds before them is their next part, so nothing of it is read again.
     */
    keep(before: string, window: KeptEntries): void {
      add(before, window);
      const oldest = window.oldestId;
      if (oldest === null || parts().some((each) => each.before === oldest)) return;
      const at = timeOf(window.entries[0]);
      for (const part of parts()) {
        if (part.before === before || at < part.from || at > part.to) continue;
        const held = read(part);
        const place = held?.entries.findIndex((entry) => entry.id === oldest) ?? -1;
        if (held === null || place === -1) continue;
        if (part.before === null) drop(part);
        if (place > 0) add(oldest, { ...held, entries: held.entries.slice(0, place) });
        return;
      }
    },
    /** Keeps a chat's newest entries of now, before a window that does not reach them takes their place. */
    keepEnd(window: KeptEntries): void {
      add(null, window);
    },
    /**
     * Going up from entry `from`, part by part: how much of it is on the phone, and the entry what is missing comes
     * before (null: the phone has it to the chat's start).
     */
    reach(from: string): { readonly bytes: number; readonly missing: string | null } {
      let bytes = 0;
      let at = from;
      for (let steps = parts().length; steps >= 0; steps -= 1) {
        const part = parts().find((each) => each.before === at);
        if (part === undefined) break;
        bytes += part.bytes;
        if (!part.hasOlder) return { bytes, missing: null };
        at = part.oldest;
      }
      return { bytes, missing: at };
    },
    /** Lets go of the chat's history, when the phone no longer keeps the chat. */
    forget(): void {
      for (const part of parts()) removeFile(part.file);
      known.delete(name);
      removeFile(listFile);
    },
  };
}

export type ChatHistory = ReturnType<typeof chatHistory>;

/** Forgets what was read this launch: the server it is of was left (or a test's relaunch). */
export function forgetLoadedHistory(): void {
  known.clear();
}
