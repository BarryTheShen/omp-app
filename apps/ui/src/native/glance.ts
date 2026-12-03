import type { AppClient } from "@omp-app/client";
import { type SessionFilePath, ThreadId, WorkThreadId } from "@omp-app/contracts";
import { useCallback, useEffect, useMemo } from "react";
import type { ChatTarget } from "../chat/controller";
import { showPanel } from "../panels/panel-state";
import { useWorkThreadList } from "../panels/workbench/threads";
import { showThreadIn } from "../panels/workbench/WorkbenchPanel";
import { nativeApp } from "./app";

/**
 * Shows a Workbench thread where it lives: its chat (`chat`, else the thread's owner, else the main chat) opened, with
 * that thread shown in the chat's Workbench. The ids of every thread the page knows, for the links to them in text
 * (`ThreadIdsContext`). Used by thread links (`ThreadLinkContext`) and the iPhone app's widget.
 */
export function useShowThread(
  client: AppClient,
  openChat: (target: ChatTarget) => void,
  sessionFileOf: (chat: ThreadId) => SessionFilePath | null,
): {
  readonly show: (thread: string, chat?: string | null) => void;
  readonly known: ReadonlySet<string>;
} {
  const { list } = useWorkThreadList(client);
  const threads = list?.threads;
  const mainChat = list?.mainChat ?? null;
  const show = useCallback(
    (thread: string, chat?: string | null): void => {
      const id = WorkThreadId.safeParse(thread);
      if (!id.success) return;
      const owner = ThreadId.safeParse(
        chat ?? threads?.find((one) => one.id === id.data)?.owner ?? mainChat,
      );
      if (!owner.success) return;
      showThreadIn(owner.data, id.data);
      openChat({ kind: "existing", threadId: owner.data, sessionFile: sessionFileOf(owner.data) });
      showPanel("workbench");
    },
    [threads, mainChat, openChat, sessionFileOf],
  );
  const known = useMemo(() => new Set((threads ?? []).map((one) => one.id)), [threads]);
  return { show, known };
}

/**
 * The iPhone app's widget and watch (#112 glance): the app's native side reads what waits on the person from the
 * server itself (`WatchRelay.swift`); the page tells it when Workbench's list changed, so they follow at once while the
 * app is open, and opens a thread the widget was tapped on (`show`).
 */
export function useNativeGlance(
  client: AppClient,
  show: (thread: string, chat?: string | null) => void,
): void {
  const { list } = useWorkThreadList(client);
  useEffect(() => {
    if (nativeApp !== null && list !== null) void nativeApp.refreshGlance();
  }, [list]);
  useEffect(() => {
    if (nativeApp === null) return;
    return nativeApp.onOpenThread((thread, chat) => show(thread, chat));
  }, [show]);
}
