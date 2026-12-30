import { useRef } from "react";

/** Whether `next` is another text than `shown`, not the same one grown (a reply as it comes) or trimmed (at its end). */
export function otherWords(shown: string, next: string): boolean {
  return !next.startsWith(shown) && !shown.startsWith(next);
}

/**
 * Which view draws `text`, for its key: another one once the text is another's, as in a row used again while scrolling.
 * The native Markdown view draws on a queue of its own and shows the words before until it is done, so a row used again
 * read as another message for up to a quarter of a second. A new view has its words from the start.
 */
export function useViewOf(text: string): number {
  const last = useRef({ text, view: 0 });
  if (last.current.text !== text) {
    const view = last.current.view + (otherWords(last.current.text, text) ? 1 : 0);
    last.current = { text, view };
  }
  return last.current.view;
}
