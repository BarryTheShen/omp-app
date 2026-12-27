import type { BroadcastTo } from "@omp-app/contracts";
import { timeIn } from "../agents/words";
import { quoteLines } from "../authority/quotes";
import { setIn, titled } from "../threads/words";
import type { KeptBroadcast } from "./book";

/** The source of the notice a message to all comes as. */
export const BROADCAST_NOTICE_SOURCE = "broadcast";
/** How much of the messages that still count a job's first words hold; of more, the newest. */
const JOB_READS = 5;
const JOB_READS_CHARS = 4_000;

export const whom = ({ agents, chats }: BroadcastTo): string =>
  agents && chats ? "all agents and chats" : agents ? "all agents" : "all chats";

/** A message to all, as whoever gets it reads it: whose it is and since when, then its words, set in. */
export function broadcastWords({ by, to, text, quotes, at, until, zone }: KeptBroadcast): string {
  const who = by.kind === "person" ? "The user" : `The agent ${titled(by.name)}`;
  const counts = until === null ? "" : `, and it counts until ${timeIn(zone, until)}`;
  return [
    `${who} sent this to ${whom(to)} on ${timeIn(zone, at)} (${zone})${counts}. Nobody waits for an answer to it: heed it where it matters to your work, and go on.`,
    setIn(text),
    ...(quotes.length === 0 ? [] : [quoteLines(quotes).join("\n")]),
  ].join("\n\n");
}

const lengthOf = ({ text, quotes }: KeptBroadcast): number =>
  quotes.reduce((length, { words }) => length + (words?.length ?? 0), text.length);

/** The messages to all agents that still count, for a job's first words: the newest that fit, the oldest of them first. */
export function broadcastsForJob(counting: readonly KeptBroadcast[]): string[] {
  const read: KeptBroadcast[] = [];
  let room = JOB_READS_CHARS;
  for (const kept of counting.toReversed()) {
    // The newest is read however long it is.
    if (read.length > 0 && (read.length === JOB_READS || lengthOf(kept) > room)) break;
    room -= lengthOf(kept);
    read.unshift(kept);
  }
  const texts = read.map(broadcastWords);
  const older = counting.length - read.length;
  if (older > 0)
    texts.unshift(
      older === 1
        ? "One older message to all still counts; it is left out here."
        : `${older} older messages to all still count; they are left out here.`,
    );
  return texts;
}
