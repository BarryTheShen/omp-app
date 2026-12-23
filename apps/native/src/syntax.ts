/**
 * Code's colours on the phone as in the web app (#2801): highlight.js's tokens, by the web's own setup
 * (`tool-render/highlight.ts`), each given the colour role the web's `styles/syntax.css` gives its classes; the screen
 * draws a role in the theme's `--syn-<role>` colour (`--ok-ink`, `--bad-ink` for a diff's lines).
 */
import { highlightCode } from "../../ui/src/vendor/collab-web/tool-render/highlight";

export type SyntaxRole =
  | "keyword"
  | "string"
  | "number"
  | "comment"
  | "function"
  | "type"
  | "property"
  | "variable"
  | "operator"
  | "addition"
  | "deletion";

/** A piece of a line in one look. */
export interface CodeRun {
  readonly text: string;
  readonly role: SyntaxRole | null;
  readonly italic: boolean;
  readonly bold: boolean;
}

/** Longer code (a block of long lines) shows in one colour: highlighting it would hold the screen. */
export const HIGHLIGHT_MAX_CHARS = 40_000;

const ROLES: readonly (readonly [SyntaxRole, readonly string[]])[] = [
  ["keyword", ["keyword", "doctag", "template-tag", "selector-tag", "name", "meta"]],
  ["string", ["string", "regexp", "link"]],
  ["number", ["number", "literal", "symbol", "bullet"]],
  ["comment", ["comment", "quote"]],
  ["function", ["title", "section"]],
  ["type", ["type", "built_in", "selector-class", "selector-id"]],
  ["property", ["attr", "attribute", "property"]],
  ["variable", ["variable", "template-variable", "params"]],
  ["operator", ["operator"]],
  ["addition", ["addition"]],
  ["deletion", ["deletion"]],
];

/** The role `syntax.css` gives a span with these classes (`hljs-title class_` is a type, `hljs-variable constant_` a number). */
export function roleOf(classes: readonly string[]): SyntaxRole | null {
  const has = (name: string): boolean => classes.includes(`hljs-${name}`);
  if (has("title") && classes.includes("class_")) return "type";
  if (has("variable") && classes.includes("constant_")) return "number";
  for (const [role, names] of ROLES) if (names.some(has)) return role;
  return null;
}

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#x27;": "'",
  "&#39;": "'",
};

/** The language highlight.js knows a file by: its extension (an alias, `ts`, `py`), or its name for a few. */
export function languageOf(name: string): string {
  const lower = name.toLowerCase();
  if (lower === "dockerfile" || lower === "makefile") return lower;
  const dot = lower.lastIndexOf(".");
  return dot <= 0 ? "" : lower.slice(dot + 1);
}

/**
 * `code` as lines of runs in `language`, or null when highlight.js does not know it or the code is too long. Spans
 * nest: an inner span with no role of its own keeps the outer one's (`hljs-emphasis` in a comment).
 */
export function codeLines(code: string, language: string): CodeRun[][] | null {
  if (language === "" || code.length > HIGHLIGHT_MAX_CHARS) return null;
  const html = highlightCode(code, language);
  if (html === null) return null;
  const lines: CodeRun[][] = [[]];
  const stack: {
    readonly role: SyntaxRole | null;
    readonly italic: boolean;
    readonly bold: boolean;
  }[] = [];
  const top = () => stack[stack.length - 1] ?? { role: null, italic: false, bold: false };
  const add = (text: string): void => {
    const look = top();
    const parts = text.split("\n");
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part === "") return;
      const line = lines[lines.length - 1] as CodeRun[];
      const last = line[line.length - 1];
      if (
        last !== undefined &&
        last.role === look.role &&
        last.italic === look.italic &&
        last.bold === look.bold
      )
        line[line.length - 1] = { ...last, text: last.text + part };
      else line.push({ text: part, ...look });
    });
  };
  for (const match of html.matchAll(/<span class="([^"]*)">|<\/span>|([^<]+)/g)) {
    if (match[1] !== undefined) {
      const classes = match[1].split(" ");
      const outer = top();
      const role = roleOf(classes) ?? outer.role;
      stack.push({
        role,
        italic: outer.italic || role === "comment" || classes.includes("hljs-emphasis"),
        bold: outer.bold || classes.includes("hljs-strong") || classes.includes("hljs-section"),
      });
    } else if (match[2] !== undefined) {
      add(
        match[2].replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, (entity) => ENTITIES[entity] ?? entity),
      );
    } else {
      stack.pop();
    }
  }
  return lines;
}

/** Lines per block of a long text, about: it is drawn, and coloured, block by block. */
const BLOCK_LINES = 120;
/** How far past that a better place to part is looked for. */
const LOOK_LINES = 60;

/**
 * A text in blocks of lines. Each is coloured by itself as it is drawn, so they part where code does: at a line that
 * begins at the margin after an empty one, which is seldom inside a comment or a string of several lines.
 */
export function textBlocks(text: string): readonly string[] {
  const lines = text.split("\n");
  const blocks: string[] = [];
  for (let from = 0; from < lines.length; ) {
    let to = from + BLOCK_LINES;
    if (lines.length - to < LOOK_LINES) to = lines.length;
    for (let at = to; at < Math.min(lines.length, to + LOOK_LINES); at++)
      if (lines[at - 1] === "" && /^\S/.test(lines[at] ?? "")) {
        to = at;
        break;
      }
    blocks.push(lines.slice(from, to).join("\n"));
    from = to;
  }
  return blocks;
}
