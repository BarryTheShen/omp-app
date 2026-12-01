import { Keyboard } from "@capacitor/keyboard";

/** How far down a finger moves, outside the box being typed in, before the keyboard goes down. */
export const DISMISS_DRAG_PX = 24;

/** Whether a drag from `fromY` to `nowY` puts the keyboard away: downward, far enough (Messages' and ChatGPT's way). */
export const dismissesKeyboard = (fromY: number, nowY: number): boolean =>
  nowY - fromY >= DISMISS_DRAG_PX;

const typing = (element: Element | null): element is HTMLElement =>
  element instanceof HTMLElement && element.matches("input, textarea, [contenteditable='true']");

/**
 * The iPhone app's keyboard (#129). iOS's form bar (▲ ▼ ✓) does not sit above the keyboard: it took about 45 pt while
 * typing. Its ✓ was the way to put the keyboard away, so a drag down anywhere outside the box being typed in does that
 * now, as in Messages. An older app without the keyboard plugin refuses to hide the bar, and keeps it.
 */
export function startNativeKeyboard(): void {
  void Keyboard.setAccessoryBarVisible({ isVisible: false }).catch(() => undefined);
  let fromY: number | null = null;
  document.addEventListener(
    "touchstart",
    (event) => {
      const touch = event.touches[0];
      const active = document.activeElement;
      const outside = !(
        event.target instanceof Node &&
        typing(active) &&
        active.contains(event.target)
      );
      fromY =
        touch !== undefined && event.touches.length === 1 && typing(active) && outside
          ? touch.clientY
          : null;
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "touchmove",
    (event) => {
      const touch = event.touches[0];
      if (fromY === null || touch === undefined || !dismissesKeyboard(fromY, touch.clientY)) return;
      fromY = null;
      const active = document.activeElement;
      if (typing(active)) active.blur();
    },
    { capture: true, passive: true },
  );
}
