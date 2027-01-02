import type { AppClient } from "@omp-app/client";
import { ChatSessionPort } from "@omp-app/contracts";
import { isOmpQuestion, type OmpQuestionRequest } from "@omp-app/contracts/chat-host";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ChatTarget } from "../chat/controller";
import { OmpQuestionCard } from "../chat/HostRequests";
import { LinkPlace } from "../links/LinkEngine";
import { sortsQuestions } from "../panels/workbench/questionTypes";
import { ompCount, ompWords, type ThreadItem } from "../panels/workbench/round";
import { useWaitingItems } from "../panels/workbench/waitingQuestions";
import { useWaitProbe } from "../perf/waits";
import { folderName, useOpenQuestions } from "./openQuestions";
import { QuestionsInThreads } from "./QuestionsInThreads";

/**
 * A card of several questions is as long as the page: it stands as a row, its first question and how many there are,
 * and opens on the card. What was filled in stays while it is closed. One question is answered right there.
 */
function Folded({
  request,
  children,
}: {
  readonly request: OmpQuestionRequest;
  readonly children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const inside = useId();
  const many = ompCount(request);
  if (many === 1) return children;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={opened ? inside : undefined}
        className="flex min-h-11 w-full items-center gap-3 rounded-md border border-l2 px-3 py-1.5 text-left text-sm text-t1 outline-none hover:bg-l1/50 focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          setOpen(!open);
          setOpened(true);
        }}
      >
        <span className="min-w-0 flex-1 truncate">{ompWords(request)}</span>
        <span className="shrink-0 text-xs text-t3">{many} questions</span>
        <Chevron aria-hidden="true" className="size-4 shrink-0 text-t3" />
      </button>
      {opened && (
        <div id={inside} hidden={!open}>
          {children}
        </div>
      )}
    </>
  );
}

/**
 * What waits for the person, in every chat: first omp's questions that stop a chat until they are answered, each chat's
 * under its name, as above the chat's message box (answered here, a question leaves once omp has its answer); then
 * those asked in Workbench's threads, by what they need. Nothing waits: nothing shows.
 */
export function WaitingSection({
  client,
  onOpenChat,
  onOpenThread,
}: {
  readonly client: AppClient;
  readonly onOpenChat?: (target: ChatTarget) => void;
  /** Opens a question's thread at the entry that asks it. */
  readonly onOpenThread: (thread: string, ask: string) => void;
}): ReactNode {
  const { chats, problem } = useOpenQuestions(client);
  const waiting = useWaitingItems(client);
  useWaitProbe(client, "dashboard: what waits", waiting === null, "dashboard");
  const session = useMemo(() => client.port(ChatSessionPort), [client]);
  // Sorted by what they need; an older server does not sort them, and the Workbench below has them.
  const inThreads =
    waiting === null || !sortsQuestions(client)
      ? []
      : [
          ...waiting.answer.filter((item): item is ThreadItem => item.kind === "thread"),
          ...waiting.toDo,
        ];
  if (problem === null && (chats ?? []).length === 0 && inThreads.length === 0) return null;
  return (
    <section
      aria-label="Waiting for you"
      className="flex flex-col gap-4 rounded-lg border border-l2 bg-panel p-4"
    >
      <h3 className="text-sm font-medium text-t1">Waiting for you</h3>
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      {(chats ?? []).map((chat) => {
        const name = chat.title ?? "A new chat";
        const where = folderName(chat.folder);
        return (
          <section
            key={chat.threadId}
            aria-label={`Questions from ${name}`}
            className="flex flex-col gap-2"
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h4 className="min-w-0 truncate text-sm font-medium text-t1">{name}</h4>
              {where !== null && <span className="text-xs text-t3">in {where}</span>}
              {onOpenChat !== undefined && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="ml-auto max-sm:h-11"
                  onClick={() =>
                    onOpenChat({
                      kind: "existing",
                      threadId: chat.threadId,
                      sessionFile: null,
                      ...(chat.folder === null ? {} : { folder: chat.folder }),
                    })
                  }
                >
                  Open chat
                </Button>
              )}
            </div>
            {/* Its questions' file links start in its own folder, as in the chat (the app's link engine). */}
            <LinkPlace folder={chat.folder}>
              {chat.requests.filter(isOmpQuestion).map((request) => (
                <Folded key={request.id} request={request}>
                  <OmpQuestionCard
                    request={request}
                    client={client}
                    answerWith={(answer) =>
                      session.answer({ threadId: chat.threadId, id: request.id, answer })
                    }
                  />
                </Folded>
              ))}
            </LinkPlace>
          </section>
        );
      })}
      {inThreads.length > 0 && (
        <QuestionsInThreads client={client} items={inThreads} onOpen={onOpenThread} />
      )}
    </section>
  );
}
