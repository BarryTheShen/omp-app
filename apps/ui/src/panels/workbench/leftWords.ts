/**
 * Questions that ended without what the person had written to them: their chat withdrew them, went ahead, or had the answer
 * from the chat. The words go into the thread's reply box, where they can still be sent: kept with a question nobody asks
 * any more, no one saw them again.
 */
import type { AppClient } from "@omp-app/client";
import {
  WORK_THREAD_ANSWERED_IN_CHAT,
  WORK_THREAD_WITHDRAWN,
  type WorkThreadAnswer,
  type WorkThreadId,
  type WorkThreadQuestion,
} from "@omp-app/contracts";
import { useEffect, useRef } from "react";
import { keepBack } from "./kept";
import { type Draft, type KeptDrafts, withoutAnswers } from "./keptForms";
import { wentAhead } from "./questionClocks";
import { asMessage } from "./round";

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

/** The questions of an ask that ended while words of the person's waited there. */
export const leftWith = (
  questions: readonly WorkThreadQuestion[],
  answers: ReadonlyMap<string, WorkThreadAnswer> | undefined,
  kept: KeptDrafts,
): readonly { readonly question: WorkThreadQuestion; readonly draft: Draft }[] =>
  questions.flatMap((question) => {
    const draft = kept[question.id];
    return draft !== undefined && hasWords(draft) && endedWithout(answers?.get(question.id))
      ? [{ question, draft }]
      : [];
  });

/** On a thread's question card: moves such words to the thread's reply box. `change`: of what the card keeps. */
export function useLeftWords(
  client: AppClient,
  thread: WorkThreadId,
  left: ReturnType<typeof leftWith>,
  change: (next: (now: KeptDrafts) => KeptDrafts | null) => void,
): void {
  const moved = useRef(new Set<string>());
  useEffect(() => {
    for (const { question, draft } of left) {
      if (moved.current.has(question.id)) continue;
      moved.current.add(question.id);
      change((now) => withoutAnswers(now, [question.id]));
      void keepBack(client, `reply:${thread}`, asMessage(question, draft));
    }
  });
}
