/**
 * Places in the open project (#148): a reply's reference to a file and line, which the panel asks VS Code to show
 * (`reveal`), and what a reply's edits changed, as line blocks for the panel's Show edits. No VS Code API here.
 */
import type { EmbedEditBlock, EmbedEditPage } from "@omp-app/contracts";

/** A file of the project and the lines a reference names (1-based, inclusive). */
export interface FilePlace {
  readonly path: string;
  readonly line?: number;
  readonly endLine?: number;
}

/**
 * The place a reveal's address names: `file:<path>` with `:line`, `:line:column` or `#Lline`/`#Lline-Lend` after it.
 * The path is the project's (relative, `./` allowed); one that leaves the project (`..`) or is absolute is no place.
 */
export function filePlace(uri: string): FilePlace | null {
  if (!uri.startsWith("file:")) return null;
  let rest = decodeURIComponent(uri.slice("file:".length)).trim();
  let line: number | undefined;
  let endLine: number | undefined;
  const anchor = /#L(\d+)(?:-L?(\d+))?$/.exec(rest);
  if (anchor !== null) {
    line = Number(anchor[1]);
    endLine = anchor[2] === undefined ? undefined : Number(anchor[2]);
    rest = rest.slice(0, anchor.index);
  } else {
    const suffix = /:(\d+)(?::\d+)?$/.exec(rest);
    if (suffix !== null) {
      line = Number(suffix[1]);
      rest = rest.slice(0, suffix.index);
    }
  }
  const path = rest.replace(/^\.\//, "");
  if (path === "" || path.startsWith("/") || /^[a-z]:[\\/]/i.test(path)) return null;
  if (path.split(/[\\/]/).some((part) => part === "..")) return null;
  return {
    path,
    ...(line === undefined || line < 1 ? {} : { line }),
    ...(endLine === undefined || line === undefined || endLine < line ? {} : { endLine }),
  };
}

const MOST_CELLS = 4_000_000;
const MOST_TEXT = 400;

const cut = (lines: readonly string[]): string => {
  const text = lines.join("\n").trim();
  return text.length > MOST_TEXT ? `${text.slice(0, MOST_TEXT - 1)}…` : text;
};

/**
 * The lines that changed between two texts of one file, as Show edits lists them: each run of removed and added
 * lines one block (changed when it has both), with the line it starts at in the new text. A file too big to compare
 * line by line is one block for the whole file.
 */
export function changedBlocks(
  path: string,
  before: string | null,
  after: string,
): EmbedEditBlock[] {
  const old = before === null ? [] : before.split("\n");
  const now = after.split("\n");
  const at = (line: number): string => `file:${path}:${line}`;
  if (before === null) return [{ id: `${path}:1`, status: "added", after: cut(now), uri: at(1) }];
  if (old.length * now.length > MOST_CELLS)
    return [{ id: `${path}:1`, status: "changed", before: cut(old), after: cut(now), uri: at(1) }];
  // Longest common subsequence of lines, from the end, so the walk below goes forward.
  const rows = old.length + 1;
  const cols = now.length + 1;
  const table = new Uint32Array(rows * cols);
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = now.length - 1; j >= 0; j--)
      table[i * cols + j] =
        old[i] === now[j]
          ? (table[(i + 1) * cols + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * cols + j] ?? 0, table[i * cols + j + 1] ?? 0);
  const blocks: EmbedEditBlock[] = [];
  let i = 0;
  let j = 0;
  while (i < old.length || j < now.length) {
    if (i < old.length && j < now.length && old[i] === now[j]) {
      i++;
      j++;
      continue;
    }
    const start = j;
    const removed: string[] = [];
    const added: string[] = [];
    while (i < old.length || j < now.length) {
      if (i < old.length && j < now.length && old[i] === now[j]) break;
      if (
        j >= now.length ||
        (i < old.length && (table[(i + 1) * cols + j] ?? 0) >= (table[i * cols + j + 1] ?? 0))
      )
        removed.push(old[i++] as string);
      else added.push(now[j++] as string);
    }
    const line = Math.min(start + 1, Math.max(now.length, 1));
    const status =
      removed.length > 0 && added.length > 0 ? "changed" : added.length > 0 ? "added" : "removed";
    blocks.push({
      id: `${path}:${line}:${blocks.length}`,
      status,
      ...(removed.length > 0 ? { before: cut(removed) } : {}),
      ...(added.length > 0 ? { after: cut(added) } : {}),
      uri: at(line),
    });
    if (blocks.length >= 50) break;
  }
  return blocks;
}

/** What one reply changed, file by file: the first text before it and the last after it (`ReplyChanges`). */
export class ReplyChanges {
  readonly #files = new Map<string, { before: string | null; after: string }>();

  /** A change a tool made: the file's text before it (null: a new file) and after it. */
  record(path: string, before: string | null, after: string): void {
    const kept = this.#files.get(path);
    this.#files.set(path, { before: kept === undefined ? before : kept.before, after });
  }

  /** The changes since the last take, as Show edits pages, and forgets them. */
  take(): EmbedEditPage[] {
    const pages: EmbedEditPage[] = [];
    for (const [path, { before, after }] of this.#files) {
      if (before === after) continue;
      const blocks = changedBlocks(path, before, after);
      if (blocks.length > 0) pages.push({ title: path, uri: `file:${path}`, blocks });
      if (pages.length >= 20) break;
    }
    this.#files.clear();
    return pages;
  }
}
