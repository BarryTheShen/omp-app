// Folder paths and names, as the web's folders/folder.ts.
function folderPath(path) {
  if (!/^(?:\/|[A-Za-z]:[\\/])/.test(path)) return null;
  const root = /^[A-Za-z]:/.test(path) ? 3 : 1;
  let end = path.length;
  while (end > root && /[\\/]/.test(path.charAt(end - 1))) end -= 1;
  return path.slice(0, end);
}

export function typedFolder(typed, home) {
  const text = typed.trim();
  if (text.length === 0) return { ok: false, message: "Type a folder path." };
  let path = text;
  if (text === "~" || text.startsWith("~/")) {
    if (home === null) {
      return {
        ok: false,
        message: "~ is not known here. Type the full path, for example /home/you/project.",
      };
    }
    path = `${home}${text.slice(1)}`;
  }
  const folder = folderPath(path);
  return folder !== null
    ? { ok: true, folder }
    : { ok: false, message: "Type the full path to the folder, for example /home/you/project." };
}

export function folderName(folder, home) {
  if (folder === home) return "~";
  return folder.slice(folder.lastIndexOf(folder.startsWith("/") ? "/" : "\\") + 1) || folder;
}

export function shownFolder(folder, home) {
  if (home === null) return folder;
  if (folder === home) return "~";
  return folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder;
}

export function homeOf(folder, shown) {
  if (shown === "~") return folder;
  if (!shown.startsWith("~/")) return null;
  const tail = shown.slice(1);
  if (!folder.endsWith(tail)) return null;
  return folderPath(folder.slice(0, folder.length - tail.length));
}

// The way through the folders, as the web's folders/browse.ts.

/** What stands between the parts of a path: a Windows server's folders are written with backslashes. */
const between = (path) => (/^[/~]/.test(path) ? "/" : "\\");

/** The folder `name` in `folder`. */
export function inside(folder, name) {
  const part = between(folder);
  return folderPath(folder.endsWith(part) ? `${folder}${name}` : `${folder}${part}${name}`);
}

/** The folder `folder` is in; null for the top one. */
export function above(folder) {
  const parent = folderPath(folder.slice(0, folder.lastIndexOf(between(folder)) + 1));
  return parent !== null && parent !== folder ? parent : null;
}

/** The way to `folder` (`{name, folder}` each): each folder it is in, from the home folder or the top one, and itself. */
export function wayTo(folder, home) {
  const way = [];
  for (let at = folder; at !== null; at = at === home ? null : above(at)) way.unshift({ name: folderName(at, home), folder: at });
  return way;
}

/** The names of the folders a list has, those that begin with a dot last. */
export function folderNames(entries) {
  const names = entries.filter((entry) => entry.kind === "directory").map((entry) => entry.name);
  const hidden = (name) => name.startsWith(".");
  return names.filter((name) => !hidden(name)).concat(names.filter(hidden));
}

/** What is typed (`{path, folder, part}`): a path (from the top, `~` or a drive), of which the last part is being written, or part of a name. */
export function readTyped(typed, at, home) {
  const text = typed.trim();
  if (!/^(?:[/~]|[A-Za-z]:[\\/])/.test(text)) return { path: false, folder: at, part: text };
  const cut = Math.max(text.lastIndexOf("/"), between(text) === "/" ? -1 : text.lastIndexOf("\\"));
  const written = typedFolder(text.slice(0, cut + 1) || text, home);
  return written.ok
    ? { path: true, folder: written.folder, part: text === "~" ? "" : text.slice(cut + 1) }
    : { path: true, folder: at, part: "" };
}

/** Those of `names` that have `part` in them, whatever its case. */
export function fitting(names, part) {
  const wanted = part.toLowerCase();
  return names.filter((name) => name.toLowerCase().includes(wanted));
}

/** What Open opens, as `typedFolder`: the folder shown, the path typed, or the only folder that has the typed part of a name in it. */
export function opened(typed, at, home, names) {
  const read = readTyped(typed, at, home);
  if (read.path) return typedFolder(typed, home);
  if (read.part === "") return { ok: true, folder: read.folder };
  const fit = fitting(names, read.part);
  const only = fit.find((name) => name === read.part) ?? (fit.length === 1 ? fit[0] : undefined);
  return only === undefined ? typedFolder(typed, home) : { ok: true, folder: inside(read.folder, only) };
}
