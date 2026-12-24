import type { KeyboardEvent } from "react";

/** Esc in a field puts back the value in force, and keeps the settings open while it does. */
export function revertOnEscape(event: KeyboardEvent, changed: boolean, revert: () => void): void {
  if (event.key !== "Escape" || !changed) return;
  event.preventDefault();
  event.stopPropagation();
  revert();
}
