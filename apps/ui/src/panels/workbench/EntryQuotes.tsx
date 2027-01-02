import type { ThreadId, WorkThreadId, WorkThreadQuote } from "@omp-app/contracts";
import { Quote } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { ChatTarget } from "../../chat/controller";
import { type Here, quoteHead, quoteRef, quoteWords } from "./quotes";

/**
 * References to what the person said, under what a chat posted: the chat only named the place, and the server looked the
 * words up there. A press on one shows them; a press on the words goes to where they stand.
 */
export function EntryQuotes({
  quotes,
  here,
  now,
  openThread,
  openChat,
}: {
  readonly quotes: readonly WorkThreadQuote[];
  readonly here: Here;
  readonly now: number;
  readonly openThread: ((id: WorkThreadId, entry?: string) => void) | undefined;
  readonly openChat: ((target: ChatTarget) => void) | undefined;
}): ReactNode {
  const [shown, setShown] = useState<number | null>(null);
  const quote = shown === null ? undefined : quotes[shown];
  if (quotes.length === 0) return null;
  return (
    <div className="mt-1 flex flex-col gap-1.5">
      <ul aria-label="Your words" className="flex flex-wrap gap-1.5">
        {quotes.map((each, index) => (
          // The places stand as they were given, and one may be given twice.
          // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes its order
          <li key={index} className="flex max-w-full min-w-0">
            <button
              type="button"
              aria-expanded={shown === index}
              className="flex min-w-0 items-center gap-1 rounded-full border border-l2 px-2 py-0.5 text-xs text-t2 outline-none hover:bg-l1 hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-l1 aria-expanded:text-t1 max-sm:min-h-11 max-sm:px-3 tablet:min-h-11 tablet:px-3"
              onClick={() => setShown(shown === index ? null : index)}
            >
              <Quote aria-hidden className="size-3 shrink-0" />
              <span className="truncate">{quoteRef(each, here, now)}</span>
            </button>
          </li>
        ))}
      </ul>
      {quote !== undefined && <Said quote={quote} go={goTo(quote, openThread, openChat)} />}
    </div>
  );
}

/** Where a press on the words goes, if it goes anywhere from here. */
function goTo(
  { thread, entry, chat }: WorkThreadQuote,
  openThread: ((id: WorkThreadId, entry?: string) => void) | undefined,
  openChat: ((target: ChatTarget) => void) | undefined,
): (() => void) | undefined {
  if (thread !== undefined)
    return openThread === undefined ? undefined : () => openThread(thread, entry);
  return chat === undefined || openChat === undefined
    ? undefined
    : () => openChat({ kind: "existing", threadId: chat as ThreadId, sessionFile: null });
}

function Said({
  quote,
  go,
}: {
  readonly quote: WorkThreadQuote;
  readonly go: (() => void) | undefined;
}): ReactNode {
  return (
    <button
      type="button"
      disabled={go === undefined}
      className="flex w-full flex-col gap-0.5 rounded-lg bg-l1 px-2.5 py-1.5 text-left outline-none enabled:hover:bg-l2 focus-visible:ring-2 focus-visible:ring-ring"
      onClick={go}
    >
      <span className="text-xs text-t3">{quoteHead(quote)}</span>
      <span
        className={`text-sm break-words whitespace-pre-wrap ${quote.words === null ? "text-t3" : "text-t1"}`}
      >
        {quoteWords(quote)}
      </span>
    </button>
  );
}
