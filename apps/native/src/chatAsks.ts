/**
 * The questions one chat's Workbench holds for the person: how many, for the button above its message box and the one on
 * top of its Workbench, and which, for the round they open (`QuestionRound.tsx`).
 */
import type { AppClient } from "@omp-app/client";
import type { ThreadId, WorkThreadShares } from "@omp-app/contracts";
import { useMemo, useRef } from "react";
import {
  type QuestionCounts,
  sameCounts,
  sortsQuestions,
  useQuestionTypes,
} from "../../ui/src/panels/workbench/questionTypes";
import type { WaitingItems } from "../../ui/src/panels/workbench/round";
import { asksIn, type ListState } from "../../ui/src/panels/workbench/threads";
import { useWaitingItems, waitingIn } from "../../ui/src/panels/workbench/waitingQuestions";
import { useThreads } from "./inView";
import { useToDoAsked } from "./toDoAsked";

/**
 * How many wait in `chat()`, or in every chat, of each type; null for a new chat and until the types are read, so that no
 * number shrinks as they come. Drawn again only with another number: the threads change with each thing any agent writes.
 */
export function useChatAsks(
  client: AppClient,
  chat: (() => ThreadId | null) | "every",
): QuestionCounts | null {
  const types = useQuestionTypes(client);
  const reading = types === null && sortsQuestions(client);
  const last = useRef<QuestionCounts | null>(null);
  return useThreads(client, (threads) => {
    const here = chat === "every" ? null : chat();
    // A server from before the round cannot say which they are.
    if (
      (here === null && chat !== "every") ||
      reading ||
      !client.hasCapability("host.threads-waiting")
    )
      return null;
    last.current = sameCounts(last.current, asksIn(here, threads, types));
    return last.current;
  });
}

/** To a chat's questions: asked one at a time, or the list of what the person has to do themselves. */
export type OpenAsks = (chat: ThreadId, what: "answer" | "toDo") => void;

const sharesOf = ({ shares }: ListState): WorkThreadShares => shares;

/** What waits in `chat`, or in every chat; null until it is read. */
export function useWaitingOf(client: AppClient, chat: ThreadId | undefined): WaitingItems | null {
  const every = useWaitingItems(client, true);
  const shares = useThreads(client, sharesOf);
  return useMemo(
    () => (every === null || chat === undefined ? every : waitingIn(chat, every, shares)),
    [every, chat, shares],
  );
}

/** Of these the ones a round asks: what the person has to do themselves only when they turned that on. */
export function useAsked(counts: QuestionCounts | null): QuestionCounts {
  const toDoAsked = useToDoAsked();
  const { decide, tell, do: toDo } = counts ?? { decide: 0, tell: 0, do: 0 };
  return { decide, tell, do: toDoAsked ? toDo : 0 };
}
