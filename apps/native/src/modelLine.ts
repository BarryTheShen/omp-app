/** The model chip's line, and the Plan mark before it, in as many words as their place in the message box holds. */
import { widthOf } from "./misfits";

/** The largest the chip's words get, as the person has their type, and their usual size. */
export const TYPE_MOST = 1.6;
const TYPE = 13;
/** What of the chip is not words: its two sides, and its sign with the space before it. */
const SIDES = 20;
const SIGN = 14;
/** The sides left to a model's name that needs all of the place. */
export const FULL_SIDES = 6;

/** The Plan mark: its word's type, the room beside that, how wide the mark is without the word, and the space after it. */
export const PLAN_TYPE = 14;
export const PLAN_SIDES = 24;
export const PLAN_SIGN = 30;
export const PLAN_GAP = 8;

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

/** What stands in the place. */
export interface BoxLine {
  readonly line: string;
  /** Whether the chip has its sign. */
  readonly sign: boolean;
  /** Whether the Plan mark has its word. */
  readonly word: boolean;
}

/**
 * The fullest of `lines` in a place `room` points wide, with the Plan mark before it or not. A model's name that needs the
 * room takes it from the chip's sign first, then from the word "Plan", whose mark stays. (Where that is too little as well,
 * its type is drawn smaller, down to its usual size.)
 */
export function lineIn(lines: string, room: number, fontScale: number, plans = false): BoxLine {
  const all = lines.split("\n");
  const name = all.at(-1) ?? "";
  const scale = Math.min(fontScale, TYPE_MOST);
  const wide = (words: string) => widthOf(words, TYPE * scale);
  const plan = widthOf("Plan", PLAN_TYPE * scale) + PLAN_SIDES + PLAN_GAP;
  const word = !plans || wide(name) + FULL_SIDES <= room - plan;
  const left = room - (!plans ? 0 : word ? plan : PLAN_SIGN + PLAN_GAP);
  const line = all.find((each) => wide(each) + SIGN + SIDES <= left);
  return { line: line ?? name, sign: line !== undefined, word };
}
