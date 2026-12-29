/**
 * What the person set for omp, for a harness that is not omp: one computer has one memory and one list of hidden skills,
 * whichever program runs a chat. The settings are read as omp reads them, without omp: the person's `config.yml`, and over
 * it the one in the `.omp/` of the folder the chat works in. They count as they are when the chat starts.
 */
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { YAML } from "bun";

/** Names the person's own folder of omp to the chats' programs: omp can be told to keep it elsewhere. */
export const PERSONS_FOLDER_VARIABLE = "OMP_APP_AGENT_DIR";

/** Where what the person wrote for a chat lies. */
export interface PersonsFolders {
  /** The folder the chat works in. */
  readonly folder: string;
  readonly home: string;
  /** The person's own folder of omp: `~/.omp/agent`. */
  readonly own: string;
}

/** The folders of the chat that this program is, which was started in its folder. */
export function personsFolders(env: Readonly<Record<string, string | undefined>>): PersonsFolders {
  // By its real path, as the folder a program is started in is told: one is looked for in the other.
  const home = realpathSync(homedir());
  return {
    folder: process.cwd(),
    home,
    own: env[PERSONS_FOLDER_VARIABLE] ?? join(home, ".omp", "agent"),
  };
}

export interface PersonsSettings {
  readonly [name: string]: unknown;
}

export const isGroup = (value: unknown): value is PersonsSettings =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function readSettings({ folder, home, own }: PersonsFolders): PersonsSettings {
  const persons = settingsIn(join(own, "config.yml"));
  // The home folder's `.omp/` holds the person's own folder, and is none of a project.
  return folder === home
    ? persons
    : merged(persons, settingsIn(join(folder, ".omp", "config.yml")));
}

/** One setting by its dotted name (`skills.manualSkills`); undefined where it is not set. */
export const settingOf = (settings: PersonsSettings, name: string): unknown =>
  name
    .split(".")
    .reduce<unknown>((group, part) => (isGroup(group) ? group[part] : undefined), settings);

/** A file that is missing or cannot be read says nothing: the chat starts all the same. */
function settingsIn(path: string): PersonsSettings {
  try {
    const settings: unknown = YAML.parse(readFileSync(path, "utf8"));
    return isGroup(settings) ? settings : {};
  } catch {
    return {};
  }
}

/** `over` over `under`, group by group; a list takes the other's place. */
function merged(under: PersonsSettings, over: PersonsSettings): PersonsSettings {
  const both: Record<string, unknown> = { ...under };
  for (const [name, value] of Object.entries(over)) {
    const below = both[name];
    both[name] = isGroup(value) && isGroup(below) ? merged(below, value) : value;
  }
  return both;
}
