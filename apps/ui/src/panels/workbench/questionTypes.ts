/**
 * What each question that waits needs of the person: something to decide, something only they know, or something they have
 * to do first (`question-types`), and their change of it. No DOM: the web app, the desktop's window and the phone draw it.
 */
import type { AppClient } from "@omp-app/client";
import {
  questionTypeKey,
  WORK_THREAD_QUESTION_TYPES_SECTION,
  type WorkThreadId,
  type WorkThreadQuestionType,
  WorkThreadQuestionTypes,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { type Press, Pressed } from "../../pressed";
import { useStatusSection } from "../../status/useStatus";

/** The types in the order the person goes through them, by the words they read. */
export const QUESTION_TYPES: readonly {
  readonly type: WorkThreadQuestionType;
  readonly name: string;
  readonly says: string;
}[] = [
  { type: "decide", name: "Decision", says: "A choice or an opinion." },
  { type: "tell", name: "Information", says: "Something only you know." },
  {
    type: "do",
    name: "Action",
    says: "Something you have to do before you can answer. Not asked one by one.",
  },
];
export const typeName = (type: WorkThreadQuestionType): string =>
  QUESTION_TYPES.find((each) => each.type === type)?.name ?? type;

/** A question in its thread. */
export interface QuestionPlace {
  readonly thread: WorkThreadId;
  readonly ask: string;
  readonly question: string;
}
interface Move {
  readonly place: QuestionPlace;
  readonly type: WorkThreadQuestionType;
}

const MOVES = new WeakMap<AppClient, Pressed<string, Move>>();
/** The changes this page sent that the server has not answered for: every view shows them. */
function movesOf(client: AppClient): Pressed<string, Move> {
  const moves = MOVES.get(client) ?? new Pressed<string, Move>();
  MOVES.set(client, moves);
  return moves;
}

/** The person says what a question needs of them; it shows at the press, and rejects as the server does. */
export function setQuestionType(
  client: AppClient,
  place: QuestionPlace,
  type: WorkThreadQuestionType,
): Promise<unknown> {
  const { thread, ask, question } = place;
  return movesOf(client).press(`${thread}:${questionTypeKey(ask, question)}`, { place, type }, () =>
    client.port(WorkThreadsPort).setQuestionType({ id: thread, ask, questionId: question, type }),
  );
}

/** The types with what was pressed since; one answered meanwhile waits no more, and has none. */
export function withMoves(
  types: WorkThreadQuestionTypes,
  moves: readonly Press<string, Move>[],
): WorkThreadQuestionTypes {
  let shown = types;
  for (const {
    as: { place, type },
  } of moves) {
    const own = shown[place.thread];
    const key = questionTypeKey(place.ask, place.question);
    if (own?.[key] === undefined || own[key] === type) continue;
    shown = { ...shown, [place.thread]: { ...own, [key]: type } };
  }
  return shown;
}

/**
 * The types of the questions that wait, by thread; null until they are read, and on a server that does not sort them
 * (`sortsQuestions`).
 */
export function useQuestionTypes(client: AppClient): WorkThreadQuestionTypes | null {
  const { value } = useStatusSection<unknown>(
    client,
    "threads",
    WORK_THREAD_QUESTION_TYPES_SECTION,
  );
  const moves = movesOf(client);
  const pressed = useSyncExternalStore(moves.subscribe, moves.getSnapshot);
  const types = useMemo(() => {
    const read = WorkThreadQuestionTypes.safeParse(value);
    return read.success ? read.data : null;
  }, [value]);
  return useMemo(() => (types === null ? null : withMoves(types, pressed)), [types, pressed]);
}
export const sortsQuestions = (client: AppClient): boolean =>
  client.hasCapability("host.question-types");

/** A question's type; null for one that has none: it does not wait, or the server does not sort them. */
export const typeOf = (
  types: WorkThreadQuestionTypes | null,
  { thread, ask, question }: QuestionPlace,
): WorkThreadQuestionType | null => types?.[thread]?.[questionTypeKey(ask, question)] ?? null;

/** How many questions there are of each type. */
export type QuestionCounts = Readonly<Record<WorkThreadQuestionType, number>>;

/** `now`, or `was` while the numbers are the same, so that what shows them is drawn again only for others. */
export const sameCounts = (was: QuestionCounts | null, now: QuestionCounts): QuestionCounts =>
  was !== null && was.decide === now.decide && was.tell === now.tell && was.do === now.do
    ? was
    : now;

/** How many of a thread's questions wait, of each type; one without a type yet is to decide. */
export function asksOf(
  { id, unanswered }: Pick<WorkThreadSummary, "id" | "unanswered">,
  types: WorkThreadQuestionTypes | null,
): QuestionCounts {
  const those = Object.values(types?.[id] ?? {});
  // The count comes with the thread, the types a moment later: together they are never more than wait.
  const toDo = Math.min(unanswered, those.filter((type) => type === "do").length);
  const tell = Math.min(unanswered - toDo, those.filter((type) => type === "tell").length);
  return { decide: unanswered - toDo - tell, tell, do: toDo };
}

/** How many of a thread's questions the person can answer, and how many things they have to do themselves. */
export function waitsFor(
  thread: Pick<WorkThreadSummary, "id" | "unanswered">,
  types: WorkThreadQuestionTypes | null,
): { readonly answer: number; readonly toDo: number } {
  const { decide, tell, do: toDo } = asksOf(thread, types);
  return { answer: decide + tell, toDo };
}

/** Says of a thread whether it holds something the person can answer. */
export type ToAnswer = (thread: WorkThreadSummary) => boolean;
/**
 * What the counters count: a thread with something to answer, not one that only waits for something the person has to do
 * themselves. While the types are on their way it is none, so that a number never shrinks as they come.
 */
export function useToAnswer(client: AppClient): ToAnswer {
  const types = useQuestionTypes(client);
  const reading = types === null && sortsQuestions(client);
  return useCallback(
    (thread) => !reading && thread.state === "open" && waitsFor(thread, types).answer > 0,
    [types, reading],
  );
}

/** What a thread's row says of them: "2 questions", "1 to do yourself"; null for none. */
export const answerWords = (count: number): string | null =>
  count === 0 ? null : `${count} question${count === 1 ? "" : "s"}`;
export const toDoWords = (count: number): string | null =>
  count === 0 ? null : `${count} for you to do`;
