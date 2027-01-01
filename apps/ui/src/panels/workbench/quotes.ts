import type { WorkThreadEntry, WorkThreadQuote } from "@omp-app/contracts";
import { moment } from "../../clock";

/** Where and when the person said it, over their words: "You answered “Who may send one?” in “Broadcasts” · yesterday 7:02 PM". */
export function quoteHead({ chat, title, at, question, later }: WorkThreadQuote): string {
  const said = question === undefined ? "You" : `You answered “${question}”`;
  const place = chat === undefined ? "a thread" : "a chat";
  return [
    `${said} in ${title === null ? place : `“${title}”`}`,
    ...(at === null ? [] : [moment(at)]),
    ...(later === undefined ? [] : ["you answered again later"]),
  ].join(" · ");
}

export const quoteWords = ({ words }: WorkThreadQuote): string =>
  words ?? "This message is no longer available.";

/** The entry of the timeline that shows this one: an answer stands in its question's card. */
export function standsAt(entries: readonly WorkThreadEntry[], id: string): string {
  const entry = entries.find((each) => each.id === id);
  return entry?.type === "answer" ? entry.ask : id;
}
