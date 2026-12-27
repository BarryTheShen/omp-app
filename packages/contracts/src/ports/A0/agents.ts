import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort } from "../../core/envelope";
import { FolderPath, ThreadId } from "../../core/ids";
import { WorkThreadId, WorkThreadImageUpload } from "./work-threads";

/**
 * Agents: each gets jobs, and each job is one fresh chat with one Workbench thread. What the apps read is `z.object`: a
 * later version's field is left out by an app from before, instead of the whole list being refused.
 */

export const AGENT_NAME_MAX = 40;
export const AGENT_ABOUT_MAX = 120;
/** The job description: what it does, how, and what it must not. */
export const AGENT_BRIEF_MAX = 8_000;
export const AGENT_WAKES_MAX = 20;
/** What a wake says with each job it gives. */
export const AGENT_WAKE_TEXT_MAX = 2_000;
/** What one job says: a person's words, an issue's text, another chat's. */
export const AGENT_JOB_TEXT_MAX = 20_000;
/** The page of notes one job leaves for the next: one line, and all of them together. */
export const AGENT_NOTE_MAX = 500;
export const AGENT_NOTES_MAX = 4_000;
/** How many agents work at once, of all of them together, until the person sets it otherwise. */
export const AGENTS_AT_WORK = 3;
export const AGENTS_AT_WORK_MAX = 10;

/** An agent's name in commands, for other chats, and its folder's: made from the name it began with, and never changed. */
export const AgentId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/);
export type AgentId = z.infer<typeof AgentId>;

/** An id for a new agent of this name, other than the ones taken. */
export function agentIdOf(name: string, taken: readonly string[]): AgentId {
  const plain =
    name
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 28)
      .replace(/-+$/, "") || "agent";
  let id = plain;
  for (let at = 2; taken.includes(id); at += 1) id = `${plain}-${at}`;
  return AgentId.parse(id);
}

const wake = {
  id: z.string().min(1).max(64),
  on: z.boolean(),
  /** What the job says, before what happened; for a set time, all it says. */
  text: z.string().max(AGENT_WAKE_TEXT_MAX),
};
const GithubName = z.string().regex(/^[\w.-]{1,100}$/);

/** What gives an agent a job, beside the person, who always can. */
export const AgentWake = z.discriminatedUnion("kind", [
  /** On these days (0: Sunday) at this time of the person's own zone. */
  z.object({
    ...wake,
    kind: z.literal("time"),
    days: z.array(z.int().min(0).max(6)).min(1).max(7),
    at: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    zone: z.string().min(1).max(64),
  }),
  /** A program on the server's computer: `omp-app agent wake <agent> --from <name> "<text>"`. */
  z.object({ ...wake, kind: z.literal("program"), name: AgentId }),
  /** An issue one of these people opens in a GitHub repository, with this label if one is said. */
  z.object({
    ...wake,
    kind: z.literal("issue"),
    repo: z.string().regex(/^[\w.-]{1,100}\/[\w.-]{1,100}$/),
    by: z.array(GithubName).min(1).max(20),
    label: z.string().min(1).max(50).nullable(),
  }),
  /** Any other chat that hands it one (`thread_open` with `agent`). */
  z.object({ ...wake, kind: z.literal("chat") }),
]);
export type AgentWake = z.infer<typeof AgentWake>;
export type AgentWakeKind = AgentWake["kind"];

/** What an agent's chats may use, beside their own folder; what is not named here is not there for them. */
export const AgentCan = z.object({
  /** omp's tools, by name. */
  tools: z.array(z.string().min(1).max(64)).max(64),
  /** Folders and files it may read, and those it may change too: absolute paths on the server's computer. */
  reads: z.array(z.string().startsWith("/").max(1_024)).max(50),
  writes: z.array(z.string().startsWith("/").max(1_024)).max(50),
  /** Hosts on the network, beside the model's own; `*.example.com` takes all under it. */
  hosts: z.array(z.string().min(1).max(253)).max(100),
  /**
   * A git repository of the person's: each job works in a copy of its own, and its commits come back as a branch. Missing
   * in a save (an app from before this): as it was.
   */
  repo: z.string().startsWith("/").max(1_024).nullable().optional(),
});
export type AgentCan = z.infer<typeof AgentCan>;

export const Agent = z.object({
  id: AgentId,
  name: z.string().trim().min(1).max(AGENT_NAME_MAX),
  about: z.string().trim().max(AGENT_ABOUT_MAX),
  brief: z.string().max(AGENT_BRIEF_MAX),
  /** `provider/model`; null: what a new chat takes. */
  model: z.string().min(1).max(200).nullable(),
  /** Off: nothing wakes it; the jobs it has go on. */
  on: z.boolean(),
  wakes: z.array(AgentWake).max(AGENT_WAKES_MAX),
  can: AgentCan,
  /** May send a message to all agents and chats (`A0.broadcasts`). Missing in a save (an app from before this): as it was. */
  sends: z.boolean().optional(),
  /** Past it a job waits until the next day. */
  jobsADay: z.int().min(1).max(200),
  /** Dollars by the models' prices, of any seven days; past them no job begins and one at work gets no answer. Null: no end. */
  dollarsAWeek: z.number().positive().max(100_000).nullable(),
  createdAt: z.int().nonnegative(),
  updatedAt: z.int().nonnegative(),
});
export type Agent = z.infer<typeof Agent>;

/**
 * Waiting for its turn, working, waiting for the person's answer; done once its thread is closed. Failed: it could not
 * begin, or ended without closing its thread or asking. Stopped: by the person.
 */
export const AgentJobState = z.enum(["waiting", "working", "asks", "done", "failed", "stopped"]);
export type AgentJobState = z.infer<typeof AgentJobState>;

export const AgentJob = z.object({
  id: z.string().min(1).max(64),
  agent: AgentId,
  /** What gave it: a wake of the agent's (its id), or the person; `from`: the program, the issue's address, the chat's title. */
  why: z.object({
    kind: z.enum(["time", "program", "issue", "chat", "person"]),
    wake: z.string().max(64).nullable(),
    from: z.string().max(300).nullable(),
  }),
  title: z.string().min(1).max(200),
  state: AgentJobState,
  /** Its Workbench thread and its chat; null until it began. */
  thread: WorkThreadId.nullable(),
  chat: ThreadId.nullable(),
  createdAt: z.int().nonnegative(),
  startedAt: z.int().nonnegative().nullable(),
  endedAt: z.int().nonnegative().nullable(),
  /** Why it waits longer than for its turn, or why it failed. */
  problem: z.string().max(512).nullable(),
  /** What it used of the models so far, in dollars by their prices. */
  spent: z.number().nonnegative(),
});
export type AgentJob = z.infer<typeof AgentJob>;

/** What wakes an agent next: a time, or that something happens; null: nothing but the person. */
export const AgentNext = z.object({
  kind: z.enum(["time", "program", "issue", "chat"]),
  at: z.int().nonnegative().nullable(),
});
export type AgentNext = z.infer<typeof AgentNext>;

/** An agent as the chat list shows it: `jobs` are its open ones, those at work first, then the oldest. */
export const AgentRow = z.object({
  id: AgentId,
  name: z.string(),
  about: z.string(),
  on: z.boolean(),
  next: AgentNext.nullable(),
  jobs: z.array(AgentJob),
  /** What its jobs of the last seven days used, in dollars by the models' prices. */
  week: z.number().nonnegative(),
  /** The folder its chats start in: they stand under it in the chat list, not among those of a folder. */
  folder: FolderPath,
});
export type AgentRow = z.infer<typeof AgentRow>;

export const AgentsResult = z.object({
  agents: z.array(AgentRow),
  /** How many may work at once. */
  atWork: z.int().min(1).max(AGENTS_AT_WORK_MAX),
});
export type AgentsResult = z.infer<typeof AgentsResult>;

/** The agents (`AgentsResult`) kept current for the chat lists: a section of the status hub's scope `app`. */
export const AGENTS_SECTION = "agents";

/** A line one of its jobs left for the next: when it was written or changed last, and in which job's thread. */
export const AgentNote = z.object({
  id: z.string().min(1).max(16),
  text: z.string().min(1).max(AGENT_NOTE_MAX),
  at: z.number(),
  thread: WorkThreadId.nullable(),
});
export type AgentNote = z.infer<typeof AgentNote>;

/** All of one agent: `jobs` its last ones, newest first; `revision` goes with a save, which one from before it is refused. */
export const AgentPage = z.object({
  agent: Agent,
  revision: z.int().nonnegative(),
  notes: z.array(AgentNote),
  next: AgentNext.nullable(),
  jobs: z.array(AgentJob),
  week: z.number().nonnegative(),
  /** What wakes it but cannot just now, by the wake's id: GitHub that could not be asked. */
  problems: z.record(z.string(), z.string().max(300)),
  /** Whether its chats are walled in on this computer; why not, when they are not. */
  open: z.string().max(300).nullable(),
});
export type AgentPage = z.infer<typeof AgentPage>;

/** Where `omp-app agent wake <agent> --from <name> "<text>"` posts what a program on the server's computer says. */
export const AGENT_WAKE_PATH = "/agents/wake";

const Ref = z.strictObject({ id: AgentId });
const Done = z.null();

export const AgentsPort = definePort({
  name: "A0.agents",
  methods: {
    list: { args: z.strictObject({}), result: AgentsResult },
    read: { args: Ref, result: AgentPage },
    /** Makes an agent (`revision` null: refused when the id is taken by another) or changes it. */
    save: {
      args: z.strictObject({ agent: Agent, revision: z.int().nonnegative().nullable() }),
      result: AgentPage,
    },
    /** Takes an agent away: its open jobs stop, its folder is put aside, its threads and chats stay. */
    remove: { args: Ref, result: Done },
    /** Gives it a job, in the person's words. `call`: taken once, however often it is sent. */
    give: {
      args: z.strictObject({
        id: AgentId,
        text: z.string().trim().min(1).max(AGENT_JOB_TEXT_MAX),
        images: z.array(WorkThreadImageUpload).max(10).optional(),
        call: z.string().min(1).max(64),
      }),
      result: AgentJob,
    },
    /** Stops a job: one that waits never begins, one at work stops as Stop does, and its thread closes. */
    stopJob: { args: z.strictObject({ job: z.string().min(1).max(64) }), result: Done },
    setAtWork: {
      args: z.strictObject({ atWork: z.int().min(1).max(AGENTS_AT_WORK_MAX) }),
      result: Done,
    },
  },
  events: {
    /** An agent or a job changed: `agent` null when it is about all of them. */
    changed: { payload: z.object({ agent: AgentId.nullable(), at: z.number() }) },
  },
});
export type AgentsPort = typeof AgentsPort;
export type AgentsClient = PortClient<AgentsPort>;
export type AgentsHandlers<Context> = PortHandlers<AgentsPort, Context>;
