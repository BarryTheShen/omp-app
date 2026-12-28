/** On a button that is not the recording's own Done, Pause or Resume: Enter there presses that button. */
export const OWN_ENTER = { "data-own-enter": "" } as const;

/**
 * What a key does while the recording bar has the keys: Enter is Done, Ctrl+Enter sends, Esc cancels, P pauses and goes
 * on. Pause and Resume keep the focus of a click, so Enter is Done on them too; on Cancel, Retry, Recent and Send it is
 * theirs (on Send it put the text in the box).
 */
export function barKey(event: {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly target: EventTarget;
}): "cancel" | "done" | "send" | "pause" | null {
  const command = event.ctrlKey || event.metaKey;
  if (event.key === "Escape") return "cancel";
  if (event.key === "Enter" && !event.shiftKey) {
    if (command) return "send";
    return (event.target as Element).closest("[data-own-enter]") === null ? "done" : null;
  }
  return event.key.toLowerCase() === "p" && !command && !event.altKey ? "pause" : null;
}
