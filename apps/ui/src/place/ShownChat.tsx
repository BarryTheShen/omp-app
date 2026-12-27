import type { AppClient } from "@omp-app/client";
import type { FolderPath, SessionFilePath, ThreadId } from "@omp-app/contracts";
import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Boundary } from "../Boundary";
import { ChatPane } from "../chat/ChatPane";
import type { ComposerHandle } from "../chat/Composer";
import { useChatTitle } from "../chat/chatTitle";
import { ChatController, type ChatTarget } from "../chat/controller";
import { LinkReopens } from "../chat/reopens";
import { LinkPlace } from "../links/LinkEngine";
import type { Caret } from "./caret";
import { chatCache } from "./chatCache";

/** A chat the page draws. `id` is its own for as long as the page is open: a new chat keeps it when it gets the chat's. */
export interface OpenChat {
  readonly id: string;
  /** What a new chat's words are kept under until it has the chat's id. */
  readonly box: string;
  readonly target: ChatTarget;
  readonly folder: FolderPath;
}

/** What a chat needs of the window around it. */
export interface ChatHost {
  readonly client: AppClient;
  readonly caret: Caret;
  /** The message boxes by chat (`OpenChat.id`), for the palette's files and commands. */
  readonly composers: Map<string, ComposerHandle>;
  /** This chat's controller, a new one at each fresh open; null once it goes. */
  readonly onController: (chat: OpenChat, controller: ChatController | null) => void;
  /** A new chat's first message went; `made`: the chat it became, once that is known. */
  readonly onSent: (
    chat: OpenChat,
    made: { readonly id: ThreadId; readonly file: SessionFilePath } | null,
  ) => void;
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

/**
 * One chat: its controller for as long as the page draws it. A chat the page kept open (`chatCache`) is taken from there
 * and shown as it is now; it goes back there when the window moves on.
 */
export function ShownChat({
  chat,
  host,
}: {
  readonly chat: OpenChat;
  readonly host: ChatHost;
}): ReactNode {
  const { client, caret, composers } = host;
  /** Each fresh open of this chat (Try again, or the link back): a new controller for the same chat. */
  const [attempt, setAttempt] = useState(0);
  const [reopens] = useState(() => new LinkReopens());
  const [opened, setOpened] = useState<{
    readonly attempt: number;
    readonly controller: ChatController;
  } | null>(null);
  /** Until the next controller is made, the one before is not drawn. */
  const controller = opened?.attempt === attempt ? opened.controller : null;
  const root = useRef<HTMLDivElement | null>(null);
  const onComposer = useCallback(
    (handle: ComposerHandle | null) => {
      if (handle === null) composers.delete(chat.id);
      else composers.set(chat.id, handle);
    },
    [composers, chat.id],
  );

  // A controller only when the chat is opened, or opened afresh; the same chat gaining its id keeps it. A chat that could
  // not open asks for a fresh open (Try again, or the link back) or a new chat.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `chat.id` names the chat; its target and folder go with it
  useEffect(() => {
    const kept =
      chat.target.kind === "existing" ? chatCache.take(client, chat.target.threadId) : undefined;
    const next = kept ?? new ChatController(client, chat.target, chat.folder, chat.box);
    setOpened({ attempt, controller: next });
    host.onController(chat, next);
    if (kept === undefined) void next.open();
    const stopFollowing = reopens.follow(next.store);
    const stopAsks = next.onPaneAsk((ask) => {
      if (ask.kind === "new-chat") {
        host.onNewChat();
        return;
      }
      if (ask.kind === "helper") {
        host.onHelper(next, chat.folder, ask);
        return;
      }
      if (ask.by === "person") reopens.reset();
      else if (!reopens.take(chat.id)) {
        next.notReopened();
        return;
      }
      setAttempt((count) => count + 1);
    });
    return () => {
      stopAsks();
      stopFollowing();
      host.onController(chat, null);
      // A chat that never opened is empty: the cache closes it rather than keep it.
      chatCache.keep(client, next);
    };
  }, [client, chat.id, attempt]);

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
      {controller !== null && (
        <Boundary key={attempt}>
          {chat.target.kind === "new" && (
            <Beginning controller={controller} chat={chat} onSent={host.onSent} />
          )}
          <LinkPlace folder={chat.folder} back="Chat">
            <ChatPane controller={controller} onComposer={onComposer} />
          </LinkPlace>
        </Boundary>
      )}
    </div>
  );
}

/** Tells the page of a new chat's first message, and of the chat it became once omp has opened it. */
function Beginning({
  controller,
  chat,
  onSent,
}: {
  readonly controller: ChatController;
  readonly chat: OpenChat;
  readonly onSent: ChatHost["onSent"];
}): ReactNode {
  /** Null before the first message; then the chat's id once it is known, else "". */
  const begun = useSyncExternalStore(controller.store.subscribe, () => {
    if (controller.store.getSnapshot().entries.length === 0) return null;
    return (controller.sessionFile !== null && controller.threadId) || "";
  });
  const latest = useRef(chat);
  latest.current = chat;
  useEffect(() => {
    if (begun === null) return;
    controller.draft.leaveNewChatKey();
    const { threadId: id, sessionFile: file } = controller;
    onSent(latest.current, id === null || file === null ? null : { id, file });
  }, [begun, controller, onSent]);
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
