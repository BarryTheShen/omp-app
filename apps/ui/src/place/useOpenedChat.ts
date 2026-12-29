import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ChatController, type ChatTarget, type PaneAsk } from "../chat/controller";
import { LinkReopens } from "../chat/reopens";
import { chatCache } from "./chatCache";

/** A chat a view draws. */
export interface ChatToOpen {
  readonly target: ChatTarget;
  readonly folder: FolderPath;
  /** What a new chat's words are kept under until it has the chat's id. */
  readonly box: string;
}

/** A chat as it is open: its controller, and how many times it was opened afresh before (Try again, or the link back). */
export interface OpenedChat {
  readonly controller: ChatController;
  readonly times: number;
}

/** What a view does about the chat it draws. */
export interface ChatHears {
  /** Asked for by the chat itself: a new chat in its place, or one of its helpers. */
  readonly onAsk: (ask: Exclude<PaneAsk, { kind: "reopen" }>, chat: ChatController) => void;
  /** The chat's controller, a new one at each fresh open; null once it goes. */
  readonly onController?: ((chat: ChatController | null) => void) | undefined;
  /** How its first open goes (`ChatController.open`). */
  readonly firstOpen?: Parameters<ChatController["open"]>[0];
  /** Where the chat is drawn, for the caret to stay in its message box over a fresh open. */
  readonly pane: () => ParentNode | null;
}

const messageBox = (pane: ParentNode | null): HTMLTextAreaElement | null =>
  pane?.querySelector<HTMLTextAreaElement>("textarea[data-live]") ?? null;

/**
 * Draws the chat opened afresh in the place of the one before, in one go, the caret staying in its message box. Drawn a
 * step later, or without the caret, what was typed just then went nowhere: of a message written as the server came back,
 * the first three letters were left (a robot's find of 2026-12-28).
 */
function drawInPlace(pane: () => ParentNode | null, draw: () => void): void {
  const box = messageBox(pane());
  const caret =
    box !== null && document.activeElement === box
      ? ([box.selectionStart, box.selectionEnd, box.selectionDirection] as const)
      : null;
  flushSync(draw);
  if (caret === null) return;
  const next = messageBox(pane());
  next?.focus();
  next?.setSelectionRange(...caret);
}

/**
 * A chat's controller for as long as a view draws it; `id` tells one chat drawn from the next, and until the next one's
 * controller is made nothing is returned. A chat the page kept open (`chatCache`) is taken from there and shown as it is
 * now; it goes back there when the view moves on. A chat that could not open, or whose omp the server no longer has once
 * the link is back, is opened afresh: a new controller in its place, with what its message box held. So is a new chat
 * that is to run on another program than it was opened on, before anything was said in it.
 */
export function useOpenedChat(
  client: AppClient,
  id: string,
  chat: ChatToOpen,
  hears: ChatHears,
): OpenedChat | null {
  const [reopens] = useState(() => new LinkReopens());
  const [opened, setOpened] = useState<(OpenedChat & { readonly id: string }) | null>(null);
  const latest = useRef({ chat, hears });
  latest.current = { chat, hears };
  const program = chat.target.kind === "new" ? chat.target.harness : undefined;
  const toProgram = useRef<(() => void) | null>(null);
  // In a microtask: before the page is painted, and past the commit, in which nothing can be drawn at once (`flushSync`).
  // biome-ignore lint/correctness/useExhaustiveDependencies: another program is the cue
  useLayoutEffect(() => queueMicrotask(() => toProgram.current?.()), [program]);
  // Before the page is painted: a chat opened stood without its text and its message box for a picture, at times for a
  // third of a second.
  useLayoutEffect(() => {
    let times = 0;
    /** `again`: it is opened afresh in its own place. */
    let leave = (_again: boolean): void => undefined;
    const take = (target: ChatTarget): { chat: ChatController; kept: boolean } => {
      const kept = target.kind === "existing" ? chatCache.take(client, target.threadId) : undefined;
      const { folder, box } = latest.current.chat;
      return {
        chat: kept ?? new ChatController(client, target, folder, box),
        kept: kept !== undefined,
      };
    };
    const follow = (next: ChatController, kept: boolean): void => {
      latest.current.hears.onController?.(next);
      toProgram.current = () => {
        const { target } = latest.current.chat;
        if (target.kind !== "new" || next.target.kind !== "new") return;
        if (!next.programOpen || next.store.hasMessages) return;
        if (target.harness !== next.target.harness) afresh(next);
      };
      if (!kept) void next.open(times === 0 ? latest.current.hears.firstOpen : undefined);
      const stopFollowing = reopens.follow(next.store);
      const stopAsks = next.onPaneAsk((ask) => {
        if (ask.kind !== "reopen") {
          latest.current.hears.onAsk(ask, next);
          return;
        }
        if (ask.by === "person") reopens.reset();
        else if (!reopens.take(id)) {
          next.notReopened();
          return;
        }
        afresh(next);
      });
      leave = (again) => {
        toProgram.current = null;
        stopAsks();
        stopFollowing();
        latest.current.hears.onController?.(null);
        // What waits for a new chat that could not open is the next one's here (`ChatController.leaves` takes it along).
        if (again && next.threadId === null) void next.dispose();
        // A chat that never opened is empty: the cache closes it rather than keep it.
        else chatCache.keep(client, next);
      };
    };
    const afresh = (before: ChatController): void => {
      const asked = latest.current.chat.target;
      const { threadId, sessionFile } = before;
      const { fileEntries, left } = before.store;
      const { hasOlder } = before.store.getSnapshot();
      // A chat begun here as a new one has its own id and file by now: opened as a new one again, an empty chat stood in
      // its place.
      const begun = asked.kind === "new" && before.store.hasMessages && sessionFile !== null;
      leave(true);
      const next = take(
        begun && threadId !== null ? { kind: "existing", threadId, sessionFile } : asked,
      );
      if (next.chat !== before) {
        next.chat.draft.goesOnFrom(before.draft);
        // It is as the one before from its first picture: what this browser kept of it is read a moment later (up to
        // 0.4 s on a busy page), and the chat was empty until then.
        if (left !== null || fileEntries.length > 0)
          next.chat.store.takeUp(left, fileEntries, hasOlder);
      }
      times += 1;
      // Followed before it is drawn: the panels beside it stood for a moment as with no chat open.
      follow(next.chat, next.kept);
      drawInPlace(
        () => latest.current.hears.pane(),
        () => setOpened({ id, controller: next.chat, times }),
      );
    };
    const first = take(latest.current.chat.target);
    setOpened({ id, controller: first.chat, times });
    follow(first.chat, first.kept);
    return () => leave(false);
  }, [client, id, reopens]);
  return opened?.id === id ? opened : null;
}
