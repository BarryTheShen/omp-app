import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  type SessionFile,
  SessionFileStore,
  type SessionListResult,
  type ThreadId,
} from "@omp-app/contracts";
import { useEffect, useMemo, useState } from "react";
import { noteHarnesses } from "../chat/harness";
import { noteSavedTitles } from "../chat/savedTitles";
import { type ListServer, listArgs } from "./listArgs";
import { titleOf } from "./title";

/** The pages a search reads the older chats in: the most the server gives at once. */
const PAGE = 100;

/** The list's first page, as far as the chats after it go. */
type FirstPage = Pick<SessionListResult, "sessions" | "nextCursor">;

interface Older {
  /**
   * The chats older than the list's first page, read by `readOlder` for a search: the list shows the newest 50, and a
   * search for an older chat's title found nothing (live test, round 6). Read page by page; `readingOlder` while it is.
   */
  readonly older: readonly SessionFile[];
  readonly readingOlder: boolean;
}

export interface OlderChats extends Older {
  /** Reads the chats past the first page again, from where it ended; a read under way gives way to it. */
  readonly readOlder: () => void;
}

const NONE: Older = { older: [], readingOlder: false };

/**
 * The chats newer ones pushed over the end of the list's first page between two reads of it: what was read of the older
 * chats from where the page ended before does not hold them, and the page no longer does.
 */
function pushedOver(before: FirstPage | null, now: FirstPage): readonly SessionFile[] {
  const end = now.sessions.at(-1)?.updatedAt;
  if (before === null || now.nextCursor === null || end === undefined) return [];
  const listed = new Set(now.sessions.map((session) => session.id));
  return before.sessions.filter((session) => !listed.has(session.id) && session.updatedAt < end);
}

/** Lists of chats as one; a chat in several of them is taken from the first. */
function joined(...lists: readonly (readonly SessionFile[])[]): readonly SessionFile[] {
  const chats = new Map<string, SessionFile>();
  for (const session of lists.flat()) if (!chats.has(session.id)) chats.set(session.id, session);
  return [...chats.values()];
}

/** Reads one folder's older chats for the searches in its list; `tell` hears what it has. */
export class OlderReader {
  #now = NONE;
  #first: FirstPage | null = null;
  /** The chats pushed over the first page's end since the read of the older ones began. */
  #pushed: readonly SessionFile[] = [];
  /** The read under way; a newer one, or `stop`, ends it. */
  #reads = 0;
  /** Those deleted here: a read begun before may still name them. */
  readonly #dropped = new Set<ThreadId>();

  readonly #client: Pick<AppClient, "port"> & ListServer;
  readonly #folder: FolderPath | null;
  readonly #tell: (now: Older) => void;

  constructor(
    client: Pick<AppClient, "port"> & ListServer,
    folder: FolderPath | null,
    tell: (now: Older) => void,
  ) {
    this.#client = client;
    this.#folder = folder;
    this.#tell = tell;
  }

  /** The list's first page was read. */
  readonly firstPage = (page: FirstPage): void => {
    const over = pushedOver(this.#first, page);
    const searchWaits = this.#first === null && this.#now.readingOlder;
    this.#first = page;
    if (searchWaits) this.read();
    if (over.length === 0) return;
    this.#pushed = joined(over, this.#pushed);
    this.#say(joined(over, this.#now.older), this.#now.readingOlder);
  };

  readonly read = (): void => {
    const read = ++this.#reads;
    // Before the first page is there, nobody knows where it ends: the read begins with it.
    if (this.#folder === null || this.#first === null) {
      this.#say(this.#now.older, true);
      return;
    }
    this.#pushed = [];
    void this.#pages(read, this.#folder, this.#first.nextCursor);
  };

  readonly stop = (): void => {
    this.#reads += 1;
  };

  /** Takes a deleted chat out. */
  readonly drop = (id: ThreadId): void => {
    this.#dropped.add(id);
    this.#say(this.#now.older, this.#now.readingOlder);
  };

  async #pages(
    read: number,
    folder: FolderPath,
    from: SessionListResult["nextCursor"],
  ): Promise<void> {
    // What the last search read stands until the end: only then is it known which of those chats are gone.
    const before = this.#now.older;
    const found: SessionFile[] = [];
    this.#say(before, from !== null);
    try {
      for (let cursor = from; cursor !== null; ) {
        const page = await this.#client
          .port(SessionFileStore)
          .listSessions({ folder, cursor, limit: PAGE, ...listArgs(this.#client) });
        if (read !== this.#reads) return;
        found.push(...page.sessions.map((session) => ({ ...session, subagents: [] })));
        noteHarnesses(page.sessions);
        // Each page as it comes: the first older matches show while the rest are read.
        this.#say(joined(found, this.#pushed, before), true);
        // An older chat opened from a search is named as the list names it: the phone's top bar showed "New chat" (live
        // test, phone round 8).
        noteSavedTitles(page.sessions.map((session) => [session.id, titleOf(session)] as const));
        cursor = page.nextCursor;
      }
      this.#say(joined(found, this.#pushed), false);
    } catch {
      // A page that failed ends the read: the chats found so far stay searchable.
      if (read === this.#reads) this.#say(this.#now.older, false);
    }
  }

  #say(chats: readonly SessionFile[], readingOlder: boolean): void {
    const older = chats.some(({ id }) => this.#dropped.has(id))
      ? chats.filter(({ id }) => !this.#dropped.has(id))
      : chats;
    if (older === this.#now.older && readingOlder === this.#now.readingOlder) return;
    this.#now = { older, readingOlder };
    this.#tell(this.#now);
  }
}

/**
 * A folder's older chats for a search. `firstPage` is to hear of each read of the list's first page, `drop` of a chat
 * deleted here.
 */
export function useOlderChats(
  client: AppClient,
  folder: FolderPath | null,
): OlderChats & Pick<OlderReader, "firstPage" | "drop"> {
  const [now, setNow] = useState(NONE);
  const reader = useMemo(() => new OlderReader(client, folder, setNow), [client, folder]);
  useEffect(() => {
    setNow(NONE);
    return reader.stop;
  }, [reader]);
  return { ...now, readOlder: reader.read, firstPage: reader.firstPage, drop: reader.drop };
}
