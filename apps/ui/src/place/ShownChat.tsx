import type { AppClient } from "@omp-app/client";
import type { FolderPath, SessionFilePath, ThreadId } from "@omp-app/contracts";
import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { Boundary } from "../Boundary";
import { ChatPane } from "../chat/ChatPane";
import type { ComposerHandle } from "../chat/Composer";
import { useChatTitle } from "../chat/chatTitle";
import type { ChatController } from "../chat/controller";
import { LinkPlace } from "../links/LinkEngine";
import type { Caret } from "./caret";
import { type ChatToOpen, useOpenedChat } from "./useOpenedChat";

/** A chat the page draws. `id` is its own for as long as the page is open: a new chat keeps it when it gets the chat's. */
export interface OpenChat extends ChatToOpen {
  readonly id: string;
}

/** What a chat needs of the window around it. */
export interface ChatHost {
  readonly client: AppClient;
  readonly caret: Caret;
  /** The message boxes by chat (`OpenChat.id`), for the palette's files and commands. */
  readonly composers: Map<string, ComposerHandle>;
  /** This chat's controller, a new one at each fresh open; null once it goes. */
  readonly onController: (chat: OpenChat, controller: ChatController | null) => void;
  /** A new chat's first message went; `made`: the chat it became, once that is known, and what it was before that. */
  readonly onSent: (
    chat: OpenChat,
    made: {
      readonly key: string;
      readonly id: ThreadId;
      readonly file: SessionFilePath;
      readonly was: ThreadId | null;
    } | null,
  ) => void;
  /** That message came back to the box, and nothing was said in the chat: it is a new one still. */
  readonly onBack: (chat: ChatController) => void;
  /** Shows one of the chat's helpers in its place. */
  readonly onHelper: (
    chat: ChatController,
    folder: FolderPath,
    helper: { readonly id: string; readonly file: SessionFilePath | null },
  ) => void;
  /** New chat, in place of one that could not open. */
  readonly onNewChat: () => void;
}

/** What takes a click itself: a click there leaves the caret where that puts it. */
const TAKES_CLICKS =
  "a, button, input, textarea, select, summary, label, [role='button'], [role='link'], [role='menuitem'], [role='option'], [role='tab'], [role='checkbox'], [role='switch'], [role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox'], [contenteditable='true'], [tabindex]:not([tabindex='-1'])";

/**
 * A click on the chat (its transcript, its empty space) puts the caret in its message box, as omp's terminal types into
 * its editor: one of the main mouse button that nothing took for itself, and that selected no text. Never a tap, which
 * would bring a phone's keyboard up over the chat. A click in a menu or popover opened from the chat (the model menu's
 * star, a thinking level) reaches this handler through React from outside the chat's elements: it is none on the chat.
 */
function clickTakesCaret(event: MouseEvent<HTMLElement>): boolean {
  if (event.defaultPrevented || event.button !== 0) return false;
  if ((event.nativeEvent as PointerEvent).pointerType === "touch") return false;
  if (window.matchMedia("(pointer: coarse)").matches) return false;
  if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target))
    return false;
  const taker = event.target.closest(TAKES_CLICKS);
  if (taker !== null && event.currentTarget.contains(taker)) return false;
  return window.getSelection()?.isCollapsed !== false;
}

/** One chat, open for as long as the page draws it (`useOpenedChat`). */
export function ShownChat({
  chat,
  host,
}: {
  readonly chat: OpenChat;
  readonly host: ChatHost;
}): ReactNode {
  const { client, caret, composers } = host;
  const root = useRef<HTMLDivElement | null>(null);
  const opened = useOpenedChat(client, chat.id, chat, {
    onAsk: (ask, shown) => {
      if (ask.kind === "new-chat") host.onNewChat();
      else host.onHelper(shown, chat.folder, ask);
    },
    onController: (controller) => host.onController(chat, controller),
    pane: () => root.current,
  });
  const controller = opened?.controller ?? null;
  const onComposer = useCallback(
    (handle: ComposerHandle | null) => {
      if (handle === null) composers.delete(chat.id);
      else composers.set(chat.id, handle);
    },
    [composers, chat.id],
  );

  // Once the message box is drawn, the caret can go into it.
  useEffect(() => {
    if (controller === null) return;
    return caret.register(chat.id, () => {
      const box = root.current?.querySelector<HTMLTextAreaElement>("textarea");
      box?.focus();
      return box !== null && box !== undefined && document.activeElement === box;
    });
  }, [controller, chat.id, caret]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a click only puts the caret in the message box, as Tab does
    // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard reaches the message box with Tab
    <div
      ref={root}
      data-chat-pane
      className="relative flex h-full min-h-0 flex-col bg-panel"
      onClick={(event) => {
        if (clickTakesCaret(event)) caret.request(chat.id);
      }}
    >
      {opened !== null && controller !== null && (
        <Boundary key={opened.times}>
          {controller.isNew && <Beginning controller={controller} chat={chat} host={host} />}
          <LinkPlace folder={chat.folder} back="Chat">
            <ChatPane controller={controller} onComposer={onComposer} />
          </LinkPlace>
        </Boundary>
      )}
    </div>
  );
}

const watched = new WeakSet<ChatController>();
/** Tells when a new chat's first message comes back. It may do so with another chat shown by then: it is watched on. */
function watchFirst(controller: ChatController, onBack: ChatHost["onBack"]): void {
  if (watched.has(controller)) return;
  watched.add(controller);
  const { store } = controller;
  let goes = store.getSnapshot().entries.length > 0;
  const stop = store.subscribe(() => {
    if (store.hasMessages) return stop();
    const isThere = store.getSnapshot().entries.length > 0;
    // Once its words are in the box again.
    if (goes && !isThere) setTimeout(onBack, 0, controller);
    goes = isThere;
  });
}

/**
 * Tells the page of a new chat's first message, of the chat it became once omp has opened it, and of a message that came
 * back.
 */
function Beginning({
  controller,
  chat,
  host,
}: {
  readonly controller: ChatController;
  readonly chat: OpenChat;
  readonly host: ChatHost;
}): ReactNode {
  /** Null before the first message; then the chat's id once it is known, else "". */
  const begun = useSyncExternalStore(controller.store.subscribe, () => {
    if (controller.store.getSnapshot().entries.length === 0) return null;
    return (controller.sessionFile !== null && controller.threadId) || "";
  });
  const latest = useRef(chat);
  latest.current = chat;
  useEffect(() => watchFirst(controller, host.onBack), [controller, host]);
  useEffect(() => {
    if (begun === null) return;
    const { newChatKey: key, threadId: id, sessionFile: file } = controller;
    const { target } = latest.current;
    // Its omp ended before the message reached it, and another one took it: the chat has another id.
    const was = target.kind === "new" ? null : target.threadId;
    if (was !== null && (was === id || file === null)) return;
    host.onSent(latest.current, id === null || file === null ? null : { key, id, file, was });
  }, [begun, controller, host]);
  return null;
}

/** A chat's name where it is shown by its name (`useChatTitle`). */
export function ChatName({ controller }: { readonly controller: ChatController }): ReactNode {
  const entries = useSyncExternalStore(
    controller.store.subscribe,
    () => controller.store.getSnapshot().entries,
  );
  return useChatTitle(controller, entries);
}
