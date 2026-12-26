import type { AppClient } from "@omp-app/client";
import {
  type OpenQuestionsList,
  QuestionsPort,
  type TodoBoard,
  TodosPort,
} from "@omp-app/contracts";
import { isOmpQuestion } from "@omp-app/contracts/chat-host";
import { useEffect, useState, useSyncExternalStore } from "react";
import { afterOutage, follow } from "../follow";
import { useToAnswer } from "../panels/workbench/questionTypes";
import { sharedListOf } from "../panels/workbench/threads";

/** Today as `YYYY-MM-DD`, in this device's own time. */
function today(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** How many of omp's questions stop a chat until you answer, in every chat. */
export function openQuestionsIn(list: OpenQuestionsList): number {
  return list.chats.reduce((count, chat) => count + chat.requests.filter(isOmpQuestion).length, 0);
}

/** How many to-dos not done are due today or before. */
export function dueIn(board: TodoBoard, on: string = today()): number {
  return board.items.filter(
    (item) =>
      (item.state === "open" || item.state === "doing") && item.due !== null && item.due <= on,
  ).length;
}

/**
 * What waits for you on the dashboard (D7): omp's questions that stop a chat, Workbench's threads with something to
 * answer (not those that only wait for something you have to do yourself), and the to-dos due today or before, kept
 * current from the server's events; read again each hour, so a day that turns counts the next day's. An older server has
 * none.
 */
export function useDashboardWaiting(client: AppClient): number {
  const [questions, setQuestions] = useState(0);
  const [due, setDue] = useState(0);
  // Only their number is followed: the list is new with each thing any agent writes in any thread.
  const shared = sharedListOf(client);
  const toAnswer = useToAnswer(client);
  const threads = useSyncExternalStore(
    shared.subscribe,
    () => shared.getSnapshot().list?.threads.filter(toAnswer).length ?? 0,
  );
  useEffect(() => {
    let active = true;
    const readQuestions = (): void => {
      client
        .port(QuestionsPort)
        .list({})
        .then(
          (listed) => active && setQuestions(openQuestionsIn(listed)),
          () => undefined,
        );
    };
    const readTodos = (): void => {
      client
        .port(TodosPort)
        .list({})
        .then(
          (board) => active && setDue(dueIn(board)),
          () => undefined,
        );
    };
    readQuestions();
    readTodos();
    const stopQuestions = follow(client.subscribe(QuestionsPort, "changed"), readQuestions);
    const stopTodos = follow(client.subscribe(TodosPort, "changed"), readTodos);
    const hourly = setInterval(readTodos, 3_600_000);
    // Back from an outage: questions and to-dos changed meanwhile.
    const stopOutage = afterOutage(client, () => {
      readQuestions();
      readTodos();
    });
    return () => {
      active = false;
      stopQuestions();
      stopTodos();
      stopOutage();
      clearInterval(hourly);
    };
  }, [client]);
  return questions + threads + due;
}

/** The dashboard button's name: what waits is said, as the Questions button says it. */
export const dashboardLabel = (waiting: number): string =>
  waiting > 0 ? `Dashboard, ${waiting} waiting for you` : "Dashboard";

/** Runs `act` on the dashboard's element `selector` once the dashboard shows it, for up to `waitMs`. */
function onceShown(selector: string, act: (element: HTMLElement) => void, waitMs = 3_000): void {
  const until = performance.now() + waitMs;
  const look = (): void => {
    const element = document.querySelector<HTMLElement>(`[data-tour="dashboard"] ${selector}`);
    if (element !== null) {
      act(element);
      return;
    }
    if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** The to-do list's field for a new item, once the dashboard shows it: brought into view with the caret in it. */
export function focusNewTodo(): void {
  onceShown('input[aria-label="New to-do"]', (field) => {
    field.scrollIntoView({ block: "center" });
    field.focus();
  });
}

/** The to-do list, once the dashboard shows it: brought into view at the top. */
export function showTodoList(): void {
  onceShown('[aria-label="To-do list"]', (list) => list.scrollIntoView({ block: "start" }));
}
