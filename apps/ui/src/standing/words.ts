/**
 * What an agent's row, its page and its forms say, on the web and in the iPhone app: no DOM. (`agents/` holds a chat's
 * own helpers; these are the agents that stand in the chat list.)
 */
import {
  type Agent,
  type AgentJob,
  type AgentNext,
  type AgentNote,
  type AgentRow,
  type AgentWake,
  type AgentWakeKind,
  agentIdOf,
  type FolderPath,
  type ThreadId,
} from "@omp-app/contracts";
import { moment, TIME } from "../panels/workbench/etas";

/** A row's mark: it asks, it works, its jobs only wait, it is off, or nothing is open. */
export type AgentMark = "asks" | "working" | "waiting" | "off" | null;

export function markOf({ on, jobs }: Pick<AgentRow, "on" | "jobs">): AgentMark {
  for (const state of ["asks", "working", "waiting"] as const)
    if (jobs.some((job) => job.state === state)) return state;
  return on ? null : "off";
}

/** What an agent does now, or what wakes it next: the line under its name. The jobs' own rows say which they are. */
export function rowLine(agent: Pick<AgentRow, "on" | "jobs" | "next">, now: number): string {
  const said = (state: AgentJob["state"], one: string, many: string): readonly string[] => {
    const count = agent.jobs.filter((job) => job.state === state).length;
    return count === 0 ? [] : [count === 1 ? one : `${count} ${many}`];
  };
  const doing = [
    ...said("asks", "Asks you", "ask you"),
    ...said("working", "Working", "at work"),
    ...said("waiting", "1 job waits", "jobs wait"),
  ];
  if (doing.length > 0) return doing.join(" · ");
  return agent.on ? nextWords(agent.next, now) : "Off";
}

/** What an agent used of the models in the last seven days, at its row's end: whole dollars from ten on; null: no cent. */
export function weekWords({ week }: Pick<AgentRow, "week">): string | null {
  if (week < 0.005) return null;
  return `$${week < 9.995 ? week.toFixed(2) : Math.round(week).toLocaleString("en-US")}`;
}

/** An agent's row as a screen reader says it. */
export function rowLabel(
  agent: Pick<AgentRow, "name" | "on" | "jobs" | "next" | "week">,
  now: number,
): string {
  const used = weekWords(agent);
  const line = `${agent.name}, ${rowLine(agent, now)}`;
  return used === null ? line : `${line}, ${used} in seven days`;
}

/** How many of its open jobs' chats stand under an agent in the chat list. */
const JOBS_SHOWN = 3;

/** The chat of an agent's open job, as it stands under its agent. */
export interface JobChat {
  readonly chat: ThreadId;
  readonly folder: FolderPath;
  readonly title: string;
  readonly mark: "asks" | "working";
  readonly label: string;
}

export const chatsUnder = ({
  jobs,
  folder,
}: Pick<AgentRow, "jobs" | "folder">): readonly JobChat[] =>
  jobs
    .flatMap(({ chat, title, state }): readonly JobChat[] => {
      if (chat === null) return [];
      const asks = state === "asks";
      const label = `${title}, ${asks ? "asks you" : "running"}`;
      return [{ chat, folder, title, mark: asks ? "asks" : "working", label }];
    })
    .slice(0, JOBS_SHOWN);

/** Whether an agent's name or an open job of its holds a search's words, given in lower case; an empty search is in all. */
export const agentHolds = (
  { name, jobs }: Pick<AgentRow, "name" | "jobs">,
  words: string,
): boolean =>
  [name, ...jobs.map(({ title }) => title)].some((each) => each.toLowerCase().includes(words));

export function nextWords(next: AgentNext | null, now: number): string {
  switch (next?.kind) {
    case "time":
      return next.at === null ? "At a set time" : `Next: ${moment(next.at, now)}`;
    case "issue":
      return "At the next new issue";
    case "program":
      return "When a program wakes it";
    case "chat":
      return "When another chat wakes it";
    default:
      return "When you give it a job";
  }
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
/** The days in the order a week is read, Monday first: each with its number (0: Sunday). */
export const WEEK = [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, name: DAYS[day] ?? "" }));

export function daysWords(days: readonly number[]): string {
  const on = WEEK.filter(({ day }) => days.includes(day));
  const has = (...these: readonly number[]): boolean =>
    on.length === these.length && these.every((day) => days.includes(day));
  if (on.length === 7) return "Every day";
  if (has(1, 2, 3, 4, 5)) return "Weekdays";
  if (has(6, 0)) return "Weekends";
  return on.map(({ name }) => name).join(", ");
}

/** "09:00" as the reader's clock says it. */
export function clockWords(at: string): string {
  const [hour = 0, minute = 0] = at.split(":").map(Number);
  return TIME.format(new Date(2_000, 0, 1, hour, minute));
}

/** The reader's own time zone. */
export const zoneHere = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const cityOf = (zone: string): string => (zone.split("/").at(-1) ?? zone).replaceAll("_", " ");

/** What wakes it, in words: "Weekdays at 9:00 AM", "A new issue in owner/repo from owner". */
export function wakeWords(wake: AgentWake, here = zoneHere()): string {
  switch (wake.kind) {
    case "time": {
      const zone = wake.zone === here ? "" : `, ${cityOf(wake.zone)} time`;
      return `${daysWords(wake.days)} at ${clockWords(wake.at)}${zone}`;
    }
    case "issue": {
      const label = wake.label === null ? "" : ` with the label ${wake.label}`;
      return `A new issue in ${wake.repo} from ${wake.by.join(", ")}${label}`;
    }
    case "program":
      return `The program ${wake.name}`;
    case "chat":
      return "Another chat";
  }
}

/** The kinds of wake to add, in the order the menu offers them. */
export const WAKE_KINDS: readonly { readonly kind: AgentWakeKind; readonly label: string }[] = [
  { kind: "time", label: "At a set time" },
  { kind: "issue", label: "A new GitHub issue" },
  { kind: "program", label: "A program on this computer" },
  { kind: "chat", label: "Another chat" },
];

/** How long something has gone on: "less than a minute", "4 min", "2 h 10 min". */
export function spanWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest === 0 ? "" : ` ${rest} min`}`;
}

/** Whether a job is still open: it waits, works or asks. */
export const isOpen = ({ state }: Pick<AgentJob, "state">): boolean =>
  state === "waiting" || state === "working" || state === "asks";

/** A page's jobs: the open ones first, then the others, each part as the server lists it (the newest first). */
export const jobsInOrder = (jobs: readonly AgentJob[]): readonly AgentJob[] => [
  ...jobs.filter(isOpen),
  ...jobs.filter((job) => !isOpen(job)),
];

/** How a job stands. */
export function stateWords(job: AgentJob, now: number): string {
  const ended = job.endedAt === null ? "" : ` ${moment(job.endedAt, now)}`;
  switch (job.state) {
    case "waiting":
      return job.problem ?? "Waits for its turn";
    case "working":
      return `Working for ${spanWords(now - (job.startedAt ?? now))}`;
    case "asks":
      return "Asks you";
    case "done":
      return `Done${ended}`;
    case "stopped":
      return `Stopped${ended}`;
    case "failed":
      return job.problem === null ? `Failed${ended}` : `Failed: ${job.problem}`;
  }
}

/** What gave a job. */
export function whyWords({ why }: Pick<AgentJob, "why">): string {
  switch (why.kind) {
    case "person":
      return "from you";
    case "time":
      return "at its set time";
    case "issue":
      return why.from === null ? "from an issue" : `from issue ${why.from}`;
    case "program":
      return why.from === null ? "from a program" : `from the program ${why.from}`;
    case "chat":
      return why.from === null ? "from another chat" : `from “${why.from}”`;
  }
}

/** The job that left a note, while the page still lists it. */
export const jobOf = (
  { thread }: Pick<AgentNote, "thread">,
  jobs: readonly AgentJob[],
): AgentJob | undefined =>
  thread === null ? undefined : jobs.find((job) => job.thread === thread);

/** The line under a note: when it was written, and by which job. */
export const noteWords = (
  { at }: Pick<AgentNote, "at">,
  job: AgentJob | undefined,
  now: number,
): string => `Noted ${moment(at, now)}${job === undefined ? "" : ` · ${job.title}`}`;

/**
 * omp's tools as an agent's page offers them, by what they let it do. A tool of an agent's that is in none of them keeps
 * its name on the page.
 */
export const TOOL_GROUPS: readonly {
  readonly label: string;
  readonly hint: string;
  readonly tools: readonly string[];
}[] = [
  {
    label: "Read and search files",
    hint: "In its own folder and the folders below",
    tools: ["read", "grep", "glob"],
  },
  {
    label: "Change files",
    hint: "In its own folder and the folders below that it may change",
    tools: ["edit", "write"],
  },
  {
    label: "Run commands",
    hint: "With what it may read, change and reach here",
    tools: ["bash", "wait"],
  },
  { label: "Search the web", hint: "A page it opens needs its site below", tools: ["web_search"] },
  { label: "Start helpers of its own", hint: "They may use what it may", tools: ["task"] },
  {
    label: "Your to-do list",
    hint: "Reads it, adds to it and ticks things off",
    tools: ["shared_todos"],
  },
];

/** The repository whose copy each job works in (`can.repo`), as the page and the choice of one say it. */
export const REPO = {
  title: "A repository it works on",
  about:
    "Each job works in a copy of its own, made from the last commit there. What it commits comes back as a branch, and your files stay as they are.",
  add: "Choose a repository",
  other: "Choose another",
} as const;

/** The tools an agent has beside those of the groups. */
export const otherTools = (tools: readonly string[]): readonly string[] =>
  tools.filter((tool) => !TOOL_GROUPS.some((group) => group.tools.includes(tool)));

/** An agent as it is made: enough to do a job in its own folder and to write its notes, and nothing beyond it. */
export function newAgent(
  name: string,
  brief: string,
  taken: readonly string[],
  now: number,
): Agent {
  return {
    id: agentIdOf(name, taken),
    name: name.trim(),
    about: "",
    brief: brief.trim(),
    model: null,
    on: true,
    wakes: [],
    can: {
      tools: TOOL_GROUPS.slice(0, 3).flatMap(({ tools }) => tools),
      reads: [],
      writes: [],
      hosts: [],
    },
    jobsADay: 8,
    dollarsAWeek: 200,
    createdAt: now,
    updatedAt: now,
  };
}
