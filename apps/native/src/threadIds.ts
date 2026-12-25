/**
 * A Workbench thread's id written in a text (a reply's "thread mx7y5amsdbdvu2", an id in code) as a link to it
 * (`omp-thread:<id>`, which `ThreadLinks` opens), as the web app's Markdown does (`ThreadIdsContext`). Only the ids of
 * threads the app knows: any other word of letters and digits stays text. Code blocks, and the words of links already
 * there, are left as they are.
 */
import type { WorkThreadList, WorkThreadSummary } from "@omp-app/contracts";
import { createContext } from "react";
import { threadIdsOf } from "../../ui/src/panels/workbench/knownThreads";
import { keepSameSet } from "../../ui/src/same";

/** The ids of the threads the app knows, for the texts inside; null: no ids are linked. */
export const KnownThreadsContext = createContext<ReadonlySet<string> | null>(null);

/** The ids of the threads the list knows, the same set for as long as they are the same (`keepSameSet`). */
export function knownIds(): (list: WorkThreadList | null) => ReadonlySet<string> {
  let read: WorkThreadList | null | undefined;
  let known: ReadonlySet<string> = new Set();
  return (list) => {
    if (list === read) return known;
    known = keepSameSet(known, threadIdsOf(list));
    read = list;
    return known;
  };
}

/** A fenced code block, kept whole. */
const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[^\n]*(?:\n|$)|$)/gm;
/** A code span, a link (or image) already written, or a word that could be an id. */
const INLINE =
  /(`+)([^`]*?)\1|!?\[[^\]]*\]\([^)]*\)|(?<![\p{L}\p{N}_])[a-z0-9]{6,32}(?![\p{L}\p{N}_])/gu;

function linkInline(text: string, known: ReadonlySet<string>): string {
  return text.replace(
    INLINE,
    (match: string, ticks: string | undefined, code: string | undefined) => {
      if (ticks !== undefined)
        return known.has(code ?? "") ? `[${match}](omp-thread:${code})` : match;
      return known.has(match) ? `[${match}](omp-thread:${match})` : match;
    },
  );
}

export function linkThreadIds(text: string, known: ReadonlySet<string> | null): string {
  if (known === null || known.size === 0) return text;
  let out = "";
  let at = 0;
  for (const fence of text.matchAll(FENCE)) {
    out += linkInline(text.slice(at, fence.index), known) + fence[0];
    at = fence.index + fence[0].length;
  }
  return out + linkInline(text.slice(at), known);
}

/** What the server writes in a thread that was split, over the titles of its pieces, one in a line. */
const SPLIT = "Split into sub-threads:\n";
/** The pieces are opened one after the other, right before that is written. */
const SPLIT_WITHIN_MS = 60_000;

/**
 * An entry's words with each piece of a split thread as a link to it: a list of names that look like something to tap,
 * and were plain text. By their order, as a piece may have another name by now; by name once some are not in the list.
 */
export function linkPieces(
  entry: { readonly text: string; readonly at: number },
  threadId: string,
  threads: readonly Pick<WorkThreadSummary, "id" | "title" | "parent" | "createdAt">[],
): string {
  if (!entry.text.startsWith(SPLIT)) return entry.text;
  const lines = entry.text.slice(SPLIT.length).split("\n");
  const pieces = threads
    .filter(
      (one) =>
        one.parent === threadId &&
        one.createdAt <= entry.at &&
        one.createdAt > entry.at - SPLIT_WITHIN_MS,
    )
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  const linked = lines.map((line, at) => {
    const title = line.replace(/^- /, "");
    const piece =
      pieces.length === lines.length ? pieces[at] : pieces.find((one) => one.title === title);
    return piece === undefined
      ? line
      : `- [${title.replace(/[\\[\]]/g, "\\$&")}](omp-thread:${piece.id})`;
  });
  return SPLIT + linked.join("\n");
}
