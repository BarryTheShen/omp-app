/**
 * What another chat needs to go on from this one (`sum_up_for_another`), in omp's chats and every other program's: a
 * summary that this chat's own model writes for it, beside the chat, and the chat's last messages. In words, for the other
 * may be run by another program.
 */
import type { SummedUpForAnother } from "@omp-app/contracts/chat-host";
import { type Entry, inWords, lastMessages, REACH } from "./last-messages";

const ASK = `<summary-for-another-chat>
The user goes on with this work in a new chat, whose agent knows nothing of this one. Write down what that agent needs, from all that stands above. Neither this nor your answer is part of the chat here: call no tool, begin nothing, and ask nothing back.

Use these headings, and leave out one that would be empty:
## Goal
## What the user wants kept to
Their rules, wishes and decisions about this work, in their own words where those matter.
## Done
## In progress
What was begun and is not over, and what still runs here: jobs, helpers.
## Decisions, and why
## Needed to go on
Files with their whole paths, commands, names, addresses, numbers, the exact words of errors.
## Next steps

Be exact and complete: what is not in it is lost to that agent. Keep a placeholder for a secret as it stands.
</summary-for-another-chat>`;

/** The model may take this long: one with half a million tokens before it reads for a while before it writes. */
const WRITES_MS = 5 * 60_000;

/** With no summary written for it, the other chat gets more of the last messages. */
const WITHOUT_SUMMARY = { messages: 40, ofThePerson: 12, chars: 80_000 };

/** `ask` has the chat's model answer beside the chat; undefined: its program cannot. */
export async function sumUpForAnother(
  entries: readonly Entry[],
  ask: ((text: string, signal: AbortSignal) => Promise<string>) | undefined,
): Promise<SummedUpForAnother> {
  const last = (reach = REACH): string =>
    inWords(lastMessages(entries, null, reach), "The agent there");
  if (last() === "") return { summary: null, last: "" };
  try {
    if (ask === undefined) throw new Error("The program that runs the chat cannot write one.");
    const summary = (await ask(ASK, AbortSignal.timeout(WRITES_MS))).trim();
    if (summary === "") throw new Error("Its model wrote nothing.");
    return { summary, last: last() };
  } catch (error) {
    return {
      summary: earlierSummary(entries),
      problem: error instanceof Error ? error.message : String(error),
      last: last(WITHOUT_SUMMARY),
    };
  }
}

/** The one the chat goes by itself since it was last summed up. */
function earlierSummary(entries: readonly Entry[]): string | null {
  const summed = entries.findLast(({ type }) => type === "compaction");
  return (summed as { readonly summary?: string } | undefined)?.summary ?? null;
}
