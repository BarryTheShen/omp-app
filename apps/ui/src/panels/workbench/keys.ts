/**
 * Workbench's keys, while the keys are in it (the list or a thread), as a repository's issues have them: / searches, Alt+N
 * opens a new thread, Up and Down (or J and K) move through the threads and Enter opens one; in a thread R goes to the
 * reply box and Alt+C closes or reopens it. Esc goes back to the list (`onEscBack`). The letters act only outside a text
 * field, so typing is never taken. Alt+W, which opens Workbench from anywhere, is the app's (`KEYS.workbench`).
 */
import type { KeyboardEvent } from "react";
import { isImeEnter } from "../../keys/ime";
import { ownEvent } from "../../ownEvent";

export interface KeyPress {
  readonly key: string;
  /** The key's place on the keyboard ("KeyN"): Alt+letter gives another character on a Mac. */
  readonly code: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  /** The key went to a text field (input, textarea, an editable element), or to a menu, whose letters pick its items. */
  readonly typing: boolean;
  /** ...the list's search box, from which Up and Down still move into the list. */
  readonly inSearch: boolean;
}

export type ListAction = "search" | "new" | "next" | "previous";
export type ThreadAction = "reply" | "toggle";

/** Alt with this letter's key and nothing else. */
function altLetter(press: KeyPress, letter: string): boolean {
  return (
    press.altKey &&
    !press.ctrlKey &&
    !press.metaKey &&
    !press.shiftKey &&
    press.code === `Key${letter.toUpperCase()}`
  );
}

function plain(press: KeyPress): boolean {
  return !press.altKey && !press.ctrlKey && !press.metaKey;
}

/** What a key does in Workbench's list, or null. */
export function listAction(press: KeyPress): ListAction | null {
  if (altLetter(press, "n")) return "new";
  if (!plain(press) || press.shiftKey) return null;
  if (press.typing && !press.inSearch) return null;
  if (press.key === "ArrowDown") return "next";
  if (press.key === "ArrowUp") return "previous";
  if (press.typing) return null;
  if (press.key === "/") return "search";
  if (press.key === "j") return "next";
  if (press.key === "k") return "previous";
  return null;
}

/** What a key does in an open thread, or null. */
export function threadAction(press: KeyPress): ThreadAction | null {
  if (altLetter(press, "c")) return "toggle";
  if (plain(press) && !press.shiftKey && !press.typing && press.key === "r") return "reply";
  return null;
}

/** Whether `target` takes typing: a text field or an editable element. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement)
    return !["button", "checkbox", "radio", "submit", "reset"].includes(target.type);
  return false;
}

/** The press of a keyboard event, for `listAction` and `threadAction`. */
export function pressOf(event: KeyboardEvent<HTMLElement>): KeyPress {
  return {
    key: event.key,
    code: event.code,
    altKey: event.altKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    shiftKey: event.shiftKey,
    typing: !ownEvent(event) || isTyping(event.target),
    inSearch: event.target instanceof HTMLElement && event.target.dataset.wbSearch !== undefined,
  };
}

/**
 * Ctrl+Enter (⌘+Enter on a Mac) runs `act`, as the message box sends; not where a field in it took the key (`onEnter`): a
 * new thread was opened twice.
 */
export const onCtrlEnter =
  (act: () => void) =>
  (event: KeyboardEvent<HTMLElement>): void => {
    if (event.defaultPrevented || event.key !== "Enter") return;
    if (!(event.ctrlKey || event.metaKey) || isImeEnter(event)) return;
    event.preventDefault();
    act();
  };

/** Enter sends, as in a chat's message box; Shift+Enter starts a new line. */
export const onEnter =
  (act: () => void) =>
  (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== "Enter" || event.shiftKey || isImeEnter(event)) return;
    event.preventDefault();
    act();
  };

/** Moves the keys to the next (`step` 1) or previous (-1) thread of the list inside `list`, from the one focused. */
export function moveThroughThreads(list: HTMLElement, step: 1 | -1): void {
  const rows = [...list.querySelectorAll<HTMLElement>("[data-wb-open]")];
  if (rows.length === 0) return;
  const at = rows.findIndex((row) => row === document.activeElement);
  const next =
    at === -1
      ? step === 1
        ? 0
        : rows.length - 1
      : Math.min(rows.length - 1, Math.max(0, at + step));
  rows[next]?.focus();
  rows[next]?.scrollIntoView({ block: "nearest" });
}
