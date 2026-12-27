/**
 * What is folded in the chat list, kept on this phone (in the app's documents), as the web app keeps its own in the
 * browser (`apps/ui/src/sidebar/folding.ts`): its sections (Pinned, Chats…) by title, and the chats whose helpers show
 * under them by id, the last unfolded last.
 */
import { File, Paths } from "expo-file-system";
import { useCallback, useState } from "react";

const FOLDED = "folded-sections.json";
const UNFOLDED = "unfolded-helpers.json";
/** A chat unfolded long ago and never folded again is let go. */
const KEPT = 100;

const kept = (name: string) => new File(Paths.document, name);

function read(name: string): ReadonlySet<string> {
  try {
    const file = kept(name);
    if (!file.exists) return new Set();
    const names: unknown = JSON.parse(file.textSync());
    return new Set(Array.isArray(names) ? names.filter((each) => typeof each === "string") : []);
  } catch {
    return new Set();
  }
}

function write(name: string, names: ReadonlySet<string>): void {
  try {
    const file = kept(name);
    if (!file.exists) file.create();
    file.write(JSON.stringify([...names]));
  } catch {
    // A file that cannot be written only means the list opens as it was before next time.
  }
}

function useKeptSet(name: string): readonly [ReadonlySet<string>, (each: string) => void] {
  const [names, setNames] = useState(() => read(name));
  const toggle = useCallback(
    (each: string): void => {
      setNames((now) => {
        const next = new Set(now);
        if (!next.delete(each)) next.add(each);
        const kept = new Set([...next].slice(-KEPT));
        write(name, kept);
        return kept;
      });
    },
    [name],
  );
  return [names, toggle];
}

/** Which of the list's sections are folded, and what folds or unfolds one. */
export const useFolded = () => useKeptSet(FOLDED);

/** Which chats have their helpers unfolded, and what folds or unfolds one's: folded at first. */
export const useUnfoldedHelpers = () => useKeptSet(UNFOLDED);
