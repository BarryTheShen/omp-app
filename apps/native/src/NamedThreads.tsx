import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import type { ReactNode } from "react";
import { ThreadLinks } from "./links";
import { ThreadNamesContext } from "./threadIds";
import { type ThreadToOpen, useThreadLinks } from "./threadLinks";

/**
 * Around the whole app: a thread an agent names by its id stands by its name in every text, and a tap opens it, as one on
 * a chat's name opens the chat: on a subagent's page, in a question, a plan, a file, the wide window's side panel. A chat's
 * and a thread's own screen have theirs beside these, which hold still while the screen is out of sight, and so have the
 * questions one at a time, which a thread opens over and comes back to.
 */
export function NamedThreads({
  client,
  onOpenThread,
  onOpenChat,
  children,
}: {
  client: AppClient;
  onOpenThread: (thread: ThreadToOpen) => void;
  onOpenChat: (chat: ThreadId) => void;
  children: ReactNode;
}) {
  const { names, open } = useThreadLinks(client, onOpenThread);
  return (
    <ThreadLinks onOpenThread={open} onOpenChat={onOpenChat}>
      <ThreadNamesContext.Provider value={names}>{children}</ThreadNamesContext.Provider>
    </ThreadLinks>
  );
}
