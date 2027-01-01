/**
 * A tool call's one line after its name, as the web's tool cards head it (`tool-render`'s `Summary`): bash's command, the
 * path, pattern, query or address the common tools take, the thread and what is said there for Workbench's tools, else
 * the web's digest of the arguments. The web's summaries are DOM components; this is their words for a native row.
 */
import { type ThreadNames, threadCallWords } from "@omp-app/contracts";
import {
  argsDigest,
  browserLine,
  formOutline,
  normalizeWs,
  shortenPath,
  subagentLine,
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

/** `threads`: the names of the threads the app knows. */
export function callSummary(name: string, args: unknown, threads: ThreadNames | null): string {
  const inThread = threadCallWords(name, args, threads);
  if (inThread !== null) return [inThread.thread, inThread.says].filter((part) => part).join(" · ");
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
  if ((name === "subagent_tell" || name === "subagent_stop") && record !== null)
    return subagentLine(record);
  for (const key of LEADS[name] ?? []) {
    const value = record?.[key];
    if (typeof value === "string" && value.trim() !== "") {
      const words = key.includes("path") ? shortenPath(value) : value;
      return truncate(normalizeWs(words), 80);
    }
  }
  return argsDigest(args);
}
