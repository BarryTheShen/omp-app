/** How the card of a chat's questions shows: docked above the message box, folded to one line, or over the whole chat. */
export type Size = "docked" | "folded" | "full";

/**
 * The card's size once another number of questions waits. A new one unfolds it; with none left, the next that comes is
 * docked: over the whole chat, as the last ones were read, it came down on the box someone was typing in.
 */
export const sizeAfter = (size: Size, before: number, now: number): Size =>
  now === 0 || (now > before && size === "folded") ? "docked" : size;
