/**
 * The kinds of helpers a person wrote for their chats, as omp reads them, for a harness that is not omp: a file each
 * (`agents/<name>.md`), whose head says what a helper of the kind has, and whose text is its instructions. They are given as
 * data, with omp's names for the tools; each harness puts them to its own. Read as the chat starts, as its instructions are.
 *
 * What a file says that cannot be read gives a helper less, never more: a list that is there but empty or no list at all is
 * a list of nothing.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Head, namesIn, parted, sharedFolders, textIn, upFrom } from "./instructions";
import { isGroup, type PersonsFolders, readSettings, settingOf } from "./persons-settings";

export interface HelperKind {
  readonly name: string;
  /** What it is for: the chat's agent chooses by this. */
  readonly description: string;
  readonly source: "project" | "user";
  /** By preference, as omp names them: `provider/model`, some with a thinking level at the end (`:high`). */
  readonly models: readonly string[];
  /** For a model that is named without one. */
  readonly thinkingLevel?: string;
  /** The tools it has, by omp's names; left out: all that a helper has. */
  readonly tools?: readonly string[];
  /** The skills it has, by names with `*` in them; left out: the chat's. */
  readonly skills?: readonly string[];
  /** The MCP servers it has, by name; left out: the chat's. */
  readonly servers?: readonly string[];
  readonly instructions: string;
}

/** Those a chat may start, by name. The project's stand before the person's own, and what is turned off is left out. */
export function readKinds(folders: PersonsFolders): HelperKind[] {
  const settings = readSettings(folders);
  const off = listOf(settingOf(settings, "task.disabledAgents"));
  const models = settingOf(settings, "task.agentModelOverrides");
  const project = projectsKinds(folders);
  const found = new Map<string, HelperKind>();
  for (const kind of [
    ...(project === undefined ? [] : kindsIn(project, "project")),
    ...kindsIn(join(folders.own, "agents"), "user"),
  ])
    if (!found.has(kind.name) && !off.includes(kind.name)) {
      const chosen = listOf(isGroup(models) ? models[kind.name] : undefined);
      found.set(kind.name, chosen.length === 0 ? kind : { ...kind, models: chosen });
    }
  return [...found.values()].sort((one, other) => (one.name < other.name ? -1 : 1));
}

/** The nearest folder of kinds, from the chat's up: also above a repository, as for a folder of several projects. */
function projectsKinds({ folder }: PersonsFolders): string | undefined {
  for (const each of upFrom(folder)) {
    if (sharedFolders().has(each)) return undefined;
    const kinds = join(each, ".omp", "agents");
    if (existsSync(kinds)) return kinds;
  }
  return undefined;
}

const kindsIn = (folder: string, source: HelperKind["source"]): HelperKind[] =>
  namesIn(folder)
    .filter((name) => name.endsWith(".md"))
    .sort((one, other) => one.localeCompare(other))
    .flatMap((name) => kindOf(textIn(join(folder, name)) ?? "", source) ?? []);

function kindOf(text: string, source: HelperKind["source"]): HelperKind | undefined {
  const { head, body } = parted(text);
  const { name, description, model } = head;
  if (typeof name !== "string" || typeof description !== "string") return undefined;
  // omp has these two names for the chat itself and for a helper without a kind.
  if (name === "" || description === "" || /^\s*(?:main|sub)\s*$/i.test(name)) return undefined;
  const thinkingLevel = head.thinkingLevel ?? head["thinking-level"] ?? head.thinking;
  const servers = serversIn(head);
  return {
    name,
    description,
    source,
    models: listOf(model),
    ...(typeof thinkingLevel === "string" ? { thinkingLevel } : {}),
    ...("tools" in head ? { tools: listOf(head.tools) } : {}),
    ...("skills" in head ? { skills: listOf(head.skills) } : {}),
    ...(servers === undefined ? {} : { servers }),
    instructions: body,
  };
}

/** The servers a head names: `none` for none; undefined where it says nothing of them, or says all. */
function serversIn(head: Head): readonly string[] | undefined {
  if (!("mcp" in head)) return undefined;
  const said = typeof head.mcp === "string" ? head.mcp.trim() : head.mcp;
  if (said === true || said === "*" || said === "true") return undefined;
  return said === "none" || said === "false" ? [] : listOf(said);
}

/** Several in a list or between commas; none for anything else. */
const listOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [])
    .flatMap((each) => (typeof each === "string" ? each.trim() : []))
    .filter((each) => each !== "");

/** Whether `name` is among these, in which `*` stands for anything; where there are none to be among, it is. */
export const isAmong = (name: string, patterns: readonly string[] | undefined): boolean =>
  patterns === undefined || patterns.some((pattern) => new Bun.Glob(pattern).match(name));
