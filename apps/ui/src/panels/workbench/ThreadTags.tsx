import type { AppClient } from "@omp-app/client";
import {
  WORK_THREAD_TAGS_MAX,
  type WorkThreadId,
  type WorkThreadSummary,
  WorkThreadsPort,
  WorkThreadTag,
} from "@omp-app/contracts";
import { Plus, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** Every tag the threads carry, the most used first, then by name. */
export function tagsInUse(threads: readonly WorkThreadSummary[]): string[] {
  const counts = new Map<string, number>();
  for (const thread of threads)
    for (const tag of thread.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts.entries()]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([tag]) => tag);
}

/**
 * A thread's tags under its title (#146): each a chip with ×, and ＋ Tag, which finds a tag the threads already use or
 * makes the one typed. Tags are for finding threads; the thread's chat is not told.
 */
export function ThreadTags({
  client,
  id,
  tags,
  all,
  busy,
  run,
}: {
  readonly client: AppClient;
  readonly id: WorkThreadId;
  readonly tags: readonly string[];
  readonly all: readonly WorkThreadSummary[];
  readonly busy: boolean;
  readonly run: (work: () => Promise<unknown>) => void;
}): ReactNode {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const save = (next: readonly string[]): void =>
    run(() => client.port(WorkThreadsPort).setTags({ id, tags: [...next] }));
  const typed = WorkThreadTag.safeParse(query);
  const known = tagsInUse(all).filter(
    (tag) => !tags.includes(tag) && tag.includes(query.trim().toLowerCase()),
  );
  const fresh = typed.success && !tags.includes(typed.data) && !known.includes(typed.data);
  const add = (tag: string): void => {
    setAdding(false);
    setQuery("");
    if (!tags.includes(tag)) save([...tags, tag]);
  };
  return (
    <ul aria-label="Tags" className="flex flex-wrap items-center gap-1">
      {tags.map((tag) => (
        <li
          key={tag}
          className="inline-flex items-center gap-0.5 rounded-full bg-l2 py-0.5 pr-0.5 pl-2 text-t2"
        >
          {tag}
          <button
            type="button"
            aria-label={`Remove tag ${tag}`}
            title={`Remove tag ${tag}`}
            disabled={busy}
            className="inline-flex size-5 items-center justify-center rounded-full hover:bg-l3 hover:text-t1"
            onClick={() => save(tags.filter((one) => one !== tag))}
          >
            <X className="size-3" />
          </button>
        </li>
      ))}
      {tags.length < WORK_THREAD_TAGS_MAX && (
        <li>
          <Popover
            open={adding}
            onOpenChange={(open) => {
              setAdding(open);
              if (!open) setQuery("");
            }}
          >
            <PopoverTrigger
              disabled={busy}
              className="inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 text-t2 hover:bg-l2 hover:text-t1"
            >
              <Plus className="size-3" />
              Tag
            </PopoverTrigger>
            <PopoverContent align="start" className="w-56 p-0">
              <Command shouldFilter={false}>
                <CommandInput
                  aria-label="Tag"
                  placeholder="Find or make a tag"
                  value={query}
                  onValueChange={setQuery}
                />
                <CommandList>
                  <CommandEmpty>
                    {query.trim() === ""
                      ? "No tags yet: type one."
                      : "Letters and digits, then . - _ (32 at most)."}
                  </CommandEmpty>
                  {(fresh || known.length > 0) && (
                    <CommandGroup>
                      {fresh && typed.success && (
                        <CommandItem value={`new:${typed.data}`} onSelect={() => add(typed.data)}>
                          <Plus />
                          Make “{typed.data}”
                        </CommandItem>
                      )}
                      {known.slice(0, 30).map((tag) => (
                        <CommandItem key={tag} value={tag} onSelect={() => add(tag)}>
                          {tag}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </li>
      )}
    </ul>
  );
}
