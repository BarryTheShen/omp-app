import type { AppClient } from "@omp-app/client";
import { type SessionFilePath, ThreadId, WorkThreadId } from "@omp-app/contracts";
import { useEffect } from "react";
import type { ChatTarget } from "../chat/controller";
import { showPanel } from "../panels/panel-state";
import { useWorkThreadList } from "../panels/workbench/threads";
import { showThreadIn } from "../panels/workbench/WorkbenchPanel";
import { nativeApp } from "./app";

/**
 * The iPhone app's widget and watch (#112 glance): the app's native side reads what waits on the person from the
 * server itself (`WatchRelay.swift`); the page tells it when Workbench's list changed, so they follow at once while the
 * app is open, and opens a thread the widget was tapped on: its chat, with that thread shown in its Workbench.
 */
export function useNativeGlance(
  client: AppClient,
  openChat: (target: ChatTarget) => void,
  sessionFileOf: (chat: ThreadId) => SessionFilePath | null,
): void {
  const { list } = useWorkThreadList(client);
  useEffect(() => {
    if (nativeApp !== null && list !== null) void nativeApp.refreshGlance();
  }, [list]);
  const mainChat = list?.mainChat ?? null;
  useEffect(() => {
    if (nativeApp === null) return;
    return nativeApp.onOpenThread((thread, chat) => {
      const id = WorkThreadId.safeParse(thread);
      const owner = ThreadId.safeParse(chat ?? mainChat);
      if (!id.success || !owner.success) return;
      showThreadIn(owner.data, id.data);
      openChat({ kind: "existing", threadId: owner.data, sessionFile: sessionFileOf(owner.data) });
      showPanel("workbench");
    });
  }, [openChat, sessionFileOf, mainChat]);
}
