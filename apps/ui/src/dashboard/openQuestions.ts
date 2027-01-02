/**
 * Every chat's questions that wait for an answer (omp's questions that stop a chat), for the dashboard on the web and
 * in the iPhone app: no DOM, React's hooks only.
 */
import type { AppClient } from "@omp-app/client";
import { type OpenQuestionsChat, OpenQuestionsList, QuestionsPort } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { keepReading } from "../follow";
import { lastSeen } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { inOrder } from "../sidebar/inOrder";
import { problemWords } from "./problems";

const LATER = "This server cannot show questions from all chats yet. Update the server.";

/** The list as this device saw it last: shown at once, after a reload too, while it is read again. */
const kept = lastSeen<OpenQuestionsList>("open-questions", (stored) => {
  const parsed = OpenQuestionsList.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
});

/** On how many places each connection's list was read and is followed now: what is kept is as the server has it. */
const followed = new WeakMap<AppClient, number>();
const follows = (client: AppClient, more: 1 | -1): void =>
  void followed.set(client, (followed.get(client) ?? 0) + more);

/**
 * Every chat's questions that wait, read again each time the server says they changed and after an outage. `current`:
 * nothing until they are read, rather than what this device saw last.
 */
export function useOpenQuestions(
  client: AppClient,
  current = false,
): {
  readonly chats: readonly OpenQuestionsChat[] | null;
  readonly problem: string | null;
} {
  const [chats, setChats] = useState<readonly OpenQuestionsChat[] | null>(() =>
    current && (followed.get(client) ?? 0) === 0 ? null : (kept.get()?.chats ?? null),
  );
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    /** Whether this place counts among those that follow it. */
    let counted = false;
    const begins = inOrder();
    const read = (): void => {
      const isNewest = begins();
      client
        .port(QuestionsPort)
        .list({})
        .then(
          (listed) => {
            if (!active || !isNewest()) return;
            if (!counted) follows(client, 1);
            counted = true;
            kept.set(listed);
            setChats(listed.chats);
            setProblem(null);
          },
          (failure: unknown) =>
            active && setProblem(problemWords(failure, LATER, "load the questions")),
        );
    };
    const stop = keepReading(client, QuestionsPort, read);
    return () => {
      active = false;
      if (counted) follows(client, -1);
      stop();
    };
  }, [client]);
  // A round's own wait is timed there.
  const waits = !current && chats === null && problem === null;
  useWaitProbe(client, "dashboard: questions", waits, "dashboard");
  return { chats, problem };
}

/** A folder's last part, as a chat's place is named under its questions; null for no folder. */
export const folderName = (folder: string | null): string | null =>
  folder === null ? null : (folder.split("/").filter(Boolean).at(-1) ?? folder);
