import type { AppClient } from "@omp-app/client";
import { type ChatHelpers, StatusPort, type StatusScope, type ThreadId } from "@omp-app/contracts";
import { useEffect, useRef } from "react";
import type { StatusKeep } from "../status/feed";

/** After the list has its numbers, or they change, it waits this long: many helpers start and end together. */
const AHEAD_AFTER_MS = 250;

/** What a chat's line tells of who works in it: what was read at another mark is out of date. */
const markOf = ({ working, at }: ChatHelpers): string => `${working} ${at ?? ""}`;

/**
 * Who works in each chat, as it was read last. It is read ahead as the list says that a chat has some at work, and again
 * as they change, so that the press that unfolds them shows them at once: each press took a round trip before, 0.4 s on
 * a far line (Jan 2).
 */
export class KeptHelpers implements StatusKeep {
  readonly #client: AppClient;
  readonly #sections = new Map<StatusScope, Record<string, unknown>>();
  /** What each chat's line said as they were read ahead. */
  readonly #readAt = new Map<ThreadId, string>();
  readonly #due = new Map<ThreadId, ChatHelpers>();
  #reading = false;

  constructor(client: AppClient) {
    this.#client = client;
  }

  load(scope: StatusScope): Record<string, unknown> | null {
    return this.#sections.get(scope) ?? null;
  }

  /** Only who works: the chat's other sections are its own view's. */
  save(scope: StatusScope, { subagents }: Record<string, unknown>): void {
    if (subagents !== undefined) this.#sections.set(scope, { subagents });
  }

  /** Reads who works in these chats, one chat after the other, where their line says something else than last time. */
  readAhead(chats: ReadonlyMap<ThreadId, ChatHelpers>): void {
    for (const id of this.#readAt.keys())
      if (!chats.has(id)) {
        this.#readAt.delete(id);
        this.#sections.delete(`chat:${id}`);
      }
    for (const [id, chat] of chats)
      if (this.#readAt.get(id) !== markOf(chat)) this.#due.set(id, chat);
    if (!this.#reading) void this.#readDue();
  }

  async #readDue(): Promise<void> {
    if (!this.#client.hasCapability("host.status")) return;
    this.#reading = true;
    for (const [id, chat] of this.#due) {
      this.#due.delete(id);
      const scope: StatusScope = `chat:${id}`;
      try {
        this.save(scope, (await this.#client.port(StatusPort).read({ scope })).sections);
        this.#readAt.set(id, markOf(chat));
      } catch {
        // They are read as they are unfolded, as before.
      }
    }
    this.#reading = false;
  }
}

const books = new WeakMap<AppClient, KeptHelpers>();

export function keptHelpers(client: AppClient): KeptHelpers {
  const known = books.get(client) ?? new KeptHelpers(client);
  books.set(client, known);
  return known;
}

/**
 * Reads who works in the list's chats ahead while somebody can see the list, and once before (`watched`: the phone's list
 * stays drawn in its shut drawer).
 */
export function useHelpersAhead(
  client: AppClient,
  counts: ReadonlyMap<ThreadId, ChatHelpers>,
  watched = true,
): void {
  const begun = useRef(false);
  useEffect(() => {
    if (!watched && begun.current) return;
    const soon = setTimeout(() => {
      begun.current ||= counts.size > 0;
      keptHelpers(client).readAhead(counts);
    }, AHEAD_AFTER_MS);
    return () => clearTimeout(soon);
  }, [client, counts, watched]);
}
