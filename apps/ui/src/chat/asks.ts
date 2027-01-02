/**
 * The rules of omp's questions and approvals, as the web app's cards (`QuestionsDialog.tsx`, `HostRequests.tsx`) and the
 * phone app's (`apps/native/src/Questions.tsx`) both follow them: what counts as an answer, what Submit sends, when it
 * may, what the button to go on says, and an approval's choices in omp's order.
 */
import type {
  ApproveAnswer,
  ApproveDialog,
  AskDialog,
  HostDialogAnswer,
} from "@omp-app/contracts/chat-host";
import { useEffect, useState } from "react";

export type AskQuestion = AskDialog["questions"][number];

/** What is chosen for one question: its options, a typed answer (Other…), and a note on the answer. */
export interface Chosen {
  readonly picked: readonly string[];
  /** The typed answer; undefined while Other… is not chosen. */
  readonly typed: string | undefined;
  /** The note; undefined while there is none. */
  readonly note: string | undefined;
}

export const NOTHING_CHOSEN: Chosen = { picked: [], typed: undefined, note: undefined };

/** A question's answer as its card keeps it: what was typed stays while Other… is not chosen. */
export interface KeptChosen extends Chosen {
  readonly own?: string | undefined;
}

/**
 * Other… chosen (`on`) or let go of, with the options that are picked then. A tap on an option beside the field took the
 * words typed into it away for good.
 */
export function withOther(now: KeptChosen, on: boolean, picked: readonly string[]): KeptChosen {
  const own = now.typed ?? now.own;
  return { ...now, picked, typed: on ? (own ?? "") : undefined, own };
}

export const isAnswered = (chosen: Chosen | undefined): boolean =>
  chosen !== undefined && (chosen.picked.length > 0 || (chosen.typed ?? "").trim() !== "");

/** A question's name on its tab and among the answers, as omp names it: its header, else its id, else Q1, Q2… */
export const questionName = (question: AskQuestion, index: number): string =>
  question.header?.trim() || question.id.trim() || `Q${index + 1}`;

/** An answer in a few words: the options chosen and the typed answer, or Unanswered. */
export function answerSummary(chosen: Chosen): string {
  const parts = [...chosen.picked];
  const typed = chosen.typed?.trim();
  if (typed) parts.push(typed);
  return parts.length === 0 ? "Unanswered" : parts.join(", ");
}

/** The line over the answers while some are missing: how many are (a warning) and the words after it. */
export function reviewLine(
  questions: readonly AskQuestion[],
  chosen: readonly Chosen[],
): { readonly unanswered: number; readonly words: string } | null {
  const unanswered = questions.filter((_, index) => !isAnswered(chosen[index])).length;
  return unanswered === 0
    ? null
    : {
        unanswered,
        words: `You can still submit ${unanswered === questions.length ? "the questions" : "the rest"}`,
      };
}

/** The answers as omp takes them: each question's options, its typed answer and its note, trimmed; empty ones left out. */
export function askAnswer(
  questions: readonly AskQuestion[],
  chosen: readonly Chosen[],
): HostDialogAnswer {
  return {
    answers: questions.map((question, index) => {
      const current = chosen[index] ?? NOTHING_CHOSEN;
      const typed = current.typed?.trim();
      const note = current.note?.trim();
      return {
        id: question.id,
        selectedOptions: [...current.picked],
        ...(typed ? { customInput: typed } : {}),
        ...(note ? { note } : {}),
      };
    }),
  };
}

/** A lone single-answer question needs an answer: sent empty, omp reads it as skipped. */
export function canSubmitAsk(
  questions: readonly AskQuestion[],
  chosen: readonly Chosen[],
): boolean {
  const only = questions[0];
  return !(
    questions.length === 1 &&
    only !== undefined &&
    only.multi !== true &&
    !isAnswered(chosen[0])
  );
}

/** The last step of two or more questions: every answer, each leading back to its question, before they are sent. */
export const YOUR_ANSWERS = "Your answers";

/** A second tap this soon after a question opened by itself was meant for the one before. */
export const SECOND_TAP_MS = 350;

/** Whether an answer picked goes on by itself: only one fits, and none has a preview to look at before. */
export const goesOnByItself = (question: AskQuestion): boolean =>
  question.multi !== true && question.options.every((option) => !option.preview?.trim());

/** The first question after `at` that has no answer yet; undefined when each of them has one. */
export function nextOpen(answered: readonly boolean[], at: number): number | undefined {
  const next = answered.findIndex((has, index) => index > at && !has);
  return next === -1 ? undefined : next;
}

/** Where one goes from question `tab`: without an answer to the next one, else to the next without one or to the last step. */
export const stepFrom = (
  questions: readonly AskQuestion[],
  chosen: readonly Chosen[],
  tab: number,
): number =>
  isAnswered(chosen[tab])
    ? (nextOpen(
        questions.map((_, index) => isAnswered(chosen[index])),
        tab,
      ) ?? questions.length)
    : tab + 1;

/**
 * The button to go on from tab `tab` (the questions, then "Your answers" at `questions.length` when there are two or
 * more): Skip while the question on screen has no answer, Next, or Submit on a lone question and on the last step. It
 * never ends all the questions: that is "Skip all".
 */
export function goOnStep(
  questions: readonly AskQuestion[],
  chosen: readonly Chosen[],
  tab: number,
): { readonly label: "Skip" | "Next" | "Submit"; readonly last: boolean } {
  const count = questions.length;
  const last = count === 1 || tab === count;
  return { label: last ? "Submit" : isAnswered(chosen[tab]) ? "Next" : "Skip", last };
}

/** Seconds as the countdown shows them: `m:ss`. */
export const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Seconds left of omp's Ask Timeout, counted from when the questions showed; undefined without one. */
export function useSecondsLeft(timeout: number | undefined): number | undefined {
  const [deadline] = useState(() => (timeout === undefined ? undefined : Date.now() + timeout));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  return deadline === undefined ? undefined : Math.max(0, Math.ceil((deadline - now) / 1000));
}

/** One of an approval's choices: its words, what it answers, and how it looks (the default, Deny, or a grant). */
export interface ApprovalChoice {
  readonly label: string;
  readonly answer: ApproveAnswer;
  readonly kind: "once" | "deny" | "other";
}

/**
 * omp's choices for a tool approval in omp's order (`tools/approval.ts`, `approvalChoiceLabels`): each grant, each
 * grant's "always", Approve (Approve Once beside grants; Allow for a request of the app), the session's, Deny.
 */
export function approvalChoices({ prompt, access }: ApproveDialog): readonly ApprovalChoice[] {
  const grants = prompt.grants ?? [];
  const yes = access ? "Allow" : grants.length > 0 ? "Approve Once" : "Approve";
  return [
    ...grants.map((grant) => ({
      label: grant.label,
      answer: { grant: grant.scope, always: false } as const,
      kind: "other" as const,
    })),
    ...grants.map((grant) => ({
      label: grant.alwaysLabel,
      answer: { grant: grant.scope, always: true } as const,
      kind: "other" as const,
    })),
    { label: yes, answer: "once", kind: "once" },
    ...(prompt.session === undefined
      ? []
      : [{ label: prompt.session, answer: "session" as const, kind: "other" as const }]),
    { label: "Deny", answer: "deny", kind: "deny" },
  ];
}

/** What an approval shows under its title: omp's lines after the first, the short version or all of it. */
export const approvalDetails = (prompt: ApproveDialog["prompt"], full: boolean): string =>
  (full ? prompt.full : prompt.compact).split("\n").slice(1).join("\n").trim();
