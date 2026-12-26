import type { AppClient } from "@omp-app/client";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useYourYes, YOUR_YES } from "./useYourYes";

/** Settings → App → What needs your yes: what chats and agents ask you about first (`A0.yourYes`), one a line. */
export function YourYesSection({ client }: { readonly client: AppClient }): ReactNode {
  const { list, text, setText, problem, canSave, save, canReset, reset } = useYourYes(client);
  if (list === null) return null;
  return (
    <section aria-label={YOUR_YES.title} data-tour="your-yes">
      <h3 className="mt-6 text-xs font-medium text-t3">{YOUR_YES.title}</h3>
      <div className="border-b border-l1 py-3">
        <p className="text-sm text-t1">{YOUR_YES.about}</p>
        <p className="mt-0.5 text-xs text-t3">{YOUR_YES.detail}</p>
        {list.lost && (
          <p role="alert" className="mt-2 text-xs text-bad-ink">
            {YOUR_YES.lost}
          </p>
        )}
        <textarea
          aria-label={YOUR_YES.field}
          value={text}
          rows={Math.min(12, Math.max(4, text.split("\n").length + 1))}
          onChange={(event) => setText(event.target.value)}
          className="mt-2 block w-full resize-y rounded-md border border-l2 bg-transparent px-3 py-2 text-sm leading-relaxed text-t1 outline-none focus:border-l4 max-sm:text-base"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" aria-label={YOUR_YES.save} disabled={!canSave} onClick={save}>
            Save
          </Button>
          <Button size="sm" variant="ghost" disabled={!canReset} onClick={reset}>
            {YOUR_YES.standard}
          </Button>
          {problem !== null && (
            <span role="alert" className="text-xs text-bad-ink">
              {problem}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
