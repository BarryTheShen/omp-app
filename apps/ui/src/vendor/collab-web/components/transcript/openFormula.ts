/**
 * A reply still being written, without the formula it is in the middle of: until its closing sign comes a formula is only
 * its LaTeX, which stood in the text for a moment and then turned into the formula. Prices, names like `$HOME`, code, and
 * whatever goes on for longer than a formula stay.
 */

/** In the last paragraph: a code span, an escaped sign, or what opens a formula. */
const NEXT = /(`+)[\s\S]*?(?:\1(?!`)|$)|\\[\s\S]?|\$\$?/g;
/** A formula on a line of its own is longer than one within a sentence. */
const LONGEST = { display: 1_000, inline: 200 };
/** Two words one after the other are a sentence, not a formula. */
const SENTENCE = /(?<![\\\p{L}])\p{L}{3,}[,;:]? +\p{L}{3,}/u;
const FENCE_LINE = /^ {0,3}(?:`{3,}|~{3,})/gm;
const inFence = (text: string): boolean => (text.match(FENCE_LINE)?.length ?? 0) % 2 === 1;
const CODE = /(`+).*?(?:\1(?!`)|$)/g;

/**
 * Up to the sign in code that is not closed yet, where the line has another before the code: they stood as one formula,
 * from a price to the code, until the code's end came.
 */
function withoutSignInOpenCode(text: string): string {
  const start = text.lastIndexOf("\n") + 1;
  const line = text.slice(start);
  for (const { 0: code, 1: ticks = "", index } of line.matchAll(CODE)) {
    const sign = code.indexOf("$");
    if (sign === -1 || code.slice(ticks.length).endsWith(ticks)) continue;
    if (line.slice(0, index).includes("$") && !inFence(text)) return text.slice(0, start + index + sign);
  }
  return text;
}

export function withoutOpenFormula(whole: string): string {
  if (!whole.includes("$") && !whole.includes("\\")) return whole;
  const text = withoutSignInOpenCode(whole);
  const start = text.lastIndexOf("\n\n") + 1;
  const last = text.slice(start);
  NEXT.lastIndex = 0;
  for (let found = NEXT.exec(last); found !== null; found = NEXT.exec(last)) {
    const [sign] = found;
    const display = sign === "$$" || sign === "\\[";
    const inline = sign === "$" || sign === "\\(";
    // A lone backslash at the end may be the first half of either.
    if (!display && !inline && sign !== "\\") continue;
    const from = NEXT.lastIndex;
    const rest = last.slice(from);
    const closing = sign === "\\[" ? "\\]" : sign === "\\(" ? "\\)" : sign;
    if (sign === "$" && /^[\s\d]/.test(rest)) continue;
    const end = sign === "\\" ? -1 : rest.indexOf(closing);
    const line = rest.indexOf("\n");
    if (end !== -1 && (display || line === -1 || end < line)) {
      NEXT.lastIndex = from + end + closing.length;
      continue;
    }
    if (inline && (line !== -1 || SENTENCE.test(rest))) continue;
    if (rest.length > (display ? LONGEST.display : LONGEST.inline)) continue;
    return inFence(text) ? text : text.slice(0, start + found.index);
  }
  return text;
}
