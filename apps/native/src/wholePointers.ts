/**
 * Pointers in the phone's boxes, one piece each, as the web's boxes keep them (`ui/src/chat/boxTokens.ts`): a picture's
 * `[Image #N, WxH]`, a secret's placeholder, and the mentions the box put in itself. An edit that touches part of one
 * takes it whole, and the caret never rests inside one. React Native's change event carries no caret, so the edit's
 * caret is read from the texts: where the new text stops sharing the old one's end.
 */
import {
  type BoxToken,
  type KeptEdit,
  keepWhole,
  snapSelection,
  tokensIn,
} from "../../ui/src/chat/boxTokens";

/** Where an edit that turned `before` into `after` left the caret: the end of what it put in. */
export function caretAfterEdit(before: string, after: string): number {
  let suffix = 0;
  const room = Math.min(before.length, after.length);
  while (suffix < room && before[before.length - 1 - suffix] === after[after.length - 1 - suffix])
    suffix++;
  let prefix = 0;
  while (prefix < room - suffix && before[prefix] === after[prefix]) prefix++;
  return Math.max(prefix, after.length - suffix);
}

/** The edit with every pointer it touched in part taken whole; null when it left them whole or untouched. */
export function keptEdit(before: string, after: string, known: Iterable<string>): KeptEdit | null {
  return keepWhole(before, after, caretAfterEdit(before, after), tokensIn(before, [...known]));
}

/** A selection kept off pointers' insides (`snapSelection`), `previous` being where the caret was. */
export function snappedSelection(
  start: number,
  end: number,
  text: string,
  known: Iterable<string>,
  previous: number | null,
): BoxToken {
  return snapSelection(start, end, tokensIn(text, [...known]), previous);
}
