import { flushSync } from "react-dom";
import { scrollParentOf } from "./scrollParent";

/**
 * Makes a change that draws `part`, a part of a text, taller or shorter than it is. A part that starts over the view's
 * top grows upwards, out of sight, and what is read under it stays where it is; a list that stands at its end stays
 * there. The chat's own list (`tl-scroll`) sees to both itself.
 *
 * Measured, not left to the browser (`overflow-anchor`): WebKitGTK, the desktop window's engine, holds nothing in place,
 * and the others hold some of it, by the time the part is measured again.
 */
export function holdPlace(part: HTMLElement | null, change: () => void): void {
  const list = part && scrollParentOf(part);
  if (part === null || list === null || list.classList.contains("tl-scroll")) {
    change();
    return;
  }
  const before = part.getBoundingClientRect();
  const over = before.top < list.getBoundingClientRect().top;
  const atEnd = list.scrollTop > 0 && list.scrollHeight - list.scrollTop - list.clientHeight < 1;
  flushSync(change);
  if (atEnd) list.scrollTop = list.scrollHeight;
  else if (over) list.scrollTop += part.getBoundingClientRect().bottom - before.bottom;
}
