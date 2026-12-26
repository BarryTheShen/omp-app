import type { WorkspaceArchiveEntry } from "@omp-app/contracts";

/** A folder or file inside an archive. */
export interface ArchiveNode {
  readonly name: string;
  /** Its place from the archive's top, with `/` between: only a key, no path of this computer. */
  readonly path: string;
  /** Of a folder, all that is in it. */
  size: number;
  modifiedMs: number | undefined;
  /** What a folder holds, folders first; null for a file. */
  readonly children: ArchiveNode[] | null;
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** An archive's names as folders: many archives name only their files, whose folders are then made up from the names. */
export function archiveTree(entries: readonly WorkspaceArchiveEntry[]): readonly ArchiveNode[] {
  const top: ArchiveNode[] = [];
  const folders = new Map<string, ArchiveNode>();
  const childrenOf = (names: readonly string[]): ArchiveNode[] => {
    const name = names.at(-1);
    if (name === undefined) return top;
    const path = names.join("/");
    let folder = folders.get(path);
    if (folder === undefined) {
      folder = { name, path, size: 0, modifiedMs: undefined, children: [] };
      folders.set(path, folder);
      childrenOf(names.slice(0, -1)).push(folder);
    }
    return folder.children ?? top;
  };
  for (const { path, size, modifiedMs, directory } of entries) {
    // `./a` and `/a` are `a`; `..` is shown as the folder's name it is written as.
    const names = path.split("/").filter((name) => name !== "" && name !== ".");
    const name = names.at(-1);
    if (name === undefined) continue;
    if (directory === true) {
      childrenOf(names);
      const folder = folders.get(names.join("/"));
      if (folder !== undefined) folder.modifiedMs = modifiedMs;
      continue;
    }
    childrenOf(names.slice(0, -1)).push({
      name,
      path: names.join("/"),
      size,
      modifiedMs,
      children: null,
    });
    for (let above = names.length - 1; above > 0; above -= 1) {
      const folder = folders.get(names.slice(0, above).join("/"));
      if (folder !== undefined) folder.size += size;
    }
  }
  for (const children of [top, ...[...folders.values()].map((folder) => folder.children ?? [])])
    children.sort(
      (a, b) =>
        Number(a.children === null) - Number(b.children === null) || byName.compare(a.name, b.name),
    );
  return top;
}

export interface ArchiveRow {
  readonly node: ArchiveNode;
  readonly depth: number;
}

/** The rows on the screen: what is at the top, and in each folder that is open. */
export function archiveRows(
  nodes: readonly ArchiveNode[],
  open: ReadonlySet<string>,
  depth = 0,
): readonly ArchiveRow[] {
  return nodes.flatMap((node) => [
    { node, depth },
    ...(node.children !== null && open.has(node.path)
      ? archiveRows(node.children, open, depth + 1)
      : []),
  ]);
}

/** The folders open at first: one that is alone at its place, as most archives have all in one. */
export function openAtFirst(top: readonly ArchiveNode[]): ReadonlySet<string> {
  const open = new Set<string>();
  let nodes = top;
  for (;;) {
    const only = nodes.length === 1 ? nodes[0] : undefined;
    if (only === undefined || only.children === null) return open;
    open.add(only.path);
    nodes = only.children;
  }
}
