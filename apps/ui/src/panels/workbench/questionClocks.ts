/**
 * The questions that go ahead by themselves (`question-clocks`): when and with what, how that is taken back, and the
 * person's word that one waits for them after all. No DOM: the web app and the phone draw it.
 */
import type { AppClient } from "@omp-app/client";
import {
  questionTypeKey,
  WORK_THREAD_QUESTION_CLOCKS_SECTION,
  WORK_THREAD_WENT_AHEAD,
  type WorkThreadAnswer,
  type WorkThreadQuestionClock,
  WorkThreadQuestionClocks,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { Pressed } from "../../pressed";
import { useStatusSection } from "../../status/useStatus";
import { moment } from "./etas";
import type { QuestionPlace } from "./questionTypes";

const STOPS = new WeakMap<AppClient, Pressed<string, true>>();
/** The clocks this page stopped that the server has not answered for: every view shows them gone. */
function stopsOf(client: AppClient): Pressed<string, true> {
  const stops = STOPS.get(client) ?? new Pressed<string, true>();
  STOPS.set(client, stops);
  return stops;
}
const keyOf = ({ thread, ask, question }: QuestionPlace): string =>
  `${thread}:${questionTypeKey(ask, question)}`;

/** The question waits for the person; it shows at the press, and rejects as the server does. */
export function waitForMe(client: AppClient, place: QuestionPlace): Promise<unknown> {
  const { thread, ask, question } = place;
  return stopsOf(client).press(keyOf(place), true, () =>
    client.port(WorkThreadsPort).stopQuestionClock({ id: thread, ask, questionId: question }),
  );
}

/** A question's clock; null for one that waits for the person. */
export type ClockOf = (place: QuestionPlace) => WorkThreadQuestionClock | null;

export function useQuestionClocks(client: AppClient): ClockOf {
  const { value } = useStatusSection<unknown>(
    client,
    "threads",
    WORK_THREAD_QUESTION_CLOCKS_SECTION,
  );
  const stops = stopsOf(client);
  const stopped = useSyncExternalStore(stops.subscribe, stops.getSnapshot);
  const clocks = useMemo(() => {
    const read = WorkThreadQuestionClocks.safeParse(value);
    return read.success ? read.data : {};
  }, [value]);
  return useCallback(
    (place) =>
      stopped.some(({ on }) => on === keyOf(place))
        ? null
        : (clocks[place.thread]?.[questionTypeKey(place.ask, place.question)] ?? null),
    [clocks, stopped],
  );
}

/** "at 2:00 PM", "tomorrow 2:00 PM", "Sat 2:00 PM"; "now" once its time is over. */
export function aheadAt({ at }: WorkThreadQuestionClock, now: number): string {
  if (at <= now) return "now";
  const when = moment(at, now);
  return /^\d/.test(when) ? `at ${when}` : when;
}

/** Under a question: when it goes ahead, and with what. */
export const clockWords = (clock: WorkThreadQuestionClock, now: number): string =>
  `Goes ahead with “${clock.pick}” ${aheadAt(clock, now)} if you say nothing.`;

/** Whether nobody gave an answer: the question went ahead, and its note says how that is taken back. */
export const wentAhead = (answer: Pick<WorkThreadAnswer, "note"> | undefined): boolean =>
  answer?.note?.startsWith(WORK_THREAD_WENT_AHEAD) === true;
