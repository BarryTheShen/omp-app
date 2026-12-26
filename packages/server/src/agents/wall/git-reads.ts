/**
 * Git as the server reads a folder of the person's that an agent may change too. The repository there can be one the agent
 * made, and name programs that git runs as it reads it (filters, a signature's check). Behind this wall they find that
 * repository and git's own settings, for reading, and reach nothing. A repository whose own settings name filters is read
 * so wherever it lies: one that came with its `.git` (an archive, a copied disk) ran them as its Files panel opened.
 */
import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { readingWallArguments } from "./bwrap";
import { under } from "./places";

/** What git goes by of the person's, in their home folder. */
const SETTINGS = [".gitconfig", ".config/git"] as const;
/** What of the server's environment git is given there. */
const GIVEN = /^(?:PATH|HOME|LANG|LANGUAGE|LC_\w+|TZ|GIT_\w+)$/;

const real = (path: string): Promise<string | null> => realpath(path).catch(() => null);
const isThere = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false,
  );

/**
 * What stands before git's command in this folder; nothing where no agent may change anything (`changed`), in it, over it
 * or below it (git looks into a submodule too), and the repository names no filters of its own.
 */
export async function wallForGit(
  folder: string,
  changed: readonly string[],
  home: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<readonly string[]> {
  const at = await real(folder);
  const folders = await Promise.all(changed.map(real));
  if (at === null) return [];
  const over =
    folders.find((each) => each !== null && under(at, each)) ??
    (folders.some((each) => each !== null && under(each, at)) || (await namesFilters(at))
      ? at
      : null);
  if (over === null) return [];
  const reads = [
    ...(await repositoryAround(at, over)),
    ...SETTINGS.map((each) => join(home, each)),
  ];
  const given: Record<string, string> = {};
  for (const [name, value] of Object.entries(env))
    if (value !== undefined && GIVEN.test(name)) given[name] = value;
  return ["bwrap", ...readingWallArguments({ reads, env: given, home }), "--"];
}

/** Settings that name filters, or another file that may. */
const FILTERS = /^\s*\[\s*(?:filter|include|includeif)\b/im;

/** Whether the repository around this folder names filters in the settings that came with it. */
async function namesFilters(folder: string): Promise<boolean> {
  for (let at = folder; ; at = dirname(at)) {
    const git = join(at, ".git");
    const found = await lstat(git).catch(() => null);
    if (found !== null) {
      const own = found.isFile() ? await sharedBy(git) : [git];
      const said = own.flatMap((each) => [join(each, "config"), join(each, "config.worktree")]);
      const texts = await Promise.all(said.map((file) => readFile(file, "utf8").catch(() => "")));
      return texts.some((text) => FILTERS.test(text));
    }
    if (at === dirname(at)) return false;
  }
}

/** The folders git looks at: from the repository's own or the one the agent may change (`over`), whichever holds the other. */
async function repositoryAround(folder: string, over: string): Promise<readonly string[]> {
  for (let at = folder; ; at = dirname(at)) {
    const git = await lstat(join(at, ".git")).catch(() => null);
    if (git !== null) {
      const top = under(at, over) ? over : at;
      return git.isFile() ? [top, ...(await sharedBy(join(at, ".git")))] : [top];
    }
    if (at === dirname(at)) return [over];
  }
}

/** Where a work copy's or a submodule's repository lies: `.git` is a file there that names the place. */
async function sharedBy(file: string): Promise<readonly string[]> {
  const text = await readFile(file, "utf8").catch(() => "");
  const named = /^gitdir: (.+)$/m.exec(text)?.[1];
  if (named === undefined) return [];
  const own = resolve(dirname(file), named);
  const common = await readFile(join(own, "commondir"), "utf8").then(
    (said) => resolve(own, said.trim()),
    () => own,
  );
  // The agent can write any place into that file: one that is no repository stays out.
  const parts = await Promise.all(["HEAD", "objects"].map((part) => isThere(join(common, part))));
  return parts.every(Boolean) ? [common] : [];
}
