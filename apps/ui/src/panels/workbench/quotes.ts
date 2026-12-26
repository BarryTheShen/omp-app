import type { WorkThreadEntry, WorkThreadQuote } from "@omp-app/contracts";

const WHEN = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Where and when the person said it, over their words: "You answered “Who may send one?” in “Broadcasts” · Dec 26, 07:02 PM". */
export function quoteHead({ chat, title, at, question, later }: WorkThreadQuote): string {
  const said = question === undefined ? "You" : `You answered “${question}”`;
  const place = chat === undefined ? "a thread" : "a chat";
  return [
    `${said} in ${title === null ? place : `“${title}”`}`,
    ...(at === null ? [] : [WHEN.format(at)]),
    ...(later === undefined ? [] : ["you answered anew since"]),
  ].join(" · ");
}

export const quoteWords = ({ words }: WorkThreadQuote): string =>
  words ?? "What you wrote there is not kept any more.";

/** The entry of the timeline that shows this one: an answer stands in its question's card. */
export function standsAt(entries: readonly WorkThreadEntry[], id: string): string {
  const entry = entries.find((each) => each.id === id);
  return entry?.type === "answer" ? entry.ask : id;
}
