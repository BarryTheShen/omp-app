/**
 * What Workbench asks the person, for the buttons that ask it one question at a time (`AnswerQuestions.tsx`): how many
 * questions wait, and which, in one chat or in every chat. No DOM.
 */
import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { useMemo, useRef, useSyncExternalStore } from "react";
import { type QuestionCounts, sameCounts, sortsQuestions, useQuestionTypes } from "./questionTypes";
import type { WaitingItems } from "./round";
import { asksIn, sharedListOf } from "./threads";
import { useWaitingItems, waitingIn } from "./waitingQuestions";

/** Whose questions are counted: one chat's (null while it is new), every chat's, or none, and nothing is read for it. */
export type Whose = (() => ThreadId | null) | "every" | "none";

const NOTHING = () => () => undefined;

/**
 * How many questions wait, of each type; null where there are none to count, and until the types are read, so that no
 * number shrinks as they come. Drawn again only with another number: the threads change with each thing any agent writes.
 */
export function useAsksIn(client: AppClient, whose: Whose): QuestionCounts | null {
  const types = useQuestionTypes(client);
  const reading = types === null && sortsQuestions(client);
  const last = useRef<QuestionCounts | null>(null);
  const shared = whose === "none" ? null : sharedListOf(client);
  return useSyncExternalStore(shared?.subscribe ?? NOTHING, () => {
    // A server from before the round cannot say which they are.
    if (shared === null || reading || !client.hasCapability("host.threads-waiting")) return null;
    const here = typeof whose === "function" ? whose() : null;
    if (here === null && whose !== "every") return null;
    last.current = sameCounts(last.current, asksIn(here, shared.getSnapshot(), types));
    return last.current;
  });
}

/** Of those, how many the person can answer: what they have to do themselves is not asked one by one. */
export const toAnswerOf = (counts: QuestionCounts | null): number =>
  counts === null ? 0 : counts.decide + counts.tell;

/**
 * What waits in `chat`, or in every chat with null, in a round's order; null until it is read. `alone`: the page follows
 * only this chat's threads (the lite view), and which ones it shares is said there.
 */
export function useWaitingOf(
  client: AppClient,
  chat: ThreadId | null,
  alone: boolean,
): WaitingItems | null {
  const every = useWaitingItems(client, true);
  const shared = sharedListOf(client, alone ? chat : null);
  const shares = useSyncExternalStore(shared.subscribe, () => shared.getSnapshot().shares);
  return useMemo(
    () => (every === null || chat === null ? every : waitingIn(chat, every, shares)),
    [every, chat, shares],
  );
}
