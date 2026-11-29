import type { WorkThreadId } from "@omp-app/contracts";
import type { WorkThreadStore } from "./store";

/** How long a quick question (a thread of kind Question) stays open with nothing new and nothing waiting on the person. */
export const QUESTION_IDLE_MS = 24 * 60 * 60 * 1000;
/** How often the server looks for them. */
const SWEEP_MS = 60 * 60 * 1000;
const APP = { kind: "app" } as const;

/** What the app writes in a quick question it closes. */
export const IDLE_CLOSED_TEXT =
  "Closed after a day without activity: a quick question closes by itself once nothing in it waits on you. Reopen it to go on.";

/**
 * Closes the quick questions that are done with: open threads of kind Question with no unanswered question and no entry
 * for a day. Bugs, features and tasks hold real work and are never closed on a timer. Answers the threads closed.
 */
export async function closeIdleQuestions(
  store: WorkThreadStore,
  now: number,
): Promise<WorkThreadId[]> {
  const closed: WorkThreadId[] = [];
  for (const thread of store.list()) {
    if (thread.kind !== "question" || thread.state !== "open" || thread.unanswered > 0) continue;
    if (now - thread.updatedAt < QUESTION_IDLE_MS) continue;
    await store.post(thread.id, { type: "update", text: IDLE_CLOSED_TEXT }, APP);
    await store.post(thread.id, { type: "state", state: "closed" }, APP);
    closed.push(thread.id);
  }
  return closed;
}

/** Looks for idle quick questions at the start and every hour after; stops when the answer is called. */
export function startIdleQuestionCloser(options: {
  readonly store: WorkThreadStore;
  readonly now?: () => number;
  readonly onProblem?: (problem: string) => void;
}): () => void {
  const now = options.now ?? Date.now;
  const sweep = (): void => {
    closeIdleQuestions(options.store, now()).catch((error: unknown) =>
      options.onProblem?.(error instanceof Error ? error.message : String(error)),
    );
  };
  sweep();
  const timer = setInterval(sweep, SWEEP_MS);
  return () => clearInterval(timer);
}
