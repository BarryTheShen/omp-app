import type { AppClient } from "@omp-app/client";
import { type WorkThreadSummary, WorkThreadsPort } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { waitsOnYou } from "./threads";

/**
 * Workbench's search (#146), as a repository's issue search: words, and filters typed among them, `kind:bug`,
 * `tag:ios`, `is:waiting` (a question waits on you). The Filter menu writes the same words, so the box always says what
 * the list shows.
 */
export interface ThreadQuery {
  /** The words left once the filters are taken out, as typed. */
  readonly words: string;
  /** Any of these kinds; none: every kind. */
  readonly kinds: readonly string[];
  /** Every one of these tags. */
  readonly tags: readonly string[];
  /** Only threads with a question waiting on you. */
  readonly waiting: boolean;
}

const FILTER = /^(kind|tag|is):(\S+)$/i;

export function parseQuery(text: string): ThreadQuery {
  const kinds: string[] = [];
  const tags: string[] = [];
  const words: string[] = [];
  let waiting = false;
  for (const token of text.split(/\s+/).filter((one) => one !== "")) {
    const filter = FILTER.exec(token);
    const value = filter?.[2]?.toLowerCase() ?? "";
    if (filter?.[1]?.toLowerCase() === "kind") kinds.push(value);
    else if (filter?.[1]?.toLowerCase() === "tag") tags.push(value);
    else if (filter?.[1]?.toLowerCase() === "is" && value === "waiting") waiting = true;
    else words.push(token);
  }
  return { words: words.join(" "), kinds, tags, waiting };
}

/** Whether nothing is asked: the list shows as without a search. */
export const emptyQuery = (query: ThreadQuery): boolean =>
  query.words === "" && query.kinds.length === 0 && query.tags.length === 0 && !query.waiting;

/**
 * Whether a thread is one the query asks for. `found`: the ids the server found for the words (its `search` reads every
 * entry); null while it has not answered, when the title, the tags and the latest words stand in.
 */
export function matchesQuery(
  thread: WorkThreadSummary,
  query: ThreadQuery,
  found: ReadonlySet<string> | null,
): boolean {
  if (query.kinds.length > 0 && !query.kinds.includes(thread.kind)) return false;
  const tags = thread.tags ?? [];
  if (!query.tags.every((tag) => tags.includes(tag))) return false;
  if (query.waiting && !waitsOnYou(thread)) return false;
  if (query.words === "") return true;
  if (found !== null) return found.has(thread.id);
  const text = [thread.title, ...tags, thread.last?.text ?? ""].join("\n").toLowerCase();
  return query.words
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** The text with a filter word added, or taken out when it is there (the Filter menu's checkboxes). */
export function toggleFilter(text: string, token: string): string {
  const tokens = text.split(/\s+/).filter((one) => one !== "");
  const at = tokens.findIndex((one) => one.toLowerCase() === token.toLowerCase());
  const next = at === -1 ? [...tokens, token] : tokens.filter((_, index) => index !== at);
  return next.join(" ") + (next.length > 0 && at === -1 ? " " : "");
}

/** Whether the text holds a filter word. */
export const hasFilter = (text: string, token: string): boolean =>
  text.split(/\s+/).some((one) => one.toLowerCase() === token.toLowerCase());

/** The server's ids for the words (every entry searched), a moment after the typing stops; null until it answers. */
export function useThreadSearch(client: AppClient, words: string): ReadonlySet<string> | null {
  const [found, setFound] = useState<{ words: string; ids: ReadonlySet<string> } | null>(null);
  useEffect(() => {
    if (words === "") return;
    let live = true;
    const timer = setTimeout(() => {
      client
        .port(WorkThreadsPort)
        .search({ query: words })
        .then(({ ids }) => {
          if (live) setFound({ words, ids: new Set(ids) });
        })
        .catch(() => undefined);
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, words]);
  return found !== null && found.words === words ? found.ids : null;
}
