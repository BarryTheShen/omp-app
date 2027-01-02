import { type RefObject, useEffect, useRef, useState } from "react";
import { KEYS } from "../keys/table";
import { matchesHotkey } from "../tour/keys";

const ANSWERS =
  ":is([role='tabpanel'], [data-form-body]) :is([role='radio'], [role='checkbox'], textarea, input:not([aria-hidden]))";

/**
 * Whether omp's questions are folded to one line, which keeps what was picked. Hide and Esc fold them, Show unfolds
 * them, and omp's Alt+H (`app.ask.hide`) does both from anywhere in this chat (`data-chat-pane`; in the lite view the
 * whole page); an open menu that takes the key first keeps it. A card among others (`inPanel`) is never folded. The
 * keyboard goes on with the card when it was in it: to Show (`data-show`), and back to the answers.
 */
export function useCardHidden(
  root: RefObject<HTMLElement | null>,
  inPanel: boolean,
): readonly [boolean, (hidden: boolean) => void] {
  const [hidden, setHidden] = useState(false);
  const goesAlong = useRef(false);
  const [turn] = useState(() => (next: (now: boolean) => boolean): void => {
    goesAlong.current = root.current?.contains(document.activeElement) ?? false;
    setHidden(next);
  });
  useEffect(() => {
    if (!goesAlong.current) return;
    goesAlong.current = false;
    root.current?.querySelector<HTMLElement>(hidden ? "[data-show]" : ANSWERS)?.focus();
  }, [hidden, root]);
  useEffect(() => {
    if (inPanel) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !matchesHotkey(event, KEYS.askHide.hotkey)) return;
      const pane = root.current?.closest("[data-chat-pane]") ?? document.body;
      if (!(event.target instanceof Node) || !pane.contains(event.target)) return;
      event.preventDefault();
      turn((now) => !now);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inPanel, root, turn]);
  return [hidden, (next) => turn(() => next)];
}
