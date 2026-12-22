// References in a message box are pointers: one piece each, whole or not at all (the web's `chat/boxTokens.ts`). A
// picture's `[Image #N, WxH]`, a secret's placeholder (`$$NAME_CODE:L$$`), and the mentions the box put in itself
// (`@src/app.ts` from the `@` menu). An edit that touches part of one takes it whole, typing never lands inside one, and
// the caret steps over it. `tools/boxtokens.test.ts` holds these to the web's on the same edits. (Qt's regular
// expressions have no `\p{L}`: letters and digits after a mention are those of the Latin, Greek, Cyrillic and CJK ranges.)

const PATTERNS = ["\\[Image #([1-9]\\d*)(?:,[^\\]\\n]*)?\\]", "\\$\\$(?:([A-Z0-9]+)_)?[A-Z0-9]{8,}(?::[ULCM])?\\$\\$"];
/** What follows a mention and makes it part of a longer word, as a character class's inside. */
export const WORD =
  "0-9A-Za-z_\\-\\u00AA\\u00B5\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u03FF\\u0400-\\u052F\\u3040-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uAC00-\\uD7AF";

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every reference in the text (`{start, end}`), in order, none overlapping; `known`: the mentions the box put in. */
export function tokensIn(text, known) {
  const found = [];
  const each = (pattern, take) => {
    for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
      take(match);
      if (match[0] === "") pattern.lastIndex += 1;
    }
  };
  for (const pattern of PATTERNS)
    each(new RegExp(pattern, "g"), (match) => found.push({ start: match.index, end: match.index + match[0].length }));
  for (const mention of known) {
    if (mention === "") continue;
    each(new RegExp("(^|\\s)(" + escaped(mention) + ")(?![" + WORD + "])", "g"), (match) => {
      const start = match.index + match[1].length;
      found.push({ start: start, end: start + mention.length });
    });
  }
  // Longer first where two start together, then the first of any two that overlap.
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const token of found) {
    if (kept.length === 0 || token.start >= kept[kept.length - 1].end) kept.push(token);
  }
  return kept;
}

/**
 * The edit that turned `before` into `after` (the caret now at `caret`), with every reference it touched in part taken
 * whole: `{text, caret}`, or null when the edit left every one whole or untouched. `tokens`: those of `before`.
 */
export function keepWhole(before, after, caret, tokens) {
  if (before === after || tokens.length === 0) return null;
  const longest = Math.min(before.length, after.length);
  let suffix = 0;
  const suffixRoom = Math.min(after.length - caret, longest);
  while (suffix < suffixRoom && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
  let prefix = 0;
  const prefixRoom = longest - suffix;
  while (prefix < prefixRoom && before[prefix] === after[prefix]) prefix++;
  const removedEnd = before.length - suffix;
  const inserted = after.slice(prefix, after.length - suffix);

  if (removedEnd === prefix) {
    // Only text put in: inside a reference it goes after it.
    const inside = tokens.find((token) => token.start < prefix && prefix < token.end);
    if (inside === undefined) return null;
    return {
      text: before.slice(0, inside.end) + inserted + before.slice(inside.end),
      caret: inside.end + inserted.length,
    };
  }
  let start = prefix;
  let end = removedEnd;
  for (const token of tokens) {
    if (token.start < removedEnd && token.end > prefix) {
      start = Math.min(start, token.start);
      end = Math.max(end, token.end);
    }
  }
  if (start === prefix && end === removedEnd) return null;
  return { text: before.slice(0, start) + inserted + before.slice(end), caret: start + inserted.length };
}

/**
 * A selection kept off references' insides (`{start, end}`). A caret inside one goes to its edge: the far edge in the
 * direction it moved from `previous` (an arrow steps over it), the nearer edge otherwise (a click). A selection that cuts
 * one takes it whole.
 */
export function snapSelection(start, end, tokens, previous) {
  const inside = (at) => tokens.find((token) => token.start < at && at < token.end);
  if (start === end) {
    const token = inside(start);
    if (token === undefined) return { start: start, end: end };
    let edge = start - token.start <= token.end - start ? token.start : token.end;
    if (previous !== null && previous <= token.start) edge = token.end;
    else if (previous !== null && previous >= token.end) edge = token.start;
    return { start: edge, end: edge };
  }
  const first = inside(start);
  const last = inside(end);
  return { start: first === undefined ? start : first.start, end: last === undefined ? end : last.end };
}

/** What has to change in `after` for it to be `text`: `{at, removed, put}`, one place, so the box's Undo goes on working. */
export function changeTo(after, text) {
  const longest = Math.min(after.length, text.length);
  let at = 0;
  while (at < longest && after[at] === text[at]) at++;
  let same = 0;
  while (same < longest - at && after[after.length - 1 - same] === text[text.length - 1 - same]) same++;
  return { at: at, removed: after.length - same - at, put: text.slice(at, text.length - same) };
}
