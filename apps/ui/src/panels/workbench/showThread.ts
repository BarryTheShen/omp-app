import type { AppClient } from "@omp-app/client";
import { type SessionFilePath, ThreadId, WorkThreadId } from "@omp-app/contracts";
import { useCallback, useMemo } from "react";
import type { ChatTarget } from "../../chat/controller";
import type { VoicePlace } from "../../voice/place";
import { showPanel } from "../panel-state";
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
): {
  readonly show: (thread: string, chat?: string | null) => void;
  readonly known: ReadonlySet<string>;
  /** Shows the box a recording belongs to (`GoToVoiceContext`). */
  readonly goToVoice: (place: VoicePlace) => void;
} {
  const { list } = useWorkThreadList(client);
  const threads = list?.threads;
  const left = list?.left;
  const mainChat = list?.mainChat ?? null;
  const show = useCallback(
    (thread: string, chat?: string | null): void => {
      const id = WorkThreadId.safeParse(thread);
      if (!id.success) return;
      const owner = ThreadId.safeParse(
        chat ??
          threads?.find((one) => one.id === id.data)?.owner ??
          left?.find((group) => group.ids.includes(id.data))?.owner ??
          mainChat,
      );
      if (!owner.success) return;
      showThreadIn(owner.data, id.data);
      openChat({ kind: "existing", threadId: owner.data, sessionFile: sessionFileOf(owner.data) });
      showPanel("workbench");
    },
    [threads, left, mainChat, openChat, sessionFileOf],
  );
  // A thread closed long ago is named only by id in a page's start list; its id in a reply opens it all the same.
  const known = useMemo(
    () =>
      new Set<string>([
        ...(threads ?? []).map((one) => one.id),
        ...(left ?? []).flatMap((group) => group.ids),
      ]),
    [threads, left],
  );
  const goToVoice = useCallback(
    (place: VoicePlace): void => {
      if (place.kind === "thread") {
        show(place.id);
        return;
      }
      const chat = place.kind === "chat" ? place.threadId : place.chat;
      if (chat === null) return;
      if (place.kind === "workbench") {
        showListIn(chat);
        showPanel("workbench");
      }
      openChat({ kind: "existing", threadId: chat, sessionFile: sessionFileOf(chat) });
    },
    [show, openChat, sessionFileOf],
  );
  return { show, known, goToVoice };
}
