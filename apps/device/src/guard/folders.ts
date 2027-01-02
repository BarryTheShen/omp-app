/**
 * Folders of the person's that agents may ask for (#20, PLAN §7d): an agent asks for a folder from its session, the
 * person allows it with their password, and while access is on the guard mounts it into the agent account's home. This
 * module decides which folders may be shared at all, from the guard (root): only a directory of the person's, inside
 * their home, that is neither the home itself nor holds or lies inside one of the places their secrets are kept.
 */

import { realpath, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";

/**
 * Where the person's secrets are kept, relative to their home: keys, keyrings, password stores, the app's, omp's and pi's
 * own settings (with their logins, this computer's identity and the list of allowed chats), and browser and mail profiles
 * (sessions, cookies). A folder that is one of them, lies inside one, or holds one is never shared.
 */
export const SECRET_PLACES: readonly string[] = [
  ".ssh",
  ".gnupg",
  ".pki",
  ".password-store",
  ".local/share/keyrings",
  ".omp",
  ".pi",
  ".config/omp-app",
  ".config/omp-app-desktop",
  ".local/share/omp-app",
  ".local/share/omp-app-device",
  ".local/state/omp-app",
  ".mozilla",
  ".librewolf",
  ".thunderbird",
  ".zen",
  ".config/google-chrome",
  ".config/chromium",
  ".config/BraveSoftware",
  ".config/microsoft-edge",
  ".config/vivaldi",
  ".config/opera",
  ".config/Code",
  ".var/app",
  ".docker",
  ".kube",
  ".aws",
  ".azure",
  ".config/gcloud",
  ".config/gh",
];

/** Where programs start from by themselves, as the person: an agent may read these, and never change them. */
const STARTED_FROM: readonly string[] = [
  ".config/autostart",
  ".config/systemd",
  ".local/bin",
  ".local/share/applications",
  ".local/share/systemd",
];

/** What the checks need of the machine: a seam for tests. */
export interface FolderFacts {
  readonly realpath: (path: string) => Promise<string>;
  readonly stat: (path: string) => Promise<{ isDirectory(): boolean; uid: number }>;
}

const SYSTEM: FolderFacts = { realpath, stat };

/** A folder that may be shared, as its real path and its place below the home, or why not (said to the agent). */
export type FolderCheck =
  | { readonly path: string; readonly place: string }
  | { readonly problem: string };

/** Whether `inner` is `outer` or lies inside it (both real, absolute paths). */
const within = (inner: string, outer: string): boolean =>
  inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);

/**
 * Whether the folder an agent asked for may be shared: `asked` absolute; its real path (links resolved, so a link
 * inside the home cannot lead out of it or into a secret) a directory owned by the person, inside their home, not the
 * home itself, and clear of every secret place, also where that is a link to another; with `write`, clear too of what
 * starts programs by itself.
 */
export async function checkFolder(
  asked: string,
  person: { readonly home: string; readonly uid: number },
  write: boolean,
  facts: FolderFacts = SYSTEM,
): Promise<FolderCheck> {
  const inHome = asked === "~" || asked.startsWith("~/");
  if (!asked.startsWith("/") && !inHome)
    return { problem: "Give the folder as a full path, or as ~/… for one in the person's home." };
  const home = await facts.realpath(person.home).catch(() => null);
  if (home === null) return { problem: "The person's home folder could not be read." };
  const absolute = inHome ? join(person.home, asked.slice(2)) : asked;
  const path = await facts.realpath(absolute).catch(() => null);
  if (path === null) return { problem: `${asked} does not exist.` };
  if (!within(path, home))
    return {
      problem: `${asked} is not inside ${person.home}. Only folders in the person's home are shared.`,
    };
  if (path === home)
    return {
      problem: `The whole home folder is never shared. Ask for the folder inside it that the work needs.`,
    };
  const info = await facts.stat(path).catch(() => null);
  if (info === null || !info.isDirectory()) return { problem: `${asked} is not a folder.` };
  if (info.uid !== person.uid) return { problem: `${asked} does not belong to the person.` };
  const place = relative(home, path);
  /** Where a place of the home is, by its name and, when it is a link, where it leads. */
  const at = async (name: string): Promise<readonly string[]> => {
    const named = `${home}${sep}${name}`;
    const real = await facts.realpath(named).catch(() => named);
    return real === named ? [named] : [named, real];
  };
  for (const secret of SECRET_PLACES) {
    const secretPaths = await at(secret);
    if (secretPaths.some((each) => within(path, each)))
      return { problem: `${asked} is where the person keeps secrets (~/${secret}): never shared.` };
    if (secretPaths.some((each) => within(each, path)))
      return {
        problem: `${asked} holds ~/${secret}, where the person keeps secrets. Ask for a folder inside ~/${place} that does not hold it.`,
      };
  }
  if (write)
    for (const name of STARTED_FROM)
      if ((await at(name)).some((each) => within(path, each) || within(each, path)))
        return {
          problem: `Programs start from ~/${name} by themselves: ${asked} is shared for reading only.`,
        };
  return { path, place };
}

/**
 * Where a shared folder is reached: its place below the person's home, under the guard's `root` for shared folders
 * (root's, in its run folder: never in the agent account's home, where a session could swap a folder on the way for a
 * link and have the guard mount elsewhere).
 */
export function sharedAt(place: string, root: string): string {
  return `${root}${sep}${place}`;
}
