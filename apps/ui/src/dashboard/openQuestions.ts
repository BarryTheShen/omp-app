/**
 * Every chat's questions that wait for an answer (omp's questions that stop a chat), for the dashboard on the web and
 * in the iPhone app: no DOM, React's hooks only.
 */
import type { AppClient } from "@omp-app/client";
import { type OpenQuestionsChat, OpenQuestionsList, QuestionsPort } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { follow } from "../follow";
import { lastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { problemWords } from "./problems";

const LATER = "Questions from every chat come with the next server update.";

/** The list as this device saw it last: shown at once, after a reload too, while it is read again. */
const kept = lastSeen<OpenQuestionsList>("open-questions", (stored) => {
  const parsed = OpenQuestionsList.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
});

/** Every chat's questions that wait, read again each time the server says they changed. */
export function useOpenQuestions(client: AppClient): {
  readonly chats: readonly OpenQuestionsChat[] | null;
  readonly problem: string | null;
} {
  const [chats, setChats] = useState<readonly OpenQuestionsChat[] | null>(
    () => kept.get()?.chats ?? null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const read = (): void => {
      client
        .port(QuestionsPort)
        .list({})
        .then(
          (listed) => {
            if (!active) return;
            kept.set(listed);
            setChats(listed.chats);
            setProblem(null);
          },
          (failure: unknown) =>
            active && setProblem(problemWords(failure, LATER, "read the questions")),
        );
    };
    read();
    const stop = follow(client.subscribe(QuestionsPort, "changed"), read);
    return () => {
      active = false;
      stop();
    };
  }, [client]);
  useWaitProbe(client, "dashboard: questions", chats === null && problem === null, "dashboard");
  return { chats, problem };
}

/** A folder's last part, as a chat's place is named under its questions; null for no folder. */
export const folderName = (folder: string | null): string | null =>
  folder === null ? null : (folder.split("/").filter(Boolean).at(-1) ?? folder);
