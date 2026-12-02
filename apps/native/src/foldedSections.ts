/**
 * The chat list's folded sections (Pinned, Chats…), by title, kept on this phone (`folded-sections.json` in the app's
 * documents), as the web app keeps its own in the browser (`apps/ui/src/sidebar/folding.ts`).
 */
import { File, Paths } from "expo-file-system";
import { useState } from "react";

const kept = () => new File(Paths.document, "folded-sections.json");

function read(): ReadonlySet<string> {
  try {
    const file = kept();
    if (!file.exists) return new Set();
    const titles: unknown = JSON.parse(file.textSync());
    return new Set(
      Array.isArray(titles) ? titles.filter((title) => typeof title === "string") : [],
    );
  } catch {
    return new Set();
  }
}

function write(titles: ReadonlySet<string>): void {
  try {
    const file = kept();
    if (!file.exists) file.create();
    file.write(JSON.stringify([...titles]));
  } catch {
    // A file that cannot be written only means the sections open unfolded next time.
  }
}

/** Which of the list's sections are folded, and what folds or unfolds one. */
export function useFolded(): readonly [ReadonlySet<string>, (title: string) => void] {
  const [folded, setFolded] = useState(read);
  const toggle = (title: string): void => {
    setFolded((now) => {
      const next = new Set(now);
      if (!next.delete(title)) next.add(title);
      write(next);
      return next;
    });
  };
  return [folded, toggle];
}
