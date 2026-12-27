import { isRecord, stripAnsi } from "../../vendor/collab-web/tool-render/util";

/** A Jupyter notebook as the panel shows it. */
export interface Notebook {
  /** What its code is written in, as Jupyter names it (`python`); "" when it does not say. */
  readonly language: string;
  readonly cells: readonly NotebookCell[];
}

export interface NotebookCell {
  readonly kind: "markdown" | "code" | "raw";
  readonly source: string;
  /** Which run of the kernel this was: the number in Jupyter's `[3]`. */
  readonly run: number | null;
  /** The pictures a Markdown cell holds, as `data:` addresses by the names it uses. */
  readonly attachments: ReadonlyMap<string, string>;
  readonly outputs: readonly NotebookOutput[];
}

export type NotebookOutput =
  | { readonly kind: "text" | "error" | "markdown" | "html"; readonly text: string }
  | { readonly kind: "picture"; readonly address: string }
  /** Something only a program shows (a chart that moves, a slider): nothing of a notebook runs here. */
  | { readonly kind: "program" };

/** Text as a notebook holds it: one string, or its lines. */
const textOf = (value: unknown): string =>
  Array.isArray(value)
    ? value.filter((line) => typeof line === "string").join("")
    : typeof value === "string"
      ? value
      : "";

/** What a terminal would show in the end: a progress bar writes over its own line, after a return without a new line. */
const asPrinted = (text: string): string =>
  stripAnsi(text)
    .split(/\r?\n/)
    .map((line) => line.slice(line.lastIndexOf("\r", line.length - 2) + 1))
    .join("\n");

const PICTURES = ["image/svg+xml", "image/png", "image/jpeg", "image/webp", "image/gif"];

/** The picture a set of types (`{"image/png": "…"}`) holds, as a `data:` address: it is in no other place than the file. */
function pictureOf(data: Record<string, unknown>): string | null {
  for (const type of PICTURES) {
    const text = textOf(data[type]);
    if (text === "") continue;
    // Jupyter writes an SVG as its text, the others in base64.
    return type === "image/svg+xml"
      ? `data:${type},${encodeURIComponent(text)}`
      : `data:${type};base64,${text.replace(/\s/g, "")}`;
  }
  return null;
}

/** Whether HTML shows anything without its programs. */
const showsWithout = (html: string): boolean => {
  const still = html.replace(/<(script|style)\b[\s\S]*?(<\/\1\s*>|$)/gi, "");
  return /<(img|svg|hr)\b/i.test(still) || still.replace(/<[^>]*>|&nbsp;|\s/g, "") !== "";
};

/** One output that has several types, as the best of them that shows without a program. */
function richOutput(data: Record<string, unknown>): NotebookOutput | null {
  const html = textOf(data["text/html"]);
  if (html !== "" && showsWithout(html)) return { kind: "html", text: html };
  const address = pictureOf(data);
  if (address !== null) return { kind: "picture", address };
  const markdown = textOf(data["text/markdown"]) || textOf(data["text/latex"]);
  if (markdown !== "") return { kind: "markdown", text: markdown };
  const program =
    html !== "" ||
    Object.keys(data).some((type) => /javascript|widget-view|plotly|vega|bokeh/.test(type));
  if (program) return { kind: "program" };
  const plain = textOf(data["text/plain"]);
  return plain === "" ? null : { kind: "text", text: plain };
}

function outputsOf(outputs: unknown): readonly NotebookOutput[] {
  const read: NotebookOutput[] = [];
  /** What was printed since the last other output: Jupyter keeps it in pieces. */
  let printed = "";
  const endPrinted = (): void => {
    if (printed !== "") read.push({ kind: "text", text: asPrinted(printed) });
    printed = "";
  };
  for (const output of Array.isArray(outputs) ? outputs.filter(isRecord) : []) {
    if (output.output_type === "stream") {
      printed += textOf(output.text);
      continue;
    }
    endPrinted();
    if (output.output_type === "error") {
      const trace = Array.isArray(output.traceback) ? output.traceback.map(textOf).join("\n") : "";
      const text = trace || `${textOf(output.ename)}: ${textOf(output.evalue)}`;
      read.push({ kind: "error", text: stripAnsi(text) });
    } else if (isRecord(output.data)) {
      const rich = richOutput(output.data);
      if (rich !== null) read.push(rich);
    }
  }
  endPrinted();
  return read;
}

function attachmentsOf(attachments: unknown): ReadonlyMap<string, string> {
  const pictures = new Map<string, string>();
  if (isRecord(attachments))
    for (const [name, data] of Object.entries(attachments)) {
      const address = isRecord(data) ? pictureOf(data) : null;
      if (address !== null) pictures.set(name, address);
    }
  return pictures;
}

/** Reads a notebook of Jupyter's format 4 (all since 2015); null for any other text. */
export function readNotebook(text: string): Notebook | null {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(file) || !Array.isArray(file.cells)) return null;
  const metadata = isRecord(file.metadata) ? file.metadata : {};
  const info = isRecord(metadata.language_info) ? metadata.language_info : {};
  const kernel = isRecord(metadata.kernelspec) ? metadata.kernelspec : {};
  return {
    language: (textOf(info.name) || textOf(kernel.language)).toLowerCase(),
    cells: file.cells.filter(isRecord).map((cell) => ({
      kind: cell.cell_type === "markdown" || cell.cell_type === "code" ? cell.cell_type : "raw",
      source: textOf(cell.source),
      run: typeof cell.execution_count === "number" ? cell.execution_count : null,
      attachments: attachmentsOf(cell.attachments),
      outputs: outputsOf(cell.outputs),
    })),
  };
}

export type MarkdownPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "picture"; readonly address: string; readonly alt: string };

/** A Markdown cell cut at the pictures it holds itself: attached to it, or written into its text as `data:`. */
export function markdownParts({
  source,
  attachments,
}: Pick<NotebookCell, "source" | "attachments">): readonly MarkdownPart[] {
  const parts: MarkdownPart[] = [];
  let from = 0;
  const text = (to: number): void => {
    if (source.slice(from, to).trim() !== "")
      parts.push({ kind: "text", text: source.slice(from, to) });
  };
  for (const found of source.matchAll(
    /!\[([^\]\n]*)\]\((?:attachment:([^)\n]+)|(data:image\/[^)\s]+))\)/g,
  )) {
    const [whole, alt = "", name, data] = found;
    const address = data ?? attachments.get(name ?? "") ?? attachments.get(decoded(name ?? ""));
    if (address === undefined) continue;
    text(found.index);
    parts.push({ kind: "picture", address, alt });
    from = found.index + whole.length;
  }
  text(source.length);
  return parts;
}

/** A name as it was before it was written into an address (`my%20plot.png`). */
function decoded(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** Code as Markdown's fence, longer than any row of backticks in it. */
export function fenced(code: string, language: string): string {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${/^[\w+#-]*$/.test(language) ? language : ""}\n${code}\n${fence}`;
}

/** As much of one output's text as is shown. */
export const OUTPUT_LETTERS = 100_000;
/** Goes before an output's HTML in its frame: none of its programs run, and tables look as they do in the app. */
const FRAME_HEAD = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'"><style>
:where(body){font-size:13px}
:where(table){border-collapse:collapse;border:0}
:where(th,td){padding:4px 10px;border:0;border-bottom:1px solid var(--omp-border);text-align:right}
</style>`;

/** An output's HTML as the page its frame gets. */
export const outputPage = (html: string): string => FRAME_HEAD + html;
