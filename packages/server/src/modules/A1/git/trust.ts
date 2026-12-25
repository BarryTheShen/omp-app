import { isAbsolute, relative, resolve } from "node:path";

/**
 * Folders whose files an agent's programs write (`agents/wall/`). A repository there may name programs git runs as it reads
 * it (filters, diff drivers, credential helpers), and they would run outside the wall: the server runs neither git nor
 * GitHub's command in one.
 */
const foreign = new Set<string>();

export function neverRunGitIn(folder: string): void {
  foreign.add(resolve(folder));
}

export function mayRunGitIn(folder: string): boolean {
  for (const each of foreign) {
    const inside = relative(each, resolve(folder));
    if (inside === "" || (!inside.startsWith("..") && !isAbsolute(inside))) return false;
  }
  return true;
}

/** What git says where there is no repository: what callers hear of a folder it does not run in. */
export const NO_REPOSITORY = "fatal: not a git repository";
