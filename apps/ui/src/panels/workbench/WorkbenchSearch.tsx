import type { WorkThreadSummary } from "@omp-app/contracts";
import { cn } from "cn";
import { ListFilter, Search, X } from "lucide-react";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { hasFilter, toggleFilter } from "./search";
import { tagsInUse } from "./words";

const KINDS = [
  ["bug", "Bug"],
  ["feature", "Feature"],
  ["task", "Task"],
  ["question", "Question"],
  ["new", "New (not sorted)"],
] as const;

/**
 * Workbench's search row (#146): one box for words and typed filters (`kind:bug tag:ios is:waiting`), and a Filter menu
 * that writes the same filters into it, from the kinds, the tags these threads carry, and "Waiting on me". `className`:
 * its room among what stands around it.
 */
export function WorkbenchSearch({
  text,
  onText,
  threads,
  className,
}: {
  readonly text: string;
  readonly onText: (next: string) => void;
  readonly threads: readonly WorkThreadSummary[];
  readonly className?: string;
}): ReactNode {
  const tags = tagsInUse(threads);
  const toggle = (token: string): void => onText(toggleFilter(text, token));
  return (
    <div className={cn("flex shrink-0 items-center gap-1", className)}>
      <div className="relative flex min-w-0 flex-1 items-center">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-2 size-3.5 text-t3"
        />
        <input
          type="search"
          aria-label="Search threads"
          data-wb-search=""
          placeholder="Search, or kind:bug tag:ios"
          value={text}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && text !== "") {
              event.preventDefault();
              onText("");
            }
          }}
          className="h-8 w-full min-w-0 rounded-md border border-l3 bg-transparent pr-7 pl-7 text-sm text-t1 outline-none placeholder:text-t3 focus-visible:ring-2 focus-visible:ring-ring max-sm:h-10 [&::-webkit-search-cancel-button]:hidden"
        />
        {text !== "" && (
          <button
            type="button"
            aria-label="Clear the search"
            title="Clear the search"
            className="absolute right-1 inline-flex size-6 items-center justify-center rounded text-t3 hover:bg-l2 hover:text-t1 max-sm:size-8"
            onClick={() => onText("")}
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Filter"
          title="Filter"
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "h-8 shrink-0 max-sm:h-10 max-sm:w-10",
          )}
        >
          <ListFilter />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-[70vh] w-52 overflow-y-auto">
          <DropdownMenuCheckboxItem
            checked={hasFilter(text, "is:waiting")}
            onCheckedChange={() => toggle("is:waiting")}
          >
            Waiting on me
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Kind</DropdownMenuLabel>
            {KINDS.map(([kind, label]) => (
              <DropdownMenuCheckboxItem
                key={kind}
                checked={hasFilter(text, `kind:${kind}`)}
                onCheckedChange={() => toggle(`kind:${kind}`)}
              >
                {label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Tags</DropdownMenuLabel>
            {tags.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-t3">No tags yet: add one in a thread.</p>
            ) : (
              tags.map((tag) => (
                <DropdownMenuCheckboxItem
                  key={tag}
                  checked={hasFilter(text, `tag:${tag}`)}
                  onCheckedChange={() => toggle(`tag:${tag}`)}
                >
                  {tag}
                </DropdownMenuCheckboxItem>
              ))
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
