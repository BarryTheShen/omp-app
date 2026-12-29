import { type RefObject, useMemo, useRef, useState } from "react";
import { useHere } from "../here";

/** The text of a message box, its caret, and the references in it (pictures' markers, mentions), kept whole. */
export interface BoxText {
  readonly text: string;
  /** The text as it is now: what comes seconds later (a picture read, an answer) goes into what was typed meanwhile. */
  readonly now: () => string;
  readonly change: (next: string) => void;
  /** Changes the text and puts the caret in its place; with `keys` the box takes the keys too. */
  readonly put: (next: { readonly text: string; readonly caret: number }, keys?: boolean) => void;
  /** Puts text in at the caret, over a selection, and the caret after it. */
  readonly insert: (inserted: string) => void;
  readonly caret: number;
  readonly setCaret: (at: number) => void;
  /** What each mention's label in the text stands for (`mentionLabels.ts`): the link the message goes out with. */
  readonly links: Map<string, string>;
  /** The files' mentions the `@` menu put in (`@src/app.ts`): references, kept whole like the labels (`boxTokens.ts`). */
  readonly fileMentions: Set<string>;
  /** Every mention the text may hold as a reference: the labels and the files. */
  readonly mentions: () => string[];
  readonly field: RefObject<HTMLTextAreaElement | null>;
}

/**
 * A message box's text. The text itself is its owner's (a chat's draft, what a thread keeps of its box): it comes in as
 * `text` and every change goes out through `onChange`. `kept`: the owner's text once the box is gone, for what comes after.
 */
export function useBoxText(
  text: string,
  onChange: (next: string) => void,
  links: Map<string, string>,
  kept?: () => string,
): BoxText {
  const field = useRef<HTMLTextAreaElement>(null);
  const held = useRef(text);
  held.current = text;
  const goesOut = useRef(onChange);
  goesOut.current = onChange;
  const here = useHere();
  const keptNow = useRef(kept);
  keptNow.current = kept;
  const [caret, setCaret] = useState(0);
  const [fileMentions] = useState(() => new Set<string>());
  const acts = useMemo(() => {
    const now = (): string => (here() ? held.current : (keptNow.current?.() ?? held.current));
    const change = (next: string): void => {
      held.current = next;
      // A sent or emptied box holds no mention: a later one with the same words is typed text.
      if (next === "") fileMentions.clear();
      goesOut.current(next);
    };
    const put: BoxText["put"] = ({ text: next, caret: at }, keys = false) => {
      change(next);
      setCaret(at);
      // In the next frame, once the box shows it. A frame that comes late (a long task while the page loads) finds what
      // was typed or selected since in the box, and leaves the caret where that put it: text selected to be deleted
      // stayed otherwise.
      requestAnimationFrame(() => {
        const box = field.current;
        if (box === null || held.current !== next) return;
        if (keys) box.focus();
        if (box.selectionStart === box.selectionEnd) box.setSelectionRange(at, at);
      });
    };
    const insert = (inserted: string): void => {
      const value = now();
      const start = field.current?.selectionStart ?? value.length;
      const end = field.current?.selectionEnd ?? start;
      put(
        {
          text: value.slice(0, start) + inserted + value.slice(end),
          caret: start + inserted.length,
        },
        true,
      );
    };
    return { now, change, put, insert };
  }, [fileMentions, here]);
  return {
    text,
    ...acts,
    caret,
    setCaret,
    links,
    fileMentions,
    mentions: () => [...links.keys(), ...fileMentions],
    field,
  };
}
