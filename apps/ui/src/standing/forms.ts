/**
 * What an agent's forms hold, what they say is missing, and what each change makes of the agent: for the web and the
 * iPhone app, no DOM. What is typed becomes the agent's own in one place, so both take and refuse the same.
 */
import {
  type Agent,
  type AgentId,
  AgentWake,
  type AgentWakeKind,
  agentIdOf,
  type UsableModel,
} from "@omp-app/contracts";
import { type TOOL_GROUPS, WAKE_KINDS, zoneHere } from "./words";

type Wakes = Agent["wakes"];
type Can = Agent["can"];

/** What a delete asks first, and what it does. */
export const deleteWords = (name: string): { readonly title: string; readonly text: string } => ({
  title: `Delete ${name}?`,
  text: "Nothing wakes it any more, and its open jobs stop. Its threads and chats stay, and its folder is put aside on the server's computer.",
});

/** What a new agent lacks; null: nothing. */
export function newAgentLacks(name: string, brief: string): string | null {
  if (name.trim() === "") return "Give it a name.";
  return brief.trim() === "" ? "Say what it does." : null;
}

/** The kinds of wake that can be added: another chat needs to be let in once only. */
export const kindsToAdd = (wakes: Wakes): typeof WAKE_KINDS =>
  WAKE_KINDS.filter(({ kind }) => kind !== "chat" || !wakes.some((wake) => wake.kind === "chat"));

export const WAKE_TITLES = Object.fromEntries(
  WAKE_KINDS.map(({ kind, label }) => [kind, label]),
) as Readonly<Record<AgentWakeKind, string>>;

/** What a job is told, by what gives it. */
export const WAKE_TEXT_LABELS: Readonly<Record<AgentWakeKind, string>> = {
  time: "What it does then",
  issue: "What it does with it (may stay empty)",
  program: "What it does with it (may stay empty)",
  chat: "What it is told first (may stay empty)",
};

export const WAKE_HINTS = {
  by: "GitHub names. Anybody can open an issue in a public repository, so only these count.",
  program: "A script on the server's computer wakes it with this command:",
  chat: "A chat hands it a job by its name; the answers go back to that chat's thread.",
} as const;

/** The form of one wake as it is typed: the fields of every kind, of which its own are read. */
export interface WakeTyped {
  readonly days: readonly number[];
  /** "09:00". */
  readonly at: string;
  readonly repo: string;
  /** GitHub names, by comma or space. */
  readonly by: string;
  readonly label: string;
  /** The program's. */
  readonly name: string;
  readonly text: string;
}

export function wakeTyped(wake?: AgentWake): WakeTyped {
  const time = wake?.kind === "time" ? wake : null;
  const issue = wake?.kind === "issue" ? wake : null;
  return {
    days: time?.days ?? [1, 2, 3, 4, 5],
    at: time?.at ?? "09:00",
    repo: issue?.repo ?? "",
    by: issue?.by.join(", ") ?? "",
    label: issue?.label ?? "",
    name: wake?.kind === "program" ? wake.name : "",
    text: wake?.text ?? "",
  };
}

/** The wake as the form says it, in place of `wake` when it changes one; or, in words, what is missing. */
export function wakeOf(
  kind: AgentWakeKind,
  typed: WakeTyped,
  wakes: Wakes,
  wake?: AgentWake,
): AgentWake | string {
  const own = {
    id: wake?.id ?? `w${Date.now().toString(36)}`,
    on: wake?.on ?? true,
    text: typed.text.trim(),
  };
  switch (kind) {
    case "time": {
      if (typed.days.length === 0) return "Pick at least one day.";
      if (own.text === "") return "Write what it does then.";
      const zone = wake?.kind === "time" ? wake.zone : zoneHere();
      return { ...own, kind, days: [...typed.days], at: typed.at, zone };
    }
    case "issue": {
      const people = typed.by.split(/[\s,]+/).flatMap((each) => {
        const plain = each.replace(/^@/, "");
        return plain === "" ? [] : [plain];
      });
      if (people.length === 0) return "Say whose issues count: anybody can open one.";
      const label = typed.label.trim();
      const read = AgentWake.safeParse({
        ...own,
        kind,
        repo: typed.repo.trim().replace(/^https?:\/\/github\.com\//, ""),
        by: people,
        label: label === "" ? null : label,
      });
      return read.success ? read.data : "Write the repository as owner/name.";
    }
    case "program": {
      if (typed.name.trim() === "") return "Give the program a name.";
      const name = agentIdOf(typed.name, []);
      const taken = wakes.some(
        (each) => each.kind === "program" && each.name === name && each.id !== own.id,
      );
      return taken ? `${name} wakes it already.` : { ...own, kind, name };
    }
    case "chat":
      return { ...own, kind };
  }
}

/** The command a program wakes it with, by the name typed so far. */
export const wakeCommand = (id: AgentId, name: string): string =>
  `omp-app agent wake ${id} --from ${name.trim() === "" ? "<name>" : agentIdOf(name, [])} "what happened"`;

/** The wakes with this one in its place, or after them all when it is new. */
export const withWake = (wakes: Wakes, next: AgentWake): Wakes =>
  wakes.some(({ id }) => id === next.id)
    ? wakes.map((each) => (each.id === next.id ? next : each))
    : [...wakes, next];

export function withTools(can: Can, group: (typeof TOOL_GROUPS)[number], on: boolean): Can {
  const rest = can.tools.filter((tool) => !group.tools.includes(tool));
  return { ...can, tools: on ? [...rest, ...group.tools] : rest };
}

/** The folders it may use beside its own, by name. */
export const foldersOf = (
  can: Can,
): readonly { readonly folder: string; readonly changes: boolean }[] =>
  [
    ...can.reads.map((folder) => ({ folder, changes: false })),
    ...can.writes.map((folder) => ({ folder, changes: true })),
  ].sort((a, b) => a.folder.localeCompare(b.folder));

/** `as`: what it may do in the folder from now on; null: nothing. */
export function withFolder(can: Can, folder: string, as: "reads" | "writes" | null): Can {
  const reads = can.reads.filter((each) => each !== folder);
  const writes = can.writes.filter((each) => each !== folder);
  return {
    ...can,
    reads: as === "reads" ? [...reads, folder] : reads,
    writes: as === "writes" ? [...writes, folder] : writes,
  };
}

/** A site's name, `*.name` for all under it, or `*` for every one. */
const SITE = /^(?:\*|(?:\*\.)?(?:[a-z0-9-]+\.)*[a-z0-9-]+(?::\d+)?)$/;
export const SITE_REFUSED = "Write a site as example.com.";

/** The site that was typed, a pasted address as its site; null: it is none. */
export function siteOf(typed: string): string | null {
  const name = typed
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  return SITE.test(name) ? name : null;
}

/** The agent's numbers, each with its field's words and what it may be. */
export const LIMITS = {
  jobsADay: {
    label: "Jobs a day, at most",
    hint: "Further ones wait until the next day.",
    min: 1,
    max: 200,
  },
  dollarsAWeek: {
    label: "Dollars in seven days, at most",
    hint: "By the models' prices. Past it no job begins, and one at work gets no answer. Empty: no end.",
    min: 0.01,
    max: 100_000,
  },
} as const;
export type Limit = keyof typeof LIMITS;

/** What the typed number makes of the agent; or, in words, why it is not taken. */
export function limitOf(limit: Limit, typed: string): ((agent: Agent) => Agent) | string {
  const { min, max } = LIMITS[limit];
  const said = typed.trim();
  const next = said === "" ? null : Number(said);
  const refused = `Write a number from ${min} to ${max}.`;
  if (next !== null && !(next >= min && next <= max)) return refused;
  if (limit === "dollarsAWeek") return (agent) => ({ ...agent, dollarsAWeek: next });
  return next === null ? refused : (agent) => ({ ...agent, jobsADay: Math.round(next) });
}

/** The models to choose from; null: what a new chat takes. The agent's own stands there also while the list is read. */
export function modelsToChoose(
  models: readonly UsableModel[],
  chosen: string | null,
): readonly { readonly value: string | null; readonly label: string }[] {
  const listed = models.map((model) => ({
    value: `${model.provider}/${model.modelId}`,
    label: `${model.name === "" ? model.modelId : model.name} · ${model.provider}`,
  }));
  return [
    { value: null, label: "As a new chat takes it" },
    ...(chosen === null || listed.some(({ value }) => value === chosen)
      ? []
      : [{ value: chosen, label: chosen }]),
    ...listed,
  ];
}
