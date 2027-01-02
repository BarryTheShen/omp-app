import type { FileSearchCandidate, WorkspaceRelativePath } from "@omp-app/contracts";
import { cn } from "cn";
import { File as FileIcon, Folder, Search, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ownEvent } from "../../ownEvent";
import { FOUND_MOST, type FoundFiles, foundNote } from "./findFiles";
import { baseName, parentOf } from "./names";

const LIST = "files-found";
const optionId = (at: number) => `${LIST}-${at}`;

/**
 * The search over the chat's whole folder: the field, and `list` in the tree's place while something is typed. The
 * arrows move in the list with the cursor still in the field, Enter opens, Esc empties the field.
 */
export function useFoundList({
  word,
  onWord,
  searched,
  onOpen,
  menu,
}: {
  readonly word: string;
  readonly onWord: (word: string) => void;
  readonly searched: FoundFiles;
  readonly onOpen: (path: WorkspaceRelativePath, isDir: boolean) => void;
  readonly menu: (path: WorkspaceRelativePath, isDir: boolean) => ReactNode;
}): { readonly field: ReactNode; readonly list: ReactNode } {
  const { found, problem } = searched;
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement | null>(null);
  const open = (each: FileSearchCandidate | undefined) => {
    if (each !== undefined) onOpen(each.path, each.kind === "directory");
  };
  /** Whether the list answers what is typed: until then it shows the answer for the letters before. */
  const isOfWord = searched.word === word.trim();
  /** Enter was pressed before that answer came: its best one opens then. */
  const entered = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another word's answer starts at its best
  useEffect(() => {
    setAt(0);
    list.current?.scrollTo({ top: 0 });
    if (!entered.current || !isOfWord) return;
    entered.current = false;
    open(found?.[0]);
  }, [searched.word]);
  const go = (to: number) => {
    const next = Math.max(0, Math.min((found?.length ?? 0) - 1, to));
    setAt(next);
    document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
  };
  const note =
    found === null || problem !== null
      ? problem
      : foundNote(found.length, searched.word, found.length < FOUND_MOST);
  return {
    field: (
      <label className="flex h-8 min-w-0 flex-1 cursor-text items-center gap-2 rounded-md border border-l2 pl-2 text-t3 focus-within:border-l3 max-sm:h-11 tablet:h-11">
        <Search className="size-3.5 shrink-0" />
        <input
          role="combobox"
          aria-label="Search files"
          aria-expanded={word !== ""}
          aria-controls={LIST}
          aria-activedescendant={found?.[at] === undefined ? undefined : optionId(at)}
          aria-autocomplete="list"
          placeholder="Search files"
          className="min-w-0 flex-1 self-stretch bg-transparent text-sm text-t1 outline-none placeholder:text-t3 max-sm:text-base"
          value={word}
          onChange={(event) => {
            entered.current = false;
            onWord(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || word === "") return;
            if (event.key === "ArrowDown") go(at + 1);
            else if (event.key === "ArrowUp") go(at - 1);
            else if (event.key === "Enter") {
              if (isOfWord) open(found?.[at]);
              else entered.current = true;
            } else if (event.key === "Escape") onWord("");
            else return;
            event.preventDefault();
            event.stopPropagation();
          }}
        />
        {word !== "" && (
          <button
            type="button"
            aria-label="Clear search"
            className="grid size-8 shrink-0 place-items-center rounded-md hover:text-t1 max-sm:size-11 tablet:size-11"
            onClick={() => onWord("")}
          >
            <X className="size-3.5" />
          </button>
        )}
      </label>
    ),
    list: (
      <div ref={list} className="min-h-21 flex-1 overflow-y-auto">
        {found === null && <p className="p-3 text-sm text-t3">Searching…</p>}
        {/* The field has the cursor and the keys; it names the row they are on. */}
        <div id={LIST} role="listbox" aria-label="Files found">
          {(found ?? []).map((each, index) => {
            const isDir = each.kind === "directory";
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the field takes the keys
              // biome-ignore lint/a11y/useFocusableInteractive: the field names the row the keys are on
              <div
                key={each.path}
                id={optionId(index)}
                role="option"
                aria-selected={index === at}
                aria-label={each.path}
                className={cn(
                  "group/file flex h-11 cursor-default items-center gap-2 pr-1 pl-3 text-sm max-sm:h-14 tablet:h-14",
                  index === at ? "bg-l2 text-t1" : "text-t2 hover:bg-l1 hover:text-t1",
                )}
                onClick={(event) => {
                  if (!ownEvent(event)) return;
                  setAt(index);
                  open(each);
                }}
              >
                {isDir ? (
                  <Folder className="size-3.5 shrink-0 text-t3" />
                ) : (
                  <FileIcon className="size-3.5 shrink-0 text-t3" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{baseName(each.path)}</span>
                  {parentOf(each.path) !== "" && (
                    <span className="block truncate text-xs text-t3">{parentOf(each.path)}</span>
                  )}
                </span>
                {menu(each.path, isDir)}
              </div>
            );
          })}
        </div>
        {note !== null && (
          <p role="status" className="p-3 text-xs text-t3">
            {note}
          </p>
        )}
      </div>
    ),
  };
}
