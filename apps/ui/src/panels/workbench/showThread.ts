import type { AppClient } from "@omp-app/client";
import { type AgentId, type SessionFilePath, ThreadId, WorkThreadId } from "@omp-app/contracts";
import { useCallback, useRef } from "react";
import type { ChatTarget } from "../../chat/controller";
import type { VoicePlace } from "../../voice/place";
import { showPanel } from "../panel-state";
import { useKnownThreads } from "./knownThreads";
import { useWorkThreadList } from "./threads";
import { showListIn, showThreadIn } from "./WorkbenchPanel";

/**
 * Shows a Workbench thread where it lives: its chat (`chat`, else the thread's owner, else the main chat) opened, with
 * that thread shown in the chat's Workbench. The ids of every thread the page knows, for the links to them in text
 * (`ThreadIdsContext`). Used by thread links (`ThreadLinkContext`).
 */
export function useShowThread(
  client: AppClient,
  openChat: (target: ChatTarget) => void,
  sessionFileOf: (chat: ThreadId) => SessionFilePath | null,
  openAgent: (id: AgentId) => void,
): {
  readonly show: (thread: string, chat?: string | null) => void;
  readonly known: ReadonlySet<string>;
  /** Shows the box a recording belongs to (`GoToVoiceContext`). */
  readonly goToVoice: (place: VoicePlace) => void;
} {
  const { list } = useWorkThreadList(client);
  // Read when a link is pressed, not held by the link: the list is new with each thing an agent writes, and a `show` made
  // anew with it had every link and text on the page made again.
  const newest = useRef({ list, openChat, sessionFileOf, openAgent });
  newest.current = { list, openChat, sessionFileOf, openAgent };
  const show = useCallback((thread: string, chat?: string | null): void => {
    const id = WorkThreadId.safeParse(thread);
    if (!id.success) return;
    const { list: now, openChat, sessionFileOf } = newest.current;
    const owner = ThreadId.safeParse(
      chat ??
        now?.threads.find((one) => one.id === id.data)?.owner ??
        now?.left?.find((group) => group.ids.includes(id.data))?.owner ??
        now?.mainChat,
    );
    if (!owner.success) return;
    showThreadIn(owner.data, id.data);
    openChat({ kind: "existing", threadId: owner.data, sessionFile: sessionFileOf(owner.data) });
    showPanel("workbench");
  }, []);
  // A thread closed long ago is named only by id in a page's start list; its id in a reply opens it all the same.
  const known = useKnownThreads(list);
  const goToVoice = useCallback(
    (place: VoicePlace): void => {
      if (place.kind === "thread") {
        show(place.id);
        return;
      }
      if (place.kind === "agent") {
        newest.current.openAgent(place.id);
        return;
      }
      const { openChat, sessionFileOf } = newest.current;
      const chat = place.kind === "chat" ? place.threadId : place.chat;
      if (chat === null) return;
      if (place.kind === "workbench") {
        showListIn(chat);
        showPanel("workbench");
      }
      openChat({ kind: "existing", threadId: chat, sessionFile: sessionFileOf(chat) });
    },
    [show],
  );
  return { show, known, goToVoice };
}
