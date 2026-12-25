import type { RunningChat, ThreadId } from "@omp-app/contracts";
import { useEffect, useRef } from "react";
import type { ChatController } from "../chat/controller";
import { chatNamed } from "../chat/savedTitles";
import { isAgentFolder } from "../standing/useAgents";
import { type InboxChat, inbox } from "./inbox";

const attended = new WeakSet<ChatController>();

/**
 * What a chat's runs settle with goes to the inbox for as long as this page has the chat open, in the middle or kept
 * (`chatCache`), unless you are looking at it.
 */
export function attend(controller: ChatController, inView: (id: ThreadId) => boolean): void {
  if (attended.has(controller)) return;
  attended.add(controller);
  controller.onAttention((attention) => {
    const { threadId, sessionFile, folder } = controller;
    if (threadId === null || inView(threadId)) return;
    inbox.add({ threadId, sessionFile, folder, title: chatNamed(threadId) }, attention);
  });
}

/** What changed between two reads of the running chats. */
export interface Transitions {
  /** Each chat that waits for you now, or waited and no longer does. */
  readonly waiting: readonly { readonly chat: RunningChat; readonly waits: boolean }[];
  /** Those that worked and stopped (idle now, or their process gone): their turn is done. */
  readonly done: readonly RunningChat[];
}

export function transitions(
  before: readonly RunningChat[],
  after: readonly RunningChat[],
): Transitions {
  const later = new Map(after.map((chat) => [chat.threadId, chat]));
  const waiting = after
    .filter((chat) => chat.state === "waiting")
    .map((chat) => ({ chat, waits: true }));
  const done: RunningChat[] = [];
  for (const chat of before) {
    const now = later.get(chat.threadId);
    if (chat.state === "waiting" && now?.state !== "waiting") waiting.push({ chat, waits: false });
    if (chat.state === "working" && (now === undefined || now.state === "idle"))
      done.push(now ?? chat);
  }
  return { waiting, done };
}

const nameOf = (chat: RunningChat): InboxChat => ({
  threadId: chat.threadId,
  sessionFile: chat.sessionFile,
  folder: chat.folder,
  title: chatNamed(chat.threadId, chat.title),
});

/**
 * The inbox for every chat that runs on the server: one that waits for you stands in it for as long as it waits; one this
 * page does not have open (`holds`) is done when its turn ends. An agent's chat says what came of its job in its thread:
 * only its waiting is told here.
 */
export function useRunningInbox(
  running: readonly RunningChat[],
  holds: (id: ThreadId) => boolean,
): void {
  const before = useRef<readonly RunningChat[] | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of what runs is news
  useEffect(() => {
    const { waiting, done } = transitions(before.current ?? [], running);
    before.current = running;
    for (const { chat, waits } of waiting) inbox.setWaiting(nameOf(chat), waits);
    for (const chat of done)
      if (!holds(chat.threadId) && !isAgentFolder(chat.folder))
        inbox.add(nameOf(chat), { kind: "done" });
  }, [running]);
}
