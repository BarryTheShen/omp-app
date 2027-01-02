import type { ThreadId, WorkThreadId, WorkThreadQuote } from "@omp-app/contracts";

const DAY = { month: "short", day: "numeric" } as const;
const TIME = { hour: "2-digit", minute: "2-digit" } as const;
const WHEN = new Intl.DateTimeFormat("en", { ...DAY, ...TIME });
const TODAY = new Intl.DateTimeFormat("en", TIME);

const isToday = (at: number, now: number): boolean =>
  new Date(at).toDateString() === new Date(now).toDateString();

/** Where the reference stands: in which thread, and among the entries of which chat. */
export interface Here {
  readonly thread?: WorkThreadId | undefined;
  readonly chat: ThreadId | null;
}

/** The reference to what the person said, as it stands under a text: "You, 07:02 PM", or "You in “Broadcasts”, Dec 26, 07:02 PM". */
export function quoteRef(quote: WorkThreadQuote, here: Here, now: number): string {
  const { chat, thread, at } = quote;
  const place =
    thread !== undefined && thread === here.thread
      ? "You"
      : chat !== undefined && chat === here.chat
        ? "You in the chat"
        : `You in ${placeOf(quote)}`;
  return at === null ? place : `${place}, ${(isToday(at, now) ? TODAY : WHEN).format(at)}`;
}

const placeOf = ({ chat, title }: WorkThreadQuote): string =>
  title === null ? (chat === undefined ? "a thread" : "a chat") : `“${title}”`;

/** Where and when the person said it, over their words: "You answered “Who may send one?” in “Broadcasts” · Dec 26, 07:02 PM". */
export function quoteHead(quote: WorkThreadQuote): string {
  const { at, question, later } = quote;
  const said = question === undefined ? "You" : `You answered “${question}”`;
  return [
    `${said} in ${placeOf(quote)}`,
    ...(at === null ? [] : [WHEN.format(at)]),
    ...(later === undefined ? [] : ["you answered anew since"]),
  ].join(" · ");
}

export const quoteWords = ({ words }: WorkThreadQuote): string =>
  words ?? "What you wrote there is not kept any more.";
