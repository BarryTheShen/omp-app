import type { EmbedEditBlock } from "@omp-app/contracts";
import { X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ChatController } from "../chat/controller";
import { showReference, useEmbed } from "./embed";

const STATUS: Readonly<Record<EmbedEditBlock["status"], string>> = {
  added: "Added",
  removed: "Removed",
  changed: "Changed",
  moved: "Moved",
};

function counted(blocks: number, pages: number): string {
  const b = blocks === 1 ? "1 block" : `${blocks} blocks`;
  const p = pages === 1 ? "1 page" : `${pages} pages`;
  return `The last reply changed ${b} in ${p}`;
}

/**
 * In a lite view framed by a host that reports what a reply changed in its documents (`edits`, SiYuan's panel): one
 * line above the message box once the reply ended, "Show edits" opens each page's changed blocks, before and after,
 * and Reveal asks the host to show the block (`reveal`). Hidden for another chat, when nothing changed, and once closed
 * until the next reply's edits come.
 */
export function LiteEdits({ controller }: { readonly controller: ChatController }): ReactNode {
  const { edits } = useEmbed();
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState<typeof edits>(null);
  if (edits === null || edits === closed || edits.chat !== controller.threadId) return null;
  const blocks = edits.pages.reduce((sum, page) => sum + page.blocks.length, 0);
  if (blocks === 0) return null;
  const line = counted(blocks, edits.pages.length);
  return (
    <div
      className={
        open ? "flex max-h-[55%] min-h-0 flex-col px-4 pt-2 max-sm:max-h-[70%]" : "px-4 pt-2"
      }
    >
      <section
        aria-label="What the last reply changed"
        className="mx-auto flex min-h-0 w-full max-w-[720px] flex-1 flex-col overflow-hidden rounded-xl border border-l3 bg-card shadow-md"
      >
        <header className="flex shrink-0 items-center gap-1 py-1 pr-1 pl-3">
          <p className="min-w-0 flex-1 truncate text-sm text-t1">{line}</p>
          <Button size="sm" variant={open ? "ghost" : "default"} onClick={() => setOpen(!open)}>
            {open ? "Hide edits" : "Show edits"}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Close"
            title="Close"
            onClick={() => {
              setClosed(edits);
              setOpen(false);
            }}
          >
            <X />
          </Button>
        </header>
        {open && (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto border-t border-l2 p-3">
            {edits.pages.map((page) => (
              <section key={page.uri} aria-label={page.title} className="flex flex-col gap-2">
                <h3 className="truncate text-sm font-medium text-t1">{page.title}</h3>
                <ul className="flex flex-col gap-2">
                  {page.blocks.map((block) => (
                    <li
                      key={block.id}
                      className="flex items-start gap-2 rounded-lg bg-l1 p-2 text-sm"
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="text-xs text-t3">{STATUS[block.status]}</span>
                        {block.before !== undefined && block.before !== block.after && (
                          <p className="line-clamp-3 text-t3 line-through">
                            <span className="sr-only">Before: </span>
                            {block.before}
                          </p>
                        )}
                        {block.after !== undefined && (
                          <p className="line-clamp-3 text-t1">
                            <span className="sr-only">After: </span>
                            {block.after}
                          </p>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="shrink-0"
                        onClick={() =>
                          showReference(block.status === "removed" ? page.uri : block.uri)
                        }
                      >
                        Reveal
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
