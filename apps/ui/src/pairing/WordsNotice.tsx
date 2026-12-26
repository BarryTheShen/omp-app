import type { AppClient } from "@omp-app/client";
import { X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { useOtherMark } from "./vouched";

/** Under the connection banner's place and a saved secret's, so all can show at once. */
const PLACE =
  "fixed top-[calc(var(--safe-top)+6.75rem)] max-sm:top-[calc(var(--safe-top)+2.75rem+6.5rem)] left-[calc(50%+(var(--safe-left)-var(--safe-right))/2)] z-50 flex w-max max-w-[min(calc(90vw-var(--safe-left)-var(--safe-right)),560px)] -translate-x-1/2 items-center gap-3 rounded-lg border border-l3 bg-popover py-2 pr-1.5 pl-3.5 text-[0.8125rem] text-t1 shadow-lg max-sm:flex-wrap";

/** The same words on the phone. */
export const WORDS_MARK_CHANGED =
  "What tells your own words from others' was replaced on the app's computer. If you did not set the app up anew there, a program did: quotes of you may be false.";

/** Says once that the server checks the person's words with something else than before, until they say they know. */
export function WordsNotice({ client }: { readonly client: AppClient }): ReactNode {
  const [other, take] = useOtherMark(client);
  const [away, setAway] = useState(false);
  if (other === null || away) return null;
  return (
    <div role="alert" aria-label="Your words" className={PLACE}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-bad" />
      <span className="min-w-0 flex-1 max-sm:basis-[80%]">{WORDS_MARK_CHANGED}</span>
      <Button size="sm" variant="secondary" className="max-sm:h-11 tablet:h-11" onClick={take}>
        I set it up anew
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Dismiss"
        className="max-sm:size-11 tablet:size-11"
        onClick={() => setAway(true)}
      >
        <X />
      </Button>
    </div>
  );
}
