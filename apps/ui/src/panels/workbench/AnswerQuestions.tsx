import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { cn } from "cn";
import { ChevronRight, MessageCircleQuestionMark } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ChatTarget } from "../../chat/controller";
import { useOpenQuestions } from "../../dashboard/openQuestions";
import { openQuestionsIn } from "../../dashboard/waiting";
import { toAnswerOf, useAsksIn } from "./chatAsks";
import { answerWords, sortsQuestions } from "./questionTypes";
import { type Asks, RoundDialog } from "./RoundDialog";
import { chatOffer, thingsToDo } from "./round";

/** How many questions wait for the person, in the amber of what waits on them; a press asks them one at a time. */
export function AsksPill({
  count,
  onOpen,
  className,
}: {
  readonly count: number;
  readonly onOpen: () => void;
  readonly className?: string;
}): ReactNode {
  const words = answerWords(count);
  if (words === null) return null;
  return (
    <button
      type="button"
      aria-label={`${words} for you`}
      title="Answer them one at a time"
      onClick={onOpen}
      className={cn(
        "flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-warn/40 bg-warn/15 px-2.5 text-xs font-medium text-warn-ink tabular-nums outline-none hover:bg-warn/25 focus-visible:ring-2 focus-visible:ring-ring max-sm:h-11 max-sm:px-4 max-sm:text-sm tablet:h-11 tablet:px-4",
        className,
      )}
    >
      <MessageCircleQuestionMark className="size-3.5 shrink-0" aria-hidden />
      {words}
    </button>
  );
}

/** On the dashboard: every chat's questions, those that stop a chat among them. */
export function AnswerEveryChat({
  client,
  onOpenChat,
  className,
}: {
  readonly client: AppClient;
  readonly onOpenChat?: ((target: ChatTarget) => void) | undefined;
  readonly className?: string;
}): ReactNode {
  const { chats } = useOpenQuestions(client);
  const asked = toAnswerOf(useAsksIn(client, "every"));
  const stops = chats === null ? 0 : openQuestionsIn({ chats: [...chats] });
  const [asks, setAsks] = useState<Asks | null>(null);
  return (
    <>
      <AsksPill
        count={asked + stops}
        onOpen={() => setAsks("answer")}
        {...(className === undefined ? {} : { className })}
      />
      <RoundDialog
        client={client}
        chat={null}
        asks={asks}
        onClose={() => setAsks(null)}
        onOpenChat={onOpenChat}
      />
    </>
  );
}

/** On top of a chat's open threads: what it asks, one question at a time, and apart what the person has to do first. */
export function AnswerChat({
  client,
  chat,
  onOpenChat,
}: {
  readonly client: AppClient;
  readonly chat: ThreadId;
  readonly onOpenChat?: ((target: ChatTarget) => void) | undefined;
}): ReactNode {
  const counts = useAsksIn(client, () => chat);
  const [asks, setAsks] = useState<Asks | null>(null);
  const toDo = counts?.do ?? 0;
  const offer = counts === null ? null : chatOffer({ ...counts, do: 0 }, sortsQuestions(client));
  return (
    <>
      {(offer !== null || toDo > 0) && (
        <div className="flex shrink-0 flex-col gap-1 px-2 pb-2">
          {offer !== null && (
            <button
              type="button"
              onClick={() => setAsks("answer")}
              className="flex items-center gap-2.5 rounded-lg border border-warn/40 bg-warn/15 px-3 py-2 text-left outline-none hover:bg-warn/25 focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11"
            >
              <MessageCircleQuestionMark aria-hidden className="size-4 shrink-0 text-warn-ink" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium text-warn-ink">{offer.title}</span>
                {offer.from !== "" && <span className="text-xs text-t2">{offer.from}</span>}
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-warn-ink" />
            </button>
          )}
          {toDo > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="self-start text-t2 max-sm:h-11"
              onClick={() => setAsks("toDo")}
            >
              {thingsToDo(toDo)}
              <ChevronRight aria-hidden />
            </Button>
          )}
        </div>
      )}
      <RoundDialog
        client={client}
        chat={chat}
        asks={asks}
        onClose={() => setAsks(null)}
        onOpenChat={onOpenChat}
      />
    </>
  );
}
