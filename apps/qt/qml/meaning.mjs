// The search by meaning's rules as the web app's sidebar follows them (`apps/ui/src/sidebar/meaning.ts`): how long typing
// pauses before the server is asked, and the part of a matched passage a row shows with the typed words marked.
// `tools/meaning.test.ts` holds `snippet` to the web app's on the same inputs. (Qt's regular expressions have no
// `\p{L}`: letters and digits here are those of the Latin, Greek, Cyrillic and CJK ranges, which the test covers.)

/** How long typing pauses before the search by meaning asks the server. */
export const MEANING_PAUSE_MS = 300;
/** How much of the matched passage a row shows. */
export const SNIPPET_CHARS = 160;

const NOT_WORD = /[^0-9A-Za-z\u00AA\u00B5\u00BA\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u03FF\u0400-\u052F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]+/;

/** The words worth marking: three letters or more, without repeats, longest first. */
function markable(query) {
  const words = query
    .toLowerCase()
    .split(NOT_WORD)
    .filter((word) => word.length >= 3);
  return Array.from(new Set(words)).sort((a, b) => b.length - a.length);
}

function literal(word) {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The part of a passage a row shows: about `SNIPPET_CHARS` characters around the first of the typed words it has (from
 * its start when it has none), on one line, as parts with each typed word marked.
 */
export function snippet(passage, query) {
  const text = passage.replace(/\s+/g, " ").trim();
  const words = markable(query);
  const source = words.length === 0 ? null : words.map(literal).join("|");
  const first = source === null ? -1 : text.search(new RegExp(source, "gi"));
  const start = first <= SNIPPET_CHARS / 3 ? 0 : text.lastIndexOf(" ", first - SNIPPET_CHARS / 3) + 1;
  const end = Math.min(text.length, start + SNIPPET_CHARS);
  const cut = `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
  if (source === null) return [{ text: cut, marked: false }];
  const parts = [];
  const pattern = new RegExp(source, "gi");
  let at = 0;
  let found = pattern.exec(cut);
  while (found !== null) {
    if (found.index > at) parts.push({ text: cut.slice(at, found.index), marked: false });
    parts.push({ text: found[0], marked: true });
    at = found.index + found[0].length;
    found = pattern.exec(cut);
  }
  if (at < cut.length) parts.push({ text: cut.slice(at), marked: false });
  return parts;
}

/** The parts as Qt's styled text: the marked ones bold, every part's `<`, `>` and `&` written out. */
export function styled(parts) {
  const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return parts.map((part) => (part.marked ? `<b>${escape(part.text)}</b>` : escape(part.text))).join("");
}
