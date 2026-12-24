import { FolderPath, type WorkspaceEntry } from "@omp-app/contracts";
import { folderName, type TypedFolder, typedFolder } from "./folder";

/** What stands between the parts of a path: a Windows server's folders are written with backslashes. */
const between = (path: string): string => (/^[/~]/.test(path) ? "/" : "\\");

/** The folder `name` in `folder`. */
export function inside(folder: FolderPath, name: string): FolderPath {
  const part = between(folder);
  return FolderPath.parse(folder.endsWith(part) ? `${folder}${name}` : `${folder}${part}${name}`);
}

/** The folder `folder` is in; null for the top one. */
export function above(folder: FolderPath): FolderPath | null {
  const parent = FolderPath.safeParse(folder.slice(0, folder.lastIndexOf(between(folder)) + 1));
  return parent.success && parent.data !== folder ? parent.data : null;
}

/** The way to `folder`: each folder it is in, from the home folder or the top one, and itself. */
export function wayTo(
  folder: FolderPath,
  home: FolderPath | null,
): readonly { readonly name: string; readonly folder: FolderPath }[] {
  const way: { name: string; folder: FolderPath }[] = [];
  for (let at: FolderPath | null = folder; at !== null; at = at === home ? null : above(at))
    way.unshift({ name: folderName(at, home), folder: at });
  return way;
}

/** The names of the folders a list has, those that begin with a dot last. */
export function folderNames(entries: readonly WorkspaceEntry[]): readonly string[] {
  const names = entries.filter(({ kind }) => kind === "directory").map(({ name }) => name);
  const hidden = (name: string): boolean => name.startsWith(".");
  return [...names.filter((name) => !hidden(name)), ...names.filter(hidden)];
}

/** What is typed in the field: a path (from the top, `~` or a drive), of which the last part is being written, or part of a name. */
export function readTyped(
  typed: string,
  at: FolderPath,
  home: FolderPath | null,
): { readonly path: boolean; readonly folder: FolderPath; readonly part: string } {
  const text = typed.trim();
  if (!/^(?:[/~]|[A-Za-z]:[\\/])/.test(text)) return { path: false, folder: at, part: text };
  const cut = Math.max(text.lastIndexOf("/"), between(text) === "/" ? -1 : text.lastIndexOf("\\"));
  const written = typedFolder(text.slice(0, cut + 1) || text, home);
  return written.ok
    ? { path: true, folder: written.folder, part: text === "~" ? "" : text.slice(cut + 1) }
    : { path: true, folder: at, part: "" };
}

/** Those of `names` that have `part` in them, whatever its case. */
export function fitting(names: readonly string[], part: string): readonly string[] {
  const wanted = part.toLowerCase();
  return names.filter((name) => name.toLowerCase().includes(wanted));
}

/** What Open opens: the folder shown, the path typed, or the only folder that has the typed part of a name in it. */
export function opened(
  typed: string,
  at: FolderPath,
  home: FolderPath | null,
  names: readonly string[],
): TypedFolder {
  const { path, folder, part } = readTyped(typed, at, home);
  if (path) return typedFolder(typed, home);
  if (part === "") return { ok: true, folder };
  const fit = fitting(names, part);
  const only = fit.find((name) => name === part) ?? (fit.length === 1 ? fit[0] : undefined);
  return only === undefined ? typedFolder(typed, home) : { ok: true, folder: inside(folder, only) };
}
