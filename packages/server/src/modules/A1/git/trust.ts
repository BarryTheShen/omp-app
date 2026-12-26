import { realpathSync } from "node:fs";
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

const realOf = (folder: string): string => {
  try {
    return realpathSync(folder);
  } catch {
    return resolve(folder);
  }
};

export function mayRunGitIn(folder: string): boolean {
  // Where it lies, too: in a folder of the person's an agent can lay a link to a repository in its own.
  const places = [resolve(folder), realOf(folder)];
  for (const each of foreign)
    for (const from of [each, realOf(each)])
      for (const place of places) {
        const inside = relative(from, place);
        if (inside === "" || (!inside.startsWith("..") && !isAbsolute(inside))) return false;
      }
  return true;
}

/** What has to stand before git's command in a folder, with the environment it runs in; empty: nothing. */
export type GitWall = (
  folder: string,
  env: Readonly<Record<string, string | undefined>>,
) => Promise<readonly string[]>;

/**
 * In a folder of the person's that an agent may change too (`agents/wall/git-reads.ts`) git reads behind a wall: a
 * repository the agent made there finds nothing for the programs it names.
 */
let walled: GitWall = async () => [];
export function wallGitIn(wall: GitWall): void {
  walled = wall;
}
export const wallOfGit: GitWall = (folder, env) => walled(folder, env);

/** What git says where there is no repository: what callers hear of a folder it does not run in. */
export const NO_REPOSITORY = "fatal: not a git repository";
