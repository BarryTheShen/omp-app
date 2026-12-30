/**
 * What the person wrote for their chats, as omp reads it, for a harness that is not omp and looks in other places: the
 * `AGENTS.md` (or `CLAUDE.md`), `RULES.md` and rules that every chat is told whole, the skills and the other rules, of
 * which a chat is told the names, and a `SYSTEM.md`. It is given as data, and each harness puts it into its own form. All
 * is read as the chat starts, and what changes later counts from its next start; only a skill's or a rule's own text is
 * read when the agent opens it.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { YAML } from "bun";
import { withImports } from "./imports";
import { type PersonsFolders, readSettings, settingOf } from "./persons-settings";

export interface Instructions {
  /**
   * Told whole, in this order: what the person wrote for all chats, then from the folder farthest above the chat's to its
   * own, and the rules last, as they bind most.
   */
  readonly files: readonly InstructionFile[];
  /** By name. */
  readonly skills: readonly Skill[];
  /** Those for some of the work: the agent is to read one before it does what that one is about. */
  readonly rules: readonly Rule[];
  /** What the person's `SYSTEM.md` has in place of the harness's own first words. */
  readonly system?: string;
}

interface OfSomeAgents {
  /** The agents it is for, by patterns of their names; left out: for all. */
  readonly agents?: readonly string[];
}

export interface InstructionFile extends OfSomeAgents {
  readonly path: string;
  readonly text: string;
}

export interface Rule extends OfSomeAgents {
  readonly name: string;
  /** What it is about. */
  readonly description: string;
  /** The files it is about, by patterns. */
  readonly globs: readonly string[];
  readonly path: string;
}

/** The chat itself, and a helper of no kind, as the rules name them. */
export const [THE_CHAT, SOME_HELPER] = ["main", "sub"];

export interface Skill {
  readonly name: string;
  /** When it is to be used. */
  readonly description: string;
  /** Its `SKILL.md`. */
  readonly path: string;
  /** The chat is told of it; else it is there when it is asked for by name. */
  readonly listed: boolean;
}

/** All there is for a folder; `toldTo` has an agent's part of it. */
export function readInstructions(folders: PersonsFolders): Instructions {
  const project = projectFolders(folders).find(
    (folder) => namesIn(join(folder, ".omp")).length > 0,
  );
  const { always, rules } = rulesFor(folders);
  const system = [...(project === undefined ? [] : [join(project, ".omp")]), folders.own]
    .map((folder) => told(join(folder, "SYSTEM.md"), folders))
    .find((file) => file !== null);
  return {
    files: filesFor(folders, project, always),
    skills: skillsFor(folders),
    rules,
    ...(system && { system: system.text }),
  };
}

/** What is for the agent of this name. */
export function toldTo(agent: string, all: Instructions): Instructions {
  const name = agent.toLowerCase();
  const isFor = ({ agents }: OfSomeAgents): boolean =>
    agents === undefined || agents.some((each) => each === name || new Bun.Glob(each).match(name));
  return { ...all, files: all.files.filter(isFor), rules: all.rules.filter(isFor) };
}

function filesFor(
  folders: PersonsFolders,
  project: string | undefined,
  always: readonly InstructionFile[],
): InstructionFile[] {
  const { own } = folders;
  const plain = new Set(foldersAbove(folders));
  const whole = [...upFrom(folders.folder)].reverse().flatMap(
    (folder) =>
      // One file for each folder: the one in its `.omp/` stands for the plain one beside it.
      (folder === project ? told(join(folder, ".omp", "AGENTS.md"), folders) : null) ??
      (folder === folders.folder ? told(join(folder, ".claude", "CLAUDE.md"), folders) : null) ??
      (plain.has(folder)
        ? (told(join(folder, "AGENTS.md"), folders) ?? told(join(folder, "CLAUDE.md"), folders))
        : null) ??
      [],
  );
  const persons = told(join(own, "AGENTS.md"), folders) ?? [];
  const rules = [own, ...(project === undefined ? [] : [join(project, ".omp")])];
  return [
    ...withoutRepeats([persons, ...whole].flat()),
    ...always,
    ...rules.flatMap((folder) => rule(join(folder, "RULES.md")) ?? []),
  ];
}

/**
 * The folders that may hold a project's `.omp/`, from the chat's up: to the repository's top, or without one until the home
 * folder. That one is never a project's, nor is a folder that everybody on the computer can write to.
 */
function projectFolders({ folder, home }: PersonsFolders): string[] {
  const top = repositoryOf(folder);
  const ends = sharedFolders().add(home);
  const found: string[] = [];
  for (const each of upFrom(folder)) {
    if (ends.has(each)) break;
    found.push(each);
    if (each === top) break;
  }
  return found;
}

/** The folders that everybody on the computer can write to. */
export const sharedFolders = (): Set<string> =>
  new Set([realpathSync(tmpdir()), "/tmp", "/var/tmp"]);

/**
 * The folders whose plain `AGENTS.md` counts, from the chat's up. In the home folder that is every one below it, also those
 * above a repository: what is said for a folder of several projects holds in each. The home folder's own counts where the
 * chat works in no repository. Elsewhere they end with the repository, or before the top of the disk.
 */
function foldersAbove({ folder, home }: PersonsFolders): string[] {
  const top = repositoryOf(folder);
  const inHome = isIn(home, folder) && (top === null || isIn(home, top));
  const found: string[] = [];
  for (const each of upFrom(folder)) {
    const last = each === (inHome ? home : top);
    const outside = inHome ? last && top !== null && top !== home : each === dirname(each);
    // A folder by such a name is some program's, and what it holds is meant for that one.
    const programs = basename(each).startsWith(".") && each !== (top ?? folder);
    if (!outside && !programs) found.push(each);
    if (last) break;
  }
  return found;
}

export function* upFrom(folder: string): Generator<string> {
  let at = folder;
  yield at;
  for (let above = dirname(at); above !== at; above = dirname(at)) {
    at = above;
    yield at;
  }
}

/** The top of the repository a folder is in; null outside one. */
export function repositoryOf(folder: string): string | null {
  for (const each of upFrom(folder)) if (existsSync(join(each, ".git"))) return each;
  return null;
}

function isIn(folder: string, path: string): boolean {
  const way = relative(folder, path);
  return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

export function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

/** What is in a file; null for one that is not there, cannot be read or is empty. */
export function textIn(path: string): string | null {
  try {
    return readFileSync(path, "utf8") || null;
  } catch {
    return null;
  }
}

function told(path: string, { home }: PersonsFolders): InstructionFile | null {
  const text = textIn(path);
  return text === null ? null : { path, text: withImports(text, path, home) };
}

/** The rules of a `RULES.md`, whose head may turn them off. */
function rule(path: string): InstructionFile | null {
  const text = textIn(path);
  if (text === null) return null;
  const { head, body } = parted(text);
  return head.enabled === false || body === "" ? null : { path, text: body };
}

/** What omp checks as the agent writes, and says only then. */
const ON_SIGHT = ["condition", "ttsr_trigger", "ttsrTrigger", "astCondition", "question"];

/**
 * The rules in the chat's folder and the person's own, a file each: those that always hold, told whole, and those told by
 * what they are about. Of two by one name the folder's counts. What omp says only once it sees the agent do something is
 * left out: other harnesses have nothing that looks.
 */
function rulesFor(folders: PersonsFolders) {
  const { folder, home, own } = folders;
  const off = settingOf(readSettings(folders), "ttsr.disabledRules");
  const passed = new Set<unknown>(Array.isArray(off) ? off : []);
  const always: InstructionFile[] = [];
  const rules: Rule[] = [];
  for (const each of [...(folder === home ? [] : [join(folder, ".omp")]), own])
    for (const file of namesIn(join(each, "rules")).sort()) {
      const [, name] = /^([^.].*)\.mdc?$/.exec(file) ?? [];
      const path = join(each, "rules", file);
      const { head, body } = parted((name !== undefined && textIn(path)) || "");
      if (name === undefined || body === "" || head.enabled === false || passed.has(name)) continue;
      passed.add(name);
      if (ON_SIGHT.some((field) => listOf(head[field]).length > 0)) continue;
      const named = listOf(head.agents).flatMap((some) => some.toLowerCase().split(OF_A_LIST));
      const agents = named.length === 0 ? {} : { agents: named };
      const { description } = head;
      if (head.alwaysApply === true) always.push({ path, text: body, ...agents });
      else if (typeof description === "string" && description !== "")
        rules.push({ name, description, globs: listOf(head.globs), path, ...agents });
    }
  return { always, rules };
}

/** The commas of a list, not those in a pattern like `{a,b}`. */
const OF_A_LIST = /\s*,\s*(?![^{]*\})/;

/** One or several words of a head. */
const listOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (each): each is string => typeof each === "string" && each.trim() !== "",
  );

/** Without a file whose every word stands in a later one: a worktree inside its repository has the same `AGENTS.md`. */
function withoutRepeats(files: readonly InstructionFile[]): InstructionFile[] {
  return files.filter(
    ({ text }, at) => !files.slice(at + 1).some((later) => later.text.includes(text.trim())),
  );
}

export interface Head {
  readonly [name: string]: unknown;
}

/** A Markdown file's head, the YAML between two lines of `---`, and what follows it. */
export function parted(text: string): { readonly head: Head; readonly body: string } {
  const [all, yaml = ""] = /^---\r?\n([\s\S]*?)\r?\n---[^\n]*(?:\n|$)/.exec(text) ?? [];
  if (all === undefined) return { head: {}, body: text };
  return { head: headOf(yaml), body: text.slice(all.length).trim() };
}

function headOf(yaml: string): Head {
  // "Use it when: …" is no YAML as it stands, and is written all the same.
  const quoted = yaml.replace(
    /^([\w-]+:[ \t]+)([^\s"'[{|>!&*#].*:[ \t].*)$/gm,
    (_, name: string, value: string) => name + JSON.stringify(value.trim()),
  );
  for (const each of [yaml, quoted])
    try {
      const head: unknown = YAML.parse(each);
      return typeof head === "object" && head !== null ? (head as Head) : {};
    } catch {}
  return {};
}

/** The nearest skill of a name wins: a project's before the person's own, and those before what omp wrote down itself. */
function skillsFor(folders: PersonsFolders): Skill[] {
  const manual = settingOf(readSettings(folders), "skills.manualSkills");
  const hidden = (Array.isArray(manual) ? manual : [])
    .filter((name) => typeof name === "string")
    .map((name) => new Bun.Glob(name));
  const written = [...projectFolders(folders).map((folder) => join(folder, ".omp")), folders.own];
  const found = new Map<string, Skill>();
  for (const skill of [
    ...written.flatMap((folder) => skillsIn(join(folder, "skills"))),
    ...skillsIn(join(folders.own, "managed-skills")).flatMap(asManaged),
  ])
    if (!found.has(skill.name))
      found.set(skill.name, {
        ...skill,
        listed: skill.listed && !hidden.some((name) => name.match(skill.name)),
      });
  return [...found.values()].sort((one, other) => (one.name < other.name ? -1 : 1));
}

function skillsIn(folder: string): Skill[] {
  return namesIn(folder)
    .filter((name) => !name.startsWith("."))
    .sort()
    .flatMap((folderName) => {
      const path = join(folder, folderName, "SKILL.md");
      const text = textIn(path);
      if (text === null) return [];
      const { head } = parted(text);
      const { description } = head;
      if (head.enabled === false || typeof description !== "string" || description === "")
        return [];
      const name = (typeof head.name === "string" && head.name.trim()) || folderName;
      // Such a name could not be told from a file of another skill (`skill://<name>/<file>`).
      if (/[\\/]/.test(name)) return [];
      const listed = head.hide !== true && head["disable-model-invocation"] !== true;
      return [{ name, description, path, listed }];
    });
}

/**
 * A skill an agent wrote down for later chats. Its words come from the work of some chat, web pages and all, and stand in
 * the instructions of every later one: as one line, with nothing in it that could end the list it stands in.
 */
function asManaged(skill: Skill): Skill[] {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(skill.name)) return [];
  const description = skill.description
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/[<>`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return [{ ...skill, description }];
}

const SKILL = "skill://";

/**
 * The file that `skill://<name>` or `skill://<name>/<file>` names, as the person's instructions do all over ("read
 * skill://x first"): no harness's tools but omp's know such an address. Any other path stays as it is. Fails, in words for
 * the agent, for a name no skill has.
 */
export function withSkillPath(path: string, skills: readonly Skill[]): string {
  if (!path.startsWith(SKILL)) return path;
  const [name = "", ...rest] = path.slice(SKILL.length).split("/").map(decodeURIComponent);
  const skill = skills.find((each) => each.name === name);
  if (skill === undefined) {
    const close = closest(
      name,
      skills.map((each) => each.name),
    );
    throw new Error(
      [
        `There is no skill "${name}".`,
        ...(close.length === 0 ? [] : [`By a name like it: ${close.join(", ")}.`]),
      ].join(" "),
    );
  }
  const file = rest.join("/");
  if (file === "") return skill.path;
  const folder = dirname(skill.path);
  const found = resolve(folder, file);
  if (!isIn(folder, found)) throw new Error(`${path} is not in the folder of that skill.`);
  return found;
}

/** The names most like one that was asked for, by the pairs of letters they share. */
function closest(asked: string, names: readonly string[]): string[] {
  const pairsOf = (name: string): Set<string> => {
    const text = name.toLowerCase();
    return new Set(Array.from({ length: text.length - 1 }, (_, at) => text.slice(at, at + 2)));
  };
  const pairs = [...pairsOf(asked)];
  return names
    .map((name) => {
      const others = pairsOf(name);
      const shared = pairs.filter((pair) => others.has(pair)).length;
      return { name, alike: (2 * shared) / (pairs.length + others.size) };
    })
    .filter(({ alike }) => alike >= 0.4)
    .sort((one, other) => other.alike - one.alike)
    .slice(0, 5)
    .map(({ name }) => name);
}
