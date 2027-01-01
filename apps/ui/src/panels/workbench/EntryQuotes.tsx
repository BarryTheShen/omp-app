import type { ThreadId, WorkThreadId, WorkThreadQuote } from "@omp-app/contracts";
import type { ReactNode } from "react";
import type { ChatTarget } from "../../chat/controller";
import { quoteHead, quoteWords } from "./quotes";

/**
 * The person's own words under what a chat posted: the chat only named the place, and the server looked them up there.
 * On a card as their own entries have; a press goes to where they stand.
 */
export function EntryQuotes({
  quotes,
  openThread,
  openChat,
}: {
  readonly quotes: readonly WorkThreadQuote[];
  readonly openThread: ((id: WorkThreadId, entry?: string) => void) | undefined;
  readonly openChat: ((target: ChatTarget) => void) | undefined;
}): ReactNode {
  /** Where a press goes, if it goes anywhere from here. */
  const goTo = ({ thread, entry, chat }: WorkThreadQuote): (() => void) | undefined => {
    if (thread !== undefined)
      return openThread === undefined ? undefined : () => openThread(thread, entry);
    return chat === undefined || openChat === undefined
      ? undefined
      : () => openChat({ kind: "existing", threadId: chat as ThreadId, sessionFile: null });
  };
  return (
    <ul aria-label="Your messages" className="mt-1.5 flex flex-col gap-1.5">
      {quotes.map((quote, index) => (
        // The places stand as they were given, and one may be given twice.
        // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes its order
        <li key={index}>
          <button
            type="button"
            disabled={goTo(quote) === undefined}
            className="flex w-full flex-col gap-0.5 rounded-lg bg-l1 px-2.5 py-1.5 text-left outline-none enabled:hover:bg-l2 focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => goTo(quote)?.()}
          >
            <span className="text-xs text-t3">{quoteHead(quote)}</span>
            <span
              className={`text-sm break-words whitespace-pre-wrap ${quote.words === null ? "text-t3" : "text-t1"}`}
            >
              {quoteWords(quote)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
