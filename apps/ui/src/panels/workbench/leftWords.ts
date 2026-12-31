/**
 * Questions that ended without what the person had written to them: their chat withdrew them, went ahead, or had the answer
 * from the chat, or another device's answer was there first. The words go into the thread's reply box (`useLeftWords.ts`), where they can still be sent: kept with a
 * question nobody asks any more, no one saw them again.
 */
import {
  WORK_THREAD_ANSWERED_IN_CHAT,
  WORK_THREAD_WITHDRAWN,
  type WorkThreadAnswer,
  type WorkThreadQuestion,
} from "@omp-app/contracts";
import type { Draft, KeptDrafts } from "./keptForms";
import { wentAhead } from "./questionClocks";

/** The reason of a question its chat took back (`thread_resolve` with `withdraw`): no answer of the person's. */
export const withdrawnFor = (answer: WorkThreadAnswer | undefined): string | null =>
  answer?.skipped === true && answer.note?.startsWith(WORK_THREAD_WITHDRAWN) === true
    ? answer.note.slice(WORK_THREAD_WITHDRAWN.length).trim()
    : null;

/** Whether the question ended without an answer given on its card, on this device or another. */
export const endedWithout = (answer: WorkThreadAnswer | undefined): boolean =>
  withdrawnFor(answer) !== null ||
  wentAhead(answer) ||
  answer?.note === WORK_THREAD_ANSWERED_IN_CHAT;

/** Whether there are words in it, more than a choice. */
export const hasWords = ({ typed = "", note = "" }: Draft): boolean =>
  typed.trim() !== "" || note.trim() !== "";

/** Whether the answer has none of what is written in the draft, or has it in other words; one that was skipped wants none. */
const saysElse = (answer: WorkThreadAnswer, { typed = "", note = "" }: Draft): boolean =>
  !answer.skipped &&
  ((answer.typed ?? "").trim() !== typed.trim() || (answer.note ?? "").trim() !== note.trim());

/**
 * The questions of an ask that ended while words of the person's waited there. `own`: those whose answer went from this
 * card and can be changed no more. One that was answered on another device first, or was written on after its Send, has
 * another answer than what stands here.
 */
export const leftWith = (
  questions: readonly WorkThreadQuestion[],
  answers: ReadonlyMap<string, WorkThreadAnswer> | undefined,
  kept: KeptDrafts,
  own: (question: string) => boolean,
): readonly { readonly question: WorkThreadQuestion; readonly draft: Draft }[] =>
  questions.flatMap((question) => {
    const draft = kept[question.id];
    const answer = answers?.get(question.id);
    if (draft === undefined || answer === undefined || !hasWords(draft)) return [];
    return endedWithout(answer) || (own(question.id) && saysElse(answer, draft))
      ? [{ question, draft }]
      : [];
  });
