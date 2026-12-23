/**
 * A Workbench thread's id written in a text (a reply's "thread mx7y5amsdbdvu2", an id in code) as a link to it
 * (`omp-thread:<id>`, which `ThreadLinks` opens), as the web app's Markdown does (`ThreadIdsContext`). Only the ids of
 * threads the app knows: any other word of letters and digits stays text. Code blocks, and the words of links already
 * there, are left as they are.
 */
import type { AppClient } from "@omp-app/client";
import type { WorkThreadList, WorkThreadSummary } from "@omp-app/contracts";
import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { useKnownThreads } from "../../ui/src/panels/workbench/knownThreads";
import { sharedListOf } from "../../ui/src/panels/workbench/threads";

/** The ids of the threads the app knows, for the texts inside; null: no ids are linked. */
export const KnownThreadsContext = createContext<ReadonlySet<string> | null>(null);

/**
 * Thread ids in a reply or a thread's entries: the ids the list knows (`known`), those of threads closed long ago too,
 * which the app's start list names by id alone; `open` opens one from its summary, and for one named by id alone reads
 * every thread first, then opens it.
 */
export function useThreadLinks(
  client: AppClient,
  list: WorkThreadList | null,
  onOpenThread: (thread: WorkThreadSummary) => void,
): { readonly known: ReadonlySet<string>; readonly open: (id: string) => void } {
  const known = useKnownThreads(list);
  // Read when a link is pressed: the list is new with each thing an agent writes, and an `open` made anew with it had
  // every text of the chat drawn again.
  const listNow = useRef(list);
  listNow.current = list;
  // A thread named by id alone, opened once every thread has been read.
  const [waiting, setWaiting] = useState<string | null>(null);
  useEffect(() => {
    if (waiting === null) return;
    const thread = list?.threads.find((one) => one.id === waiting);
    if (thread === undefined) return;
    setWaiting(null);
    onOpenThread(thread);
  }, [list, waiting, onOpenThread]);
  const open = useCallback(
    (id: string) => {
      const now = listNow.current;
      const thread = now?.threads.find((one) => one.id === id);
      if (thread !== undefined) {
        onOpenThread(thread);
        return;
      }
      if (!(now?.left ?? []).some((group) => group.ids.some((one) => one === id))) return;
      setWaiting(id);
      sharedListOf(client).needAll();
    },
    [client, onOpenThread],
  );
  return { known, open };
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
