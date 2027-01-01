/**
 * A Workbench thread's id written in a text (a reply's "in thread mx7y5amsdbdvu2", an id in code) as that thread's name,
 * a link to it (`omp-thread:<id>`, which `ThreadLinks` opens), as the web app's Markdown does (`ThreadNamesContext`). Only
 * the ids of threads the app knows: any other word of letters and digits stays text. Code blocks, and the words of links
 * already there, are left as they are.
 */
import {
  THREAD_ID_WORD,
  type ThreadNames,
  type WorkThreadList,
  type WorkThreadSummary,
  withThreadIds,
  withThreadNames,
} from "@omp-app/contracts";
import { createContext, useContext } from "react";
import { threadNamesOf } from "../../ui/src/panels/workbench/threadNames";
import { keepSameMap } from "../../ui/src/same";

/** The threads the app knows, by id, for the texts inside; null: no ids are looked for. */
export const ThreadNamesContext = createContext<ThreadNames | null>(null);

/** The same for a line of plain text (a question, a step, an answer to choose), where nothing is a link. */
export function useThreadsNamed(): (text: string) => string {
  const names = useContext(ThreadNamesContext);
  return (text) => withThreadNames(text, names);
}

/** The names of the threads the list knows, the same map for as long as they are the same (`keepSameMap`). */
export function threadNames(): (list: WorkThreadList | null) => ThreadNames {
  let read: WorkThreadList | null | undefined;
  let names: ThreadNames = new Map();
  return (list) => {
    if (list === read) return names;
    names = keepSameMap(names, threadNamesOf(list));
    read = list;
    return names;
  };
}

/** A fenced code block, kept whole. */
const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[^\n]*(?:\n|$)|$)/gm;
/** A code span, a link (or image) already written, or a word that could be an id. */
const INLINE = new RegExp(`(\`+)([^\`]*?)\\1|!?\\[[^\\]]*\\]\\([^)]*\\)|${THREAD_ID_WORD}`, "gu");
/** What Markdown would read in a name as more than its letters. */
const SIGNS = /[\\`*_~<&[\]|$]/g;

const nameInline = (text: string, known: ThreadNames): string =>
  withThreadIds(
    text,
    INLINE,
    (id) => known.get(id),
    (words, id, written) =>
      `[${words === id ? written : words.replace(SIGNS, "\\$&")}](omp-thread:${id})`,
  );

export function nameThreadIds(text: string, known: ThreadNames | null): string {
  if (known === null || known.size === 0) return text;
  let out = "";
  let at = 0;
  for (const fence of text.matchAll(FENCE)) {
    out += nameInline(text.slice(at, fence.index), known) + fence[0];
    at = fence.index + fence[0].length;
  }
  return out + nameInline(text.slice(at), known);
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
