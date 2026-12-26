import { enclosesTooMuch } from "../../ui/src/vendor/collab-web/components/transcript/formula";

/**
 * LaTeX's bracket delimiters as the phone's Markdown reads math: `\[ … \]` as `$$ … $$` and `\( … \)` as `$ … $`. The
 * web app's Markdown takes both kinds (`transcript/math.ts`); the phone's (md4c in react-native-enriched-markdown) only
 * the dollar ones, so a reply's `\[\int_0^L …\]` showed as its source (iPhone live test, round 6). Code blocks and code
 * spans are left as they are; a delimiter not closed yet (a reply still streaming) stays as it is until it is.
 */

/** A fenced code block, kept whole. */
const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[^\n]*(?:\n|$)|$)/gm;
/** A code span (kept), a display formula `\[ … \]`, or an inline one `\( … \)` on one line. */
const MATH = /(`+)[\s\S]*?\1|\\\[([\s\S]+?)\\\]|\\\(([^\n]+?)\\\)/g;

function convert(text: string): string {
  return text.replace(
    MATH,
    (
      match: string,
      ticks: string | undefined,
      display: string | undefined,
      inline: string | undefined,
    ) => {
      if (ticks !== undefined) return match;
      if (display !== undefined) return `$$${display.trim()}$$`;
      return `$${(inline ?? "").trim()}$`;
    },
  );
}

/** A dollar sign and the backslashes before it: an odd number of them makes it a plain one already. */
const DOLLAR = /(\\*)\$/g;

/** `dollarMath`, but a text with a formula no typesetter gets done with has no formulas: it shows as its source. */
export function bracketMath(text: string): string {
  const math = dollarMath(text);
  return enclosesTooMuch(math)
    ? math.replace(DOLLAR, (all: string, before: string) =>
        before.length % 2 === 0 ? `${before}\\$` : all,
      )
    : math;
}

function dollarMath(text: string): string {
  if (!text.includes("\\[") && !text.includes("\\(")) return text;
  let out = "";
  let at = 0;
  for (const fence of text.matchAll(FENCE)) {
    out += convert(text.slice(at, fence.index)) + fence[0];
    at = fence.index + fence[0].length;
  }
  return out + convert(text.slice(at));
}
