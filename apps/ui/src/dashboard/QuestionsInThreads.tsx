import type { AppClient } from "@omp-app/client";
import { asSentence, type WorkThreadQuestionType } from "@omp-app/contracts";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { aheadAt } from "../panels/workbench/questionClocks";
import { QUESTION_TYPES, setQuestionType } from "../panels/workbench/questionTypes";
import type { ThreadItem } from "../panels/workbench/round";
import { TypeMark } from "../panels/workbench/TypeMark";
import { sinceText, useMinute } from "../panels/workbench/threads";
import { useWaitingItems } from "../panels/workbench/waitingQuestions";
import { useWaitProbe } from "../perf/waits";
import { useThreadsNamed } from "../vendor/collab-web/components/transcript/threadNames";
import { failureText } from "./problems";
import { useSeen } from "./useSeen";

/** How many of a type show before "Show … more". */
const SHOWN = 5;

/** Opens a question's thread at the entry that asks it. */
type OpenAsk = (thread: string, ask: string) => void;

/**
 * What the chats ask in Workbench's threads, in every chat, by what it needs of the person: to decide, something only
 * they know, or something they have to do first. Read once the part comes into view.
 */
export function QuestionsInThreads({
  client,
  onOpen,
}: {
  readonly client: AppClient;
  readonly onOpen: OpenAsk;
}): ReactNode {
  const [place, seen] = useSeen<HTMLDivElement>("100%");
  return (
    <div ref={place}>
      {seen ? (
        <ByType client={client} onOpen={onOpen} />
      ) : (
        <p className="text-sm text-t3">Loading…</p>
      )}
    </div>
  );
}

function ByType({
  client,
  onOpen,
}: {
  readonly client: AppClient;
  readonly onOpen: OpenAsk;
}): ReactNode {
  const waiting = useWaitingItems(client);
  useWaitProbe(client, "dashboard: questions in threads", waiting === null, "dashboard");
  const [problem, setProblem] = useState<string | null>(null);
  if (waiting === null) return <p className="text-sm text-t3">Loading…</p>;
  // omp's own questions that stop a chat are the part above.
  const items = [
    ...waiting.answer.filter((item): item is ThreadItem => item.kind === "thread"),
    ...waiting.toDo,
  ];
  if (items.length === 0) return <p className="text-sm text-t3">No threads are waiting for you.</p>;
  const move = (item: ThreadItem, type: WorkThreadQuestionType): void => {
    const { thread, ask, question } = item.asked;
    setProblem(null);
    setQuestionType(client, { thread, ask, question: question.id }, type).catch(
      (failure: unknown) =>
        setProblem(`Could not change the question. ${asSentence(failureText(failure))}`),
    );
  };
  return (
    <div className="flex flex-col gap-3">
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <div className="grid gap-x-4 gap-y-5 @3xl:grid-cols-[repeat(auto-fit,minmax(17rem,1fr))] @3xl:items-start">
        {QUESTION_TYPES.map(({ type, name }) => {
          const own = items.filter((item) => item.type === type);
          return own.length === 0 ? null : (
            <Group key={type} name={name} items={own} onOpen={onOpen} onMove={move} />
          );
        })}
      </div>
    </div>
  );
}

function Group({
  name,
  items,
  onOpen,
  onMove,
}: {
  readonly name: string;
  readonly items: readonly ThreadItem[];
  readonly onOpen: OpenAsk;
  readonly onMove: (item: ThreadItem, type: WorkThreadQuestionType) => void;
}): ReactNode {
  const now = useMinute();
  const named = useThreadsNamed();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <section aria-label={name} className="flex min-w-0 flex-col gap-1">
      <h4 className="flex items-baseline gap-1.5 px-2 text-xs font-medium text-t2">
        {name}
        <span className="text-t3 tabular-nums">{items.length}</span>
      </h4>
      <ul className="flex flex-col gap-0.5">
        {shown.map((item) => {
          const { thread, ask, question, chatTitle, title, askedAt } = item.asked;
          return (
            <li key={item.key} className="flex items-start gap-2 rounded-md pr-2 hover:bg-l1">
              <button
                type="button"
                onClick={() => onOpen(thread, ask)}
                className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:py-2.5"
              >
                <span className="line-clamp-2 text-[0.8125rem] break-words text-t1">
                  {named(question.question)}
                </span>
                <span className="line-clamp-1 text-xs text-t3">
                  {[
                    ...(item.clock === null ? [] : [`continues ${aheadAt(item.clock, now)}`]),
                    sinceText(askedAt, now),
                    ...(chatTitle === null ? [] : [chatTitle]),
                    title,
                  ].join(" · ")}
                </span>
              </button>
              {item.type !== null && (
                <span className="pt-2">
                  <TypeMark type={item.type} onPick={(type) => onMove(item, type)} />
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {items.length > SHOWN && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start max-sm:h-11"
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show ${items.length - SHOWN} more`}
        </Button>
      )}
    </section>
  );
}
