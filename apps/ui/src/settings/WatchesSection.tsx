import type { AppClient } from "@omp-app/client";
import { type ReactNode, use } from "react";
import { Button } from "@/components/ui/button";
import { useMinute } from "../panels/workbench/threads";
import { ThreadLinkContext } from "../vendor/collab-web/components/transcript/Markdown";
import { useWatches } from "../watches/useWatches";
import { WATCHES, watchWords } from "../watches/words";
import { Line } from "./Line";

/**
 * Settings → App → Watches: the programs the server keeps running for its chats, each with what it is for and what it does
 * now, and a way to stop it. A server without watches has none to show.
 */
export function WatchesSection({ client }: { readonly client: AppClient }): ReactNode {
  const { watches, stop, problem } = useWatches(client);
  const now = useMinute();
  const openThread = use(ThreadLinkContext);
  if (watches === null && problem === null) return null;
  return (
    <section aria-label="Watches" data-tour="watches">
      <h3 className="mt-6 text-xs font-medium text-t3">Watches</h3>
      <p className="mt-2 text-xs text-pretty text-t3">{WATCHES.about}</p>
      {watches?.length === 0 && <p className="py-3 text-sm text-t2">{WATCHES.none}</p>}
      <ul className="flex flex-col">
        {watches?.map((watch) => {
          const { name, about, thread, over } = watch;
          const act = over === null ? WATCHES.stop : WATCHES.remove;
          return (
            <li key={name} className="border-b border-l1 last:border-b-0">
              <Line
                title={about}
                words={
                  <>
                    {watchWords(watch, now)} · <span className="font-mono">{name}</span>
                  </>
                }
              >
                {thread !== null && openThread !== null && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-sm:h-11 tablet:h-11"
                    aria-label={`Open the thread of ${about}`}
                    onClick={() => openThread(thread)}
                  >
                    Thread
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  className="max-sm:h-11 tablet:h-11"
                  aria-label={`${act} ${about}`}
                  onClick={() => stop(watch)}
                >
                  {act}
                </Button>
              </Line>
            </li>
          );
        })}
      </ul>
      {problem !== null && (
        <p role="alert" className="pb-2 text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </section>
  );
}
