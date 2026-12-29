/**
 * A tool call's one line after its name, as the web's tool cards head it (`tool-render`'s `Summary`): bash's command, the
 * path, pattern, query or address the common tools take, else the web's digest of the arguments. The web's summaries
 * are DOM components; this is their words for a native row.
 */
import {
  argsDigest,
  browserLine,
  formOutline,
  normalizeWs,
  shortenPath,
  truncate,
} from "../../ui/src/vendor/collab-web/tool-render/util";

/** The argument each tool's summary leads with, in the order looked for. */
const LEADS: Readonly<Record<string, readonly string[]>> = {
  bash: ["command"],
  read: ["path", "file_path"],
  write: ["path", "file_path"],
  edit: ["path", "file_path"],
  ast_edit: ["path", "pattern"],
  grep: ["pattern"],
  ast_grep: ["pattern"],
  glob: ["path", "pattern"],
  find: ["query"],
  web_search: ["query"],
  fetch: ["url"],
  lsp: ["action"],
};

export function callSummary(name: string, args: unknown): string {
  const record =
    args !== null && typeof args === "object" ? (args as Record<string, unknown>) : null;
  // omp's `ask` sends an HTML form: its first question and how many fields, as the web's ask card heads it.
  if (name === "ask" && typeof record?.html === "string") {
    const { headings, fields } = formOutline(record.html);
    const first = headings[0];
    if (first !== undefined)
      return truncate(normalizeWs(first), 70) + (fields > 1 ? ` · ${fields} fields` : "");
  }
  if (name.startsWith("browser_") && record !== null) return browserLine(name, record);
  for (const key of LEADS[name] ?? []) {
    const value = record?.[key];
    if (typeof value === "string" && value.trim() !== "") {
      const words = key.includes("path") ? shortenPath(value) : value;
      return truncate(normalizeWs(words), 80);
    }
  }
  return argsDigest(args);
}
