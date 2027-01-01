/**
 * The question a chat's access request puts into one of its Workbench threads (`omp-app access ask --thread`): the person
 * sees there that the chat waits for them at another computer. The app asks it and settles it by itself once the request
 * is answered: nothing is allowed in a thread.
 */
import {
  ThreadId,
  WORK_THREAD_WITHDRAWN,
  type WorkThreadAnswer,
  WorkThreadId,
} from "@omp-app/contracts";
import type { AccessQuestions } from "../devices/access/asks";
import type { QuestionTypes } from "./question-types";
import type { SharedThreads } from "./shared";
import type { WorkThreadStore } from "./store";

const APP = { kind: "app" } as const;
const QUESTION = "access";

export function accessQuestions(
  store: WorkThreadStore,
  shared: SharedThreads,
  types: QuestionTypes,
): AccessQuestions {
  return {
    ask: async ({ thread, chat, text, context }) => {
      const id = WorkThreadId.safeParse(thread).data;
      const summary = id === undefined ? undefined : store.read(id)?.summary;
      if (summary === undefined || !shared.chatsOf(summary).includes(ThreadId.parse(chat)))
        throw new Error(`this chat has no thread ${thread}.`);
      if (summary.state === "closed") throw new Error(`thread ${thread} is closed.`);
      const question = { id: QUESTION, question: text, context, options: [], multi: false };
      const { entry } = await store.post(
        summary.id,
        { type: "question", questions: [{ ...question, header: "Agent access" }] },
        APP,
      );
      await types.said(summary.id, entry.id, new Map([[QUESTION, "do"]]));
      return entry.id;
    },
    settle: async ({ thread, ask }, how) => {
      const id = WorkThreadId.parse(thread);
      const asked = store.askOf(id, ask);
      if (asked === null || asked.sent.has(QUESTION)) return;
      const answer: WorkThreadAnswer =
        "answer" in how
          ? { picked: [], typed: how.answer, skipped: false }
          : {
              picked: [],
              note: "withdrawn" in how ? `${WORK_THREAD_WITHDRAWN} ${how.withdrawn}` : how.skipped,
              skipped: true,
            };
      // What the person wrote there themselves stays as it is.
      if (!asked.answers.has(QUESTION))
        await store.post(id, { type: "answer", ask, questionId: QUESTION, answer }, APP);
      await store.post(id, { type: "sent", ask, questionIds: [QUESTION] }, APP);
    },
  };
}
