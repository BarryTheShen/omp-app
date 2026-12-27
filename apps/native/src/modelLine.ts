/** The model chip's line, in as many words as its place in the message box holds. */
import { widthOf } from "./misfits";

/** The largest the chip's words get, as the person has their type, and their usual size. */
export const TYPE_MOST = 1.6;
const TYPE = 13;
/** What of the chip is not words: its two sides, and its sign with the space before it. */
const SIDES = 20;
const SIGN = 14;

/**
 * What the chip may say, a line each and the fullest first: the role, the model and how it thinks. Where they do not all
 * fit the role goes first, and the model stays: cut at its end, the whole line lost just that.
 */
export function modelLines(
  role: string | undefined,
  model: string,
  level: string | undefined,
): string {
  const line = (...parts: readonly (string | undefined)[]): string =>
    parts.filter((part) => part !== undefined).join(" · ");
  return [...new Set([line(role, model, level), line(model, level), model])].join("\n");
}

/** The fullest of `lines` in a place `room` points wide; the sign gives its place to a model's name that needs it. */
export function lineIn(
  lines: string,
  room: number,
  fontScale: number,
): { readonly line: string; readonly sign: boolean } {
  const all = lines.split("\n");
  const size = TYPE * Math.min(fontScale, TYPE_MOST);
  const line = all.find((each) => widthOf(each, size) + SIGN + SIDES <= room);
  return line === undefined ? { line: all.at(-1) ?? "", sign: false } : { line, sign: true };
}
