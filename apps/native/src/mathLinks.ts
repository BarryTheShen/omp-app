/**
 * Inline formulas as links the app answers itself (`omp-tex:` and the formula's TeX), so a tap on one shows its LaTeX
 * with a Copy button, as a click does in the web app (`transcript/math.ts`). The phone's Markdown (md4c in
 * react-native-enriched-markdown) reports a tap only on a link, and draws math inside a link as math; the `omp-tex:`
 * link style keeps the text's colour with no underline, so the formula looks as before.
 *
 * Only `$ … $` on one line, by md4c's rule for an inline formula: no space after the opening `$` or before the closing
 * one, and no digit right after it, so `$5 and $10` stays text. Display formulas (`$$ … $$`) are blocks a link cannot
 * hold; code blocks, code spans and existing links are left as they are, and a `$` not closed yet (a reply still
 * streaming) stays as it is until it is.
 */

export const TEX_LINK = "omp-tex:";

/** A fenced code block, kept whole. */
const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[^\n]*(?:\n|$)|$)/gm;
/**
 * A code span, a link or a display formula, kept as they are. Found before any inline formula, as md4c does: a `$` that
 * would open one before a code span cannot close inside it (`$10, … code: \`$x$\`` is text and a code span).
 */
const KEPT = /(`+)[\s\S]*?\1|!?\[[^\]\n]*\]\([^)\n]*\)|\$\$[\s\S]*?\$\$/g;
/** An inline formula, in text outside what {@link KEPT} keeps. */
const INLINE = /(?<!\\)\$(?![\s$])([^$\n]*?[^\s\\$])\$(?!\d)/g;

/** Square brackets that pair up, so the link's text around the formula ends where it should. */
function balanced(tex: string): boolean {
  let depth = 0;
  for (const char of tex) {
    if (char === "[") depth++;
    else if (char === "]" && --depth < 0) return false;
  }
  return depth === 0;
}

/** The link's address for a formula: its TeX, with the parentheses a Markdown link's address cannot hold escaped. */
export function texLink(tex: string): string {
  return TEX_LINK + encodeURIComponent(tex).replace(/\(/g, "%28").replace(/\)/g, "%29");
}

/** The TeX a link made by `linkMath` carries, or null for any other address. */
export function texOfLink(url: string): string | null {
  if (!url.startsWith(TEX_LINK)) return null;
  try {
    return decodeURIComponent(url.slice(TEX_LINK.length));
  } catch {
    return null;
  }
}

function linkInline(text: string): string {
  return text.replace(INLINE, (match: string, tex: string) =>
    balanced(tex) ? `[${match}](${texLink(tex)})` : match,
  );
}

function convert(text: string): string {
  let out = "";
  let at = 0;
  for (const kept of text.matchAll(KEPT)) {
    out += linkInline(text.slice(at, kept.index)) + kept[0];
    at = kept.index + kept[0].length;
  }
  return out + linkInline(text.slice(at));
}

export function linkMath(text: string): string {
  if (!text.includes("$")) return text;
  let out = "";
  let at = 0;
  for (const fence of text.matchAll(FENCE)) {
    out += convert(text.slice(at, fence.index)) + fence[0];
    at = fence.index + fence[0].length;
  }
  return out + convert(text.slice(at));
}
