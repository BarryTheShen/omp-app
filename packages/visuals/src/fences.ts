/**
 * The visual forms a reply writes as fenced blocks (` ```mermaid `, ` ```svg `, ` ```ui `, ` ```widget `), found in its
 * Markdown and put right before any renderer reads it. Models get fences wrong in a few common ways, which are repaired
 * here so every app draws the same thing:
 * - a Mermaid diagram's type on the fence line (` ```mermaid flowchart TD `) moves into the body's first line, unless
 *   the body already starts with a type or front matter;
 * - a fence indented by any amount (often inside a list) is moved to its own column 0, its body dedented;
 * - a fence still open at the end is closed (a renderer then tells "streaming" from "closed" by `closed`).
 * Every scan is by line with `indexOf`, no regular expression runs over the whole input, and input over
 * {@link MAX_VISUAL_INPUT} is left as it is.
 */

/** The fenced visual forms. */
export const VISUAL_KINDS = ["mermaid", "svg", "ui", "widget"] as const;
export type VisualKind = (typeof VISUAL_KINDS)[number];

/** The longest text any transform here reads: longer text is left as it is (512 KB). */
export const MAX_VISUAL_INPUT = 512 * 1024;

/** One visual fence of a reply. */
export interface VisualFence {
  kind: VisualKind;
  /** `caption="…"` and `title="…"` from the fence line. */
  caption?: string;
  title?: string;
  /**
   * `libs="three"` on a ` ```widget `: the libraries the app puts into the widget's frame before its document (names,
   * lowercased, as written; the app knows which it has).
   */
  libs?: string[];
  /** The body, dedented, with a Mermaid type from the fence line already in it. */
  body: string;
  /** Offsets in the scanned text: the opening line's start and the end of the closing line (or the text). */
  start: number;
  end: number;
  /** False while the fence has not been closed yet (a reply still streaming it). */
  closed: boolean;
}

const MERMAID_TYPES = [
  "flowchart",
  "graph",
  "sequenceDiagram",
  "classDiagram",
  "classDiagram-v2",
  "stateDiagram",
  "stateDiagram-v2",
  "erDiagram",
  "journey",
  "gantt",
  "pie",
  "quadrantChart",
  "requirementDiagram",
  "gitGraph",
  "C4Context",
  "C4Container",
  "C4Component",
  "C4Dynamic",
  "C4Deployment",
  "mindmap",
  "timeline",
  "sankey-beta",
  "sankey",
  "xychart-beta",
  "xychart",
  "block-beta",
  "block",
  "packet-beta",
  "packet",
  "kanban",
  "architecture-beta",
  "radar-beta",
  "treemap-beta",
  "zenuml",
];

/** Whether a Mermaid body already says its diagram type (or starts with front matter or an init directive). */
export function mermaidHasType(body: string): boolean {
  let at = 0;
  while (at < body.length) {
    let end = body.indexOf("\n", at);
    if (end === -1) end = body.length;
    const line = body.slice(at, end).trim();
    at = end + 1;
    if (line === "") continue;
    if (line.startsWith("---") || line.startsWith("%%{")) return true;
    if (line.startsWith("%%")) continue;
    const word = firstWord(line);
    return MERMAID_TYPES.includes(word);
  }
  return false;
}

function firstWord(line: string): string {
  let end = 0;
  while (end < line.length && line.charCodeAt(end) > 32 && line[end] !== ";") end++;
  return line.slice(0, end);
}

interface Opener {
  indent: number;
  marker: string;
  info: string;
}

/** A fence opener: up to any indent, three or more backticks or tildes, then the info string. */
function opener(line: string): Opener | null {
  let indent = 0;
  while (indent < line.length && (line[indent] === " " || line[indent] === "\t")) indent++;
  const char = line[indent];
  if (char !== "`" && char !== "~") return null;
  let run = indent;
  while (line[run] === char) run++;
  if (run - indent < 3) return null;
  const info = line.slice(run).trim();
  if (char === "`" && info.includes("`")) return null;
  return { indent, marker: line.slice(indent, run), info };
}

function closes(line: string, marker: string): boolean {
  const text = line.trim();
  if (text.length < marker.length || text[0] !== marker[0]) return false;
  for (let i = 0; i < text.length; i++) if (text[i] !== marker[0]) return false;
  return true;
}

/** Reads `name="value"` from a fence's info string, by `indexOf`. */
function attribute(info: string, name: string): string | undefined {
  const key = `${name}="`;
  let at = info.indexOf(key);
  while (at > 0 && info.charCodeAt(at - 1) > 32) at = info.indexOf(key, at + 1);
  if (at === -1) return undefined;
  const from = at + key.length;
  const to = info.indexOf('"', from);
  return to === -1 ? undefined : info.slice(from, to);
}

/** The info string's words before any attribute: `mermaid flowchart TD title="x"` → `mermaid flowchart TD`. */
function infoWords(info: string): string {
  const eq = info.indexOf('="');
  if (eq === -1) return info.trim();
  const space = info.lastIndexOf(" ", eq);
  return space === -1 ? "" : info.slice(0, space).trim();
}

function kindOf(words: string): { kind: VisualKind; rest: string } | null {
  const word = firstWord(words);
  const kind = VISUAL_KINDS.find((k) => k === word.toLowerCase());
  return kind ? { kind, rest: words.slice(word.length).trim() } : null;
}

function dedent(line: string, indent: number): string {
  let cut = 0;
  while (cut < indent && cut < line.length && (line[cut] === " " || line[cut] === "\t")) cut++;
  return line.slice(cut);
}

/**
 * Every visual fence of `text`, in order, with the fences of other languages skipped whole (a ` ```ts ` block holding
 * "```mermaid" is code, not a figure).
 */
export function findVisualFences(text: string): VisualFence[] {
  if (text.length > MAX_VISUAL_INPUT) return [];
  const found: VisualFence[] = [];
  let at = 0;
  while (at < text.length) {
    let lineEnd = text.indexOf("\n", at);
    if (lineEnd === -1) lineEnd = text.length;
    const open = opener(text.slice(at, lineEnd));
    if (!open) {
      at = lineEnd + 1;
      continue;
    }
    const start = at;
    const lines: string[] = [];
    let closed = false;
    let next = lineEnd + 1;
    while (next < text.length) {
      let end = text.indexOf("\n", next);
      if (end === -1) end = text.length;
      const line = text.slice(next, end);
      next = end + 1;
      if (closes(line, open.marker)) {
        closed = true;
        break;
      }
      lines.push(line);
    }
    const end = Math.min(next, text.length);
    const kind = kindOf(infoWords(open.info));
    if (kind) {
      let body = lines.map((line) => dedent(line, open.indent)).join("\n");
      if (kind.kind === "mermaid" && kind.rest && !mermaidHasType(body)) {
        body = `${kind.rest}\n${body}`;
      }
      const libs = attribute(open.info, "libs")
        ?.toLowerCase()
        .split(/[\s,]+/)
        .filter((name) => name !== "");
      found.push({
        kind: kind.kind,
        caption: attribute(open.info, "caption"),
        title: attribute(open.info, "title"),
        ...(libs === undefined || libs.length === 0 ? {} : { libs }),
        body,
        start,
        end: closed && end > 0 && text[end - 1] === "\n" ? end - 1 : end,
        closed,
      });
    }
    at = next > at ? next : text.length;
  }
  return found;
}

/**
 * `text` with every visual fence written cleanly: at column 0, its body dedented, a Mermaid type moved off the fence
 * line, and closed (so a Markdown parser sees one code block per figure, even an indented or unfinished one). The
 * fence line keeps only the kind and the attributes.
 */
export function repairVisualFences(text: string): string {
  const fences = findVisualFences(text);
  if (fences.length === 0) return text;
  let out = "";
  let at = 0;
  for (const fence of fences) {
    out += text.slice(at, fence.start);
    const attrs = [
      fence.title === undefined ? "" : ` title="${fence.title}"`,
      fence.caption === undefined ? "" : ` caption="${fence.caption}"`,
      fence.libs === undefined ? "" : ` libs="${fence.libs.join(",")}"`,
    ].join("");
    const marker = longestTicks(fence.body);
    out += `${marker}${fence.kind}${attrs}\n${fence.body}${fence.body.endsWith("\n") || fence.body === "" ? "" : "\n"}${marker}`;
    at = fence.end;
    if (!fence.closed) out += "\n";
  }
  return out + text.slice(at);
}

/** Backticks one longer than the longest run in `body` (at least three), so the body never closes the fence. */
function longestTicks(body: string): string {
  let longest = 0;
  let run = 0;
  for (let i = 0; i < body.length; i++) {
    run = body[i] === "`" ? run + 1 : 0;
    if (run > longest) longest = run;
  }
  return "`".repeat(Math.max(3, longest + 1));
}
