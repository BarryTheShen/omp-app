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
  const tokens = tokensIn(before, [...known]);
  if (cutLeavesWhole(before, after, tokens)) return null;
  return keepWhole(before, after, caretAfterEdit(before, after), tokens);
}

/**
 * Whether `after` is `before` with one piece cut out that holds each pointer whole or not at all. The texts alone often
 * fit more than one such piece: a pointer cut after a word that ends as it does ("menu @Birthday menu ") was read as one
 * cut in part, and took the word's end along; of two pictures of one size, both markers went.
 */
function cutLeavesWhole(before: string, after: string, tokens: readonly BoxToken[]): boolean {
  const cut = before.length - after.length;
  if (cut <= 0) return false;
  let last = 0;
  while (last < after.length && before[last] === after[last]) last++;
  let first = after.length;
  while (first > 0 && before[first - 1 + cut] === after[first - 1]) first--;
  for (let at = first; at <= last; at++)
    if (
      tokens.every(
        ({ start, end }) => end <= at || start >= at + cut || (start >= at && end <= at + cut),
      )
    )
      return true;
  return false;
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
