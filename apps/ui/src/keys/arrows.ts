import type { KeyboardEvent } from "react";

/**
 * The keys of a menu drawn as a plain list of buttons: the arrows, Home and End move between them, and Enter is the
 * button's own. A field or a round mark in the menu keeps its own arrows.
 */
export function arrowKeys(event: KeyboardEvent<HTMLElement>): void {
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      "button:not(:disabled, [role='radio'], [role='checkbox'])",
    ),
  ];
  const at = buttons.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  const to =
    event.key === "ArrowDown"
      ? (at + 1) % buttons.length
      : event.key === "ArrowUp"
        ? (at - 1 + buttons.length) % buttons.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? buttons.length - 1
            : null;
  if (to === null) return;
  event.preventDefault();
  buttons[to]?.focus();
}
