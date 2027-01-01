import type { AppClient } from "@omp-app/client";
import type { RunningChat } from "@omp-app/contracts";
import { Pause, Play } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { ChatTarget } from "../chat/controller";
import { useHoldChats } from "../chat/holdChats";
import { partWords, spendWords } from "../panels/usage/usage-words";
import { useModels, useShares } from "./chatsUsage";
import { STATE_DOT } from "./palette";
import { useChatHold } from "./useChatHold";

/**
 * One button over several running chats, all of them or a provider's: it pauses them, or resumes them once all are
 * paused, and offers Undo.
 */
export function HoldChats({
  client,
  chats,
  provider,
}: {
  readonly client: AppClient;
  readonly chats: readonly RunningChat[];
  /** Whose chats they are; none for every chat. */
  readonly provider?: string;
}): ReactNode {
  const { next, busy, problem, press } = useHoldChats(client, chats);
  const verb = next === "pause" ? "Pause" : "Resume";
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        className="max-sm:h-11 tablet:h-11"
        disabled={busy}
        {...(provider === undefined ? {} : { "aria-label": `${verb} chats on ${provider}` })}
        onClick={press}
      >
        {next === "pause" ? <Pause /> : <Play />}
        {verb} {provider === undefined ? "all" : "chats"}
      </Button>
      {problem !== null && (
        <p role="alert" className="basis-full text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </>
  );
}

/**
 * Every chat running now (#15): what it does, the model it answers with, its part of its provider's 5-hour window and
 * what it spent there; open it, or pause and continue it, as `/pause` does, from here, or all of them at once.
 */
export function ChatsSection({
  client,
  running,
  onOpenChat,
}: {
  readonly client: AppClient;
  readonly running: readonly RunningChat[];
  readonly onOpenChat?: (target: ChatTarget) => void;
}): ReactNode {
  const models = useModels(client, running);
  const shares = useShares(client);
  const { now, hold, problem } = useChatHold(client);

  if (running.length === 0) {
    return <p className="text-[0.8125rem] text-t3">No chats are running.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-[0.8125rem] text-t2">
          {running.length} running {running.length === 1 ? "chat" : "chats"}
        </p>
        <HoldChats client={client} chats={running} />
      </div>
      <ul aria-label="Running chats" className="flex flex-col">
        {running.map((chat) => {
          const model = models.get(chat.threadId);
          const window =
            model === undefined
              ? undefined
              : shares?.providers.find((each) => each.providerId === model.provider);
          const part = window?.chats.find((each) => each.threadId === chat.threadId);
          const name = chat.title ?? "New chat";
          const { state, words } = now(chat);
          return (
            <li
              key={chat.threadId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-l2 py-2 last:border-b-0"
            >
              <div className="flex min-w-0 flex-1 basis-56 flex-col">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className={`size-2 shrink-0 rounded-full ${STATE_DOT[state]}`}
                  />
                  <span className="truncate text-[0.8125rem] font-medium text-t1">{name}</span>
                </span>
                <span className="truncate pl-4 text-xs text-t3">
                  {words}
                  {model === undefined ? "" : ` · ${model.name}`}
                  {part === undefined
                    ? ""
                    : ` · ${partWords(part.share)} of ${model?.provider ?? ""}'s 5-hour window, ${spendWords(part.cost)}`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {state === "paused" ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-sm:h-11"
                    aria-label={`Continue ${name}`}
                    onClick={() => hold(chat.threadId, "working")}
                  >
                    <Play />
                    Continue
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-sm:h-11"
                    aria-label={`Pause ${name}`}
                    onClick={() => hold(chat.threadId, "paused")}
                  >
                    <Pause />
                    Pause
                  </Button>
                )}
                {onOpenChat !== undefined && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-sm:h-11"
                    aria-label={`Open ${name}`}
                    onClick={() =>
                      onOpenChat({
                        kind: "existing",
                        threadId: chat.threadId,
                        sessionFile: chat.sessionFile,
                        folder: chat.folder,
                      })
                    }
                  >
                    Open
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </div>
  );
}
