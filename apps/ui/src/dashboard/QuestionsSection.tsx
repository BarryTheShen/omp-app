import type { AppClient } from "@omp-app/client";
import { ChatSessionPort } from "@omp-app/contracts";
import { isOmpQuestion } from "@omp-app/contracts/chat-host";
import { type ReactNode, useMemo } from "react";
import { Button } from "@/components/ui/button";
import type { ChatTarget } from "../chat/controller";
import { OmpQuestionCard } from "../chat/HostRequests";
import { LinkPlace } from "../links/LinkEngine";
import { folderName, useOpenQuestions } from "./openQuestions";

/**
 * omp's questions that stop a chat until you answer, in every chat, each chat's under its name, as above the chat's
 * message box. Answered here, a question leaves once omp has its answer; Open chat goes to it. Questions asked in
 * threads are in the Workbench beside this.
 */
export function QuestionsSection({
  client,
  onOpenChat,
}: {
  readonly client: AppClient;
  readonly onOpenChat?: (target: ChatTarget) => void;
}): ReactNode {
  const { chats, problem } = useOpenQuestions(client);
  const session = useMemo(() => client.port(ChatSessionPort), [client]);
  return (
    <div className="flex flex-col gap-4">
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      {chats !== null && chats.length === 0 && (
        <p className="text-sm text-t3">
          No chat is stopped waiting for you. When omp stops a chat to ask you, the question shows
          here and above the chat's message box.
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
                <OmpQuestionCard
                  key={request.id}
                  request={request}
                  client={client}
                  answerWith={(answer) =>
                    session.answer({ threadId: chat.threadId, id: request.id, answer })
                  }
                />
              ))}
            </LinkPlace>
          </section>
        );
      })}
    </div>
  );
}
