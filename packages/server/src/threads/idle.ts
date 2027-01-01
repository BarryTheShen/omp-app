import type { WorkThreadId } from "@omp-app/contracts";
import type { WorkThreadStore } from "./store";

/**
 * How long a quick question (a thread of kind Question) stays open after the chat's last word, with nothing from the
 * person since and nothing waiting on them: 15 minutes (an hour until 2026-12-01, a day until 2026-11-30). Chats leave
 * their answered question threads open for it, so the answer can be read and followed up first.
 */
export const QUESTION_IDLE_MS = 15 * 60 * 1000;
/** How often the server looks for them: a question closes within a minute of its 15. */
const SWEEP_MS = 60 * 1000;
const APP = { kind: "app" } as const;

/** What the app writes in a quick question it closes. */
export const IDLE_CLOSED_TEXT =
  "Closed automatically 15 minutes after the chat's last reply. Reopen the thread to continue.";

/** Every note the app has left closing a question, this one and the ones before: none is a row's preview. */
export const IDLE_CLOSED_TEXTS: ReadonlySet<string> = new Set([
  IDLE_CLOSED_TEXT,
  "Closed 15 minutes after the chat's last reply, with nothing from you since: a quick question closes by itself once it is answered. Reopen it to go on.",
  "Closed after 15 minutes without activity: a quick question closes by itself once nothing in it waits on you. Reopen it to go on.",
  "Closed after an hour without activity: a quick question closes by itself once nothing in it waits on you. Reopen it to go on.",
  "Closed after a day without activity: a quick question closes by itself once nothing in it waits on you. Reopen it to go on.",
]);

/**
 * Closes the quick questions that are done with: open threads of kind Question whose last word is their own chat's, 15
 * minutes old, with no question waiting on the person. The person's own word last (a message, an answer, a reopen)
 * keeps it open until the chat answers: a question is never closed unanswered, and the time runs from the chat's answer,
 * not from the person's last word. So does the word of another chat, which asked it and waits for the answer. The app's
 * own entries are not words. Bugs, features and tasks hold real work and are never closed on a timer, nor is a thread
 * `atWork` says an agent's job still needs: closed, it would end the job. Answers the threads closed.
 */
export async function closeIdleQuestions(
  store: WorkThreadStore,
  now: number,
  atWork: (thread: WorkThreadId) => boolean = () => false,
): Promise<WorkThreadId[]> {
  const closed: WorkThreadId[] = [];
  for (const thread of store.list()) {
    if (thread.kind !== "question" || thread.state !== "open" || thread.unanswered > 0) continue;
    const last = store
      .read(thread.id)
      ?.entries.filter((entry) => entry.by.kind !== "app")
      .at(-1);
    if (last === undefined || now - last.at < QUESTION_IDLE_MS) continue;
    if (last.by.kind !== "chat" || last.by.threadId !== (thread.owner ?? last.by.threadId))
      continue;
    if (atWork(thread.id)) continue;
    await store.post(thread.id, { type: "update", text: IDLE_CLOSED_TEXT }, APP);
    await store.post(thread.id, { type: "state", state: "closed" }, APP);
    closed.push(thread.id);
  }
  return closed;
}

/** Looks for idle quick questions at the start and every five minutes after; stops when the answer is called. */
export function startIdleQuestionCloser(options: {
  readonly store: WorkThreadStore;
  readonly atWork?: (thread: WorkThreadId) => boolean;
  readonly now?: () => number;
  /** Hears of each one it closed. */
  readonly onClosed?: (thread: WorkThreadId) => Promise<void>;
  readonly onProblem?: (problem: string) => void;
}): () => void {
  const now = options.now ?? Date.now;
  const sweep = (): void => {
    closeIdleQuestions(options.store, now(), options.atWork)
      .then(async (closed) => {
        for (const thread of closed) await options.onClosed?.(thread);
      })
      .catch((error: unknown) =>
        options.onProblem?.(error instanceof Error ? error.message : String(error)),
      );
  };
  sweep();
  const timer = setInterval(sweep, SWEEP_MS);
  return () => clearInterval(timer);
}
