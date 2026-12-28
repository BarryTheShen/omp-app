// The Files panel's tree as the web app's (`panels/files/FilesPanel.tsx`, `names.ts`): paths, the rows a set of
// listings and expanded directories make, the notes under a folder cut short or found in by name, git's badges, the
// paths the server watches, and typing to jump. Held to them by `tools/filetree.test.ts`. ES2016, as Qt's engine reads
// it.

/** A path's last part. */
export function baseName(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** A path's directory, `""` for the folder itself. */
export function parentOf(path) {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

/** `name` in `directory` (`""` is the folder itself). */
export function childPath(directory, name) {
  return directory === "" ? name : directory + "/" + name;
}

/** A directory, or a link to one inside the folder: it opens as a directory. */
export function isDirectory(entry) {
  return entry.kind === "directory" || (entry.kind === "symlink" && entry.targetInside === true);
}

/**
 * The tree's rows (`{path, entry, depth}`, depth first through the expanded directories) and the notes under folders
 * cut short or found in by name (`{directory, depth, listing, match}`), each after the row it follows: `{rows, notes}`
 * with `notes` by row index. `listings` and `matches` are objects by directory; `expanded` a list of directories.
 */
export function treeOf(listings, expanded, matches) {
  const rows = [];
  const notes = {};
  const open = {};
  for (let at = 0; at < expanded.length; at++) open[expanded[at]] = true;
  const walk = (directory, depth) => {
    const listing = listings[directory];
    const entries = listing === undefined ? [] : listing.entries;
    for (let at = 0; at < entries.length; at++) {
      const entry = entries[at];
      const path = childPath(directory, entry.name);
      rows.push({ path: path, entry: entry, depth: depth });
      if (isDirectory(entry) && open[path] === true) walk(path, depth + 1);
    }
    const match = matches[directory];
    if (listing !== undefined && (listing.truncated || match !== undefined) && rows.length > 0) {
      const last = rows.length - 1;
      notes[last] = (notes[last] || []).concat([{ directory: directory, depth: depth, listing: listing, match: match }]);
    }
  };
  walk("", 0);
  return { rows: rows, notes: notes };
}

/** The tree's rows and notes as one list for a view: `{kind: "row", ...row}` and `{kind: "note", ...note}`. */
export function itemsOf(tree) {
  const items = [];
  for (let at = 0; at < tree.rows.length; at++) {
    items.push(Object.assign({ kind: "row", index: at }, tree.rows[at]));
    const notes = tree.notes[at] || [];
    for (let n = 0; n < notes.length; n++) items.push(Object.assign({ kind: "note" }, notes[n]));
  }
  return items;
}

const BADGE = { modified: "M", added: "A", untracked: "U", deleted: "D" };

/** Git's badges (`M`, `A`, `U`, `D`) by path in `folder`, from `A1.gitState.read`'s state; none for others. */
export function gitMarks(state, folder) {
  const marks = {};
  const root = state.repositoryRoot;
  if (root === null) return marks;
  for (let at = 0; at < state.dirtyFiles.length; at++) {
    const dirty = state.dirtyFiles[at];
    const badge = BADGE[dirty.status];
    if (badge === undefined) continue;
    const absolute = root + "/" + dirty.path;
    if (absolute.indexOf(folder + "/") === 0) marks[absolute.slice(folder.length + 1)] = badge;
  }
  return marks;
}

/** What the server watches: the folder, the expanded directories and the open file, once each, the first 64. */
export function watchedPaths(expanded, open) {
  const paths = [""].concat(expanded);
  if (open !== null && open !== "") paths.push(open);
  const seen = {};
  const out = [];
  for (let at = 0; at < paths.length && out.length < 64; at++) {
    if (seen["/" + paths[at]] === true) continue;
    seen["/" + paths[at]] = true;
    out.push(paths[at]);
  }
  return out;
}

/** A whole number as en-US writes it: "5,000". */
export function count(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** The line of a folder note: how many entries are listed, or what a find found. */
export function noteWords(note) {
  const name = note.directory === "" ? "this folder" : baseName(note.directory);
  const listed = count(note.listing.entries.length);
  const total = count(note.listing.total);
  if (note.match === undefined) return listed + " of " + total + " entries in " + name + " are listed.";
  if (note.listing.total === 0) return "Nothing in " + name + " has “" + note.match + "” in its name.";
  if (note.listing.total === 1) return "1 entry in " + name + " has “" + note.match + "” in its name.";
  return total + " entries in " + name + " have “" + note.match + "” in their names" +
    (note.listing.truncated ? "; " + listed + " are listed" : "") + ".";
}

/** A note's find box's label and placeholder. */
export function findLabel(note) {
  return "Find in " + (note.directory === "" ? "this folder" : baseName(note.directory)) + " by name";
}

/** Typing to jump: the next row after `index` (cycling) whose name starts with `typed`; -1 when none does. */
export function typeAhead(rows, index, typed) {
  const order = rows.slice(index + 1).concat(rows.slice(0, index + 1));
  for (let at = 0; at < order.length; at++) {
    if (order[at].entry.name.toLowerCase().indexOf(typed) === 0) return rows.indexOf(order[at]);
  }
  return -1;
}

/** The row Left goes to: an expanded directory's own row closes; any other row goes to its parent's row (-1 when none). */
export function parentRow(rows, index) {
  const row = rows[index];
  if (row === undefined) return -1;
  const parent = parentOf(row.path);
  for (let at = 0; at < rows.length; at++) if (rows[at].path === parent) return at;
  return -1;
}

/** `name` split before its extension: `notes.md` → `notes` and `.md`; a dotfile or no dot has no extension. */
function splitName(name) {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? [name, ""] : [name.slice(0, dot), name.slice(dot)];
}

/** "Keep both": the first `name (n).ext` not among `taken` (a list of names). */
export function keepBothName(name, taken) {
  const parts = splitName(name);
  for (let n = 1; ; n += 1) {
    const candidate = parts[0] + " (" + n + ")" + parts[1];
    if (taken.indexOf(candidate) < 0) return candidate;
  }
}

/** Where a row's New file, New folder and Upload here go: a folder itself, a file's folder. */
export function directoryOf(row) {
  return isDirectory(row.entry) ? row.path : parentOf(row.path);
}

/** A name the naming dialog takes: not blank, no `/`. */
export function nameAllowed(text) {
  return text.trim() !== "" && text.indexOf("/") < 0;
}

/** The naming dialog's title and the line under it (`{kind: "file"|"folder", directory}` or `{kind: "rename", path}`). */
export function namingWords(naming) {
  const where = naming.kind === "rename" ? parentOf(naming.path) : naming.directory;
  return {
    title: naming.kind === "rename" ? "Rename" : naming.kind === "folder" ? "New folder" : "New file",
    where: "In " + (where === "" ? "the folder" : where),
    button: naming.kind === "rename" ? "Rename" : "Make it",
  };
}

/** The names listed in `directory` now (the collision check of an upload). */
export function namesIn(listings, directory) {
  const listing = listings[directory];
  return listing === undefined ? [] : listing.entries.map((entry) => entry.name);
}

/** A local file's own name, from its path on this computer. */
export function localName(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}

let said = "";
let viewed = null;
/** The file in the viewer (the session's `viewedFile`), or null: read once for all who ask, a long text is in it. */
export function viewedFile(text) {
    if (text !== said) {
        said = text;
        try {
            viewed = text === "" ? null : JSON.parse(text);
        } catch (error) {
            viewed = null;
        }
    }
    return viewed;
}

/**
 * The rows of an archive (`tools/reader.ts`: `[name, size, time, depth, folder]`, each folder over what it holds) that show
 * under its row `under` (-1: all of it), as `{row}`: what is in the folders that are `open`, whose rows it names.
 */
export function insideArchive(rows, open, under) {
  const inside = [];
  const above = under === -1 ? -1 : rows[under][3];
  let closed = Infinity;
  for (let row = under + 1; row < rows.length && rows[row][3] > above; row += 1) {
    const [, , , depth, folder] = rows[row];
    if (depth > closed) continue;
    closed = folder && open[row] !== true ? depth : Infinity;
    inside.push({ row });
  }
  return inside;
}
