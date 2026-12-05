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
  return folder.slice(folder.lastIndexOf("/") + 1) || folder;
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
