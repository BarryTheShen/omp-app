/**
 * The Files panel's search: a file or folder anywhere in the chat's folder, by its name, with the search behind `@` in
 * the message box. It leaves out what git ignores. No DOM: the web app and the iPhone app each draw what it finds.
 */
import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type FileSearchCandidate,
  FileSearchPort,
  type FolderPath,
} from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { useWaitProbe } from "../../perf/waits";
import { parentOf } from "./names";

/** How long after a letter the server is asked. */
const TYPED_MS = 150;
/** How many it lists: a longer name finds the rest. */
export const FOUND_MOST = 100;

interface Answer {
  readonly folder: FolderPath;
  readonly word: string;
  readonly found: readonly FileSearchCandidate[];
  readonly problem: string | null;
}

export interface FoundFiles {
  /** Null while nothing is typed, and until the first answer. The last answer stays until the next one is here. */
  readonly found: readonly FileSearchCandidate[] | null;
  /** The word `found` answers. */
  readonly word: string;
  readonly problem: string | null;
  /** Asks again: a file was renamed, deleted or brought back. */
  readonly again: () => void;
}

export function useFoundFiles(client: AppClient, folder: FolderPath, typed: string): FoundFiles {
  const word = typed.trim();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [asked, setAsked] = useState(0);
  const again = useCallback(() => setAsked((now) => now + 1), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` asks the same again
  useEffect(() => {
    if (word === "") {
      setAnswer(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      client
        .port(FileSearchPort)
        .search({ folder, query: word, limit: FOUND_MOST })
        .then(
          ({ results }) => live && setAnswer({ folder, word, found: results, problem: null }),
          (failure: unknown) =>
            live &&
            setAnswer({
              folder,
              word,
              found: [],
              problem: `Could not search the files. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
            }),
        );
    }, TYPED_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, folder, word, asked]);
  const now = word !== "" && answer?.folder === folder ? answer : null;
  useWaitProbe(client, "files: search", word !== "" && now === null, "files", word === "");
  return { found: now?.found ?? null, word: now?.word ?? "", problem: now?.problem ?? null, again };
}

/** What was found outside `dir`: the phone lists the names in the folder on screen above it. */
export const foundElsewhere = (
  found: readonly FileSearchCandidate[],
  dir: string,
): readonly FileSearchCandidate[] => found.filter((each) => parentOf(each.path) !== dir);

/** The line under the files found: none while there are some and all of them show. */
export function foundNote(shown: number, word: string, whole: boolean): string | null {
  if (shown === 0) return `No file or folder name contains “${word}”.`;
  return whole ? null : `Showing the first ${FOUND_MOST}. Enter more of the name to find others.`;
}
