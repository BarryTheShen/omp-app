import { join } from "node:path";
import {
  AGENT_JOB_TEXT_MAX,
  type Agent,
  type AgentId,
  type AgentJob,
  type AgentPage,
  AgentsPort,
  type AgentsResult,
  AppFailure,
  FolderPath,
  type StreamKey,
  streamKey,
  type ThreadId,
  type WorkThreadAuthor,
  type WorkThreadEntry,
  type WorkThreadId,
  type WorkThreadImageUpload,
  type WorkThreadKind,
  type WorkThreadState,
  type WorkThreadSummary,
  withAppNotice,
} from "@omp-app/contracts";
import type { ChatHostImage, ToolCallAnswer } from "@omp-app/contracts/chat-host";
import { z } from "zod";
import type { Found, Quotes } from "../authority/quotes";
import { refuseOthers } from "../authority/your-yes";
import type { JobReads } from "../broadcasts/runtime";
import type { Logger } from "../logging/logger";
import { readKept, readKeptList, writeKept } from "../modules/A1/fs";
import type { TaskDelivery } from "../ports/A0/tasks";
import { messageNotice } from "../ports/A0/work-threads";
import type { JobNews } from "../push/triggers";
import type { PortHandlerContext, PortRegistration } from "../registry/ports";
import { WorkThreadRefused, type WorkThreadStore } from "../threads/store";
import { titled } from "../threads/words";
import { Alarms } from "./alarms";
import { WorkCopies, type WorkCopy } from "./copies";
import { AGENTS_UP_TO_PERCENT, CHATS_ARE_HELD } from "./held-back";
import { type AskGithub, IssueWatch, KeptIssues } from "./issues";
import { AgentJobs, JOBS_TICK_MS, JobMustWait, KeptJob } from "./jobs";
import { nextWake } from "./next-wake";
import { answerNotesCall, refusal } from "./notes";
import { AgentRefused } from "./refused";
import { type Disk, DiskRoom } from "./room";
import type { AgentStore } from "./store";
import {
  addedTo,
  asideWords,
  hasItGoOn,
  isPersonsMessage,
  JOB_NOTICE_SOURCE,
  type JobStart,
  jobNews,
  jobWords,
  paragraphs,
  quoted,
  timeIn,
  titleOf,
} from "./words";

const PERSON: WorkThreadAuthor = { kind: "person" };
const APP: WorkThreadAuthor = { kind: "app" };
/** The jobs a page of an agent lists. */
const JOBS_ON_PAGE = 50;
const NAME_MAX = 120;
/** How much of a comment goes into a job's thread. */
const COMMENT_MAX = 8_000;

const KeptClock = z.object({ lookedUntil: z.number() });

/** What `omp-app agent wake` sends (`AGENT_WAKE_PATH`). */
const WakeCall = z.object({
  agent: z.string().trim().min(1).max(64),
  from: z.string().trim().min(1).max(64),
  text: z.string().trim().min(1).max(1_000_000),
});

/** The chats an agent's jobs run in, as the server runs them. */
export interface AgentChats {
  /** Starts a new chat in a folder with its first words. */
  readonly start: (
    folder: FolderPath,
    text: string,
    images: readonly ChatHostImage[],
  ) => Promise<TaskDelivery>;
  /** Whether a chat is one of this agent's. */
  readonly isOf: (chat: ThreadId, agent: AgentId) => boolean;
  /** Says something to a chat, now or once it is free. */
  readonly tell: (chat: ThreadId, text: string) => Promise<void>;
  readonly name: (chat: ThreadId, name: string) => Promise<void>;
  /** Whether a chat has nothing left to do: no turn, command, helper or background job. */
  readonly settled: (chat: ThreadId) => Promise<boolean>;
  /** The hosts a chat's programs asked for and may not reach. */
  readonly refused: (chat: ThreadId) => Promise<readonly string[]>;
  /** omp's folder of an agent's chats, which they write. */
  readonly folderOf: (agent: AgentId) => string;
  /** The folder for sockets a chat has to itself, in the computer's memory; null: none. */
  readonly socketsOf: (chat: ThreadId) => string | null;
  /** Pauses a chat once its provider's 5-hour window is this full. */
  readonly pauseAt: (chat: ThreadId, percent: number) => Promise<void>;
  /** Ends a chat's turn, as Stop does, and what it left running when nobody looks at it; what waits for it goes. */
  readonly stop: (chat: ThreadId) => Promise<void>;
  /** Ends a chat's omp when nobody looks at it and it has settled (`stopped`: or not); whether it has ended. */
  readonly leave: (chat: ThreadId, stopped: boolean) => Promise<boolean>;
  readonly onTurnEnd: (listener: (chat: ThreadId) => void) => () => void;
}

export interface AgentsContext {
  readonly store: AgentStore;
  readonly threads: WorkThreadStore;
  readonly chats: AgentChats;
  /** Why no job of this agent may begin now (its provider's limit); null: it may. */
  readonly heldBack: (agent: Agent) => Promise<string | null>;
  /** Why agents' chats are not walled in on this computer; null when they are. */
  readonly open: string | null;
  /** Whether what comes over this connection is the user's own word (`authority/seal.ts`): only they change an agent. */
  readonly counts: (connectionId: string) => boolean;
  /** Which entries of a thread are the user's own word (`authority/said.ts`), told of each that a call posts. */
  readonly said: {
    readonly posted: (thread: WorkThreadId, entry: WorkThreadEntry, connectionId: string) => void;
    readonly holds: (thread: WorkThreadId, entry: WorkThreadEntry) => Promise<boolean>;
  };
  /** The user's own words under what a chat wrote in a thread. */
  readonly quotes: Pick<Quotes, "keep" | "of">;
  /** The messages to all agents that a job of this one's reads as it begins (`broadcasts/runtime.ts`). */
  readonly toAll: (agent: AgentId) => JobReads;
  /** The disk a folder is on; the computer's own when not given (tests). */
  readonly disk?: (folder: string) => Promise<Disk>;
  readonly github: AskGithub;
  /** Publishes an event into the replay hub. */
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
  readonly now?: () => number;
  readonly logger?: Logger;
}

/** A job another chat hands to an agent: the thread it opens for it, in its own name. */
export interface HandedJob {
  readonly title: string;
  readonly kind: WorkThreadKind;
  readonly text: string;
  readonly tags?: readonly string[];
  readonly by: WorkThreadAuthor;
  /** The chat as a sentence names it. */
  readonly from: string;
  /** The user's own words it quotes, which the app looked up. */
  readonly quotes?: Found | null;
  /** The tool call: the same one asked again gives the job it gave. */
  readonly call?: string;
}

export interface AgentsRuntime {
  readonly registration: PortRegistration;
  /** The agents as the chat lists show them. */
  readonly list: () => AgentsResult;
  readonly jobs: AgentJobs;
  /** Each time a job is in another state than before. */
  readonly onJob: (listener: () => void) => () => void;
  /** What a job came to that the person should hear of while they look elsewhere. */
  readonly onNews: (listener: (news: JobNews) => void) => () => void;
  /** Takes up the kept jobs and the clock: once the chats of the server before are taken over. */
  readonly start: () => Promise<void>;
  readonly close: () => void;
  /** Whether a thread is a job's whose chat has not started: what is written there waits for it. */
  readonly waitsForChat: (thread: WorkThreadId) => boolean;
  /** The agents that take jobs from other chats. */
  readonly taking: () => readonly Agent[];
  /** A program's word (`omp-app agent wake`); refuses, with why, what does not wake the agent. */
  readonly wake: (args: unknown) => Promise<{ readonly job: AgentJob }>;
  /** Another chat's job for an agent; refuses, with why, one that takes none. */
  readonly hand: (agent: string, given: HandedJob) => Promise<AgentJob>;
  /** A chat's `agent_notes` call; `id` names it, the same when the chat's host asks it again of the next server. */
  readonly notesCall: (
    chat: { readonly threadId: ThreadId; readonly folder: FolderPath | null },
    call: unknown,
    id: string,
  ) => Promise<ToolCallAnswer>;
}

/** What cannot be done reaches whoever asked in its own words, not as a server fault. */
async function refusedAsArgs<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AgentRefused || error instanceof WorkThreadRefused)
      throw new AppFailure({ code: "invalid_args", message: error.message, retryable: false });
    throw error;
  }
}

const notThere = (message: string): AppFailure =>
  new AppFailure({ code: "not_found", message, retryable: false });

/**
 * The agents at work: what wakes them gives them jobs, each job is a Workbench thread and a fresh chat in the agent's own
 * folder, and the apps read and change them through `A0.agents`.
 */
export function createAgentsRuntime(context: AgentsContext): AgentsRuntime {
  const { store, threads, chats, said, logger } = context;
  const now = context.now ?? Date.now;
  const changed = streamKey(AgentsPort.name, "changed");
  const tellApps = (agent: AgentId | null): void => {
    context.publish(changed, { agent, at: now() });
  };
  const jobsFile = join(store.folder, "jobs.json");
  const clockFile = join(store.folder, "clock.json");
  const issuesFile = join(store.folder, "issues.json");

  /** The pictures the person put into a job's thread: its chat cannot reach their files. */
  const picturesOf = async (thread: WorkThreadId): Promise<ChatHostImage[]> => {
    const names = (threads.read(thread)?.entries ?? []).flatMap((entry) =>
      entry.type === "created" || isPersonsMessage(entry) ? (entry.images ?? []) : [],
    );
    const read = await Promise.all(names.map(({ name }) => threads.image(thread, name)));
    return read.flatMap((image) => (image === null ? [] : [{ type: "image" as const, ...image }]));
  };

  const copies = new WorkCopies({
    folderOf: (agent) => store.folderOf(agent),
    walled: context.open === null,
  });

  /** The chats that are being started, by their jobs' threads: each is at work before its job has it. */
  const starting = new Map<WorkThreadId, ThreadId>();

  /** Starts a job's chat, in a work copy of its own where its agent has a repository. */
  const startChat = async (agent: Agent, job: KeptJob, thread: WorkThreadId): Promise<ThreadId> => {
    // The server ended between the chat's start and its note here: the thread names the chat already.
    const there = threads.read(thread)?.summary.owner ?? null;
    if (there !== null) return there;
    const copy = await copies.make(agent, job);
    try {
      return await startIn(agent, job, thread, copy);
    } catch (error) {
      await copies.drop(job).catch((left: unknown) => {
        logger?.warn("agents.copy_left", { job: job.id, error: String(left) });
      });
      throw error;
    } finally {
      starting.delete(thread);
    }
  };

  /** What entries add to a job whose chat has not started, each under whose it is. */
  const addedIn = async (
    thread: WorkThreadId,
    entries: readonly WorkThreadEntry[],
  ): Promise<string[]> => {
    const quotes = await context.quotes.of(thread);
    const added = await Promise.all(
      entries.map(async (entry) =>
        addedTo(
          entry,
          !isPersonsMessage(entry) || (await said.holds(thread, entry)),
          quotes[entry.id] ?? [],
        ),
      ),
    );
    return added.filter((each) => each !== null);
  };

  const startIn = async (
    agent: Agent,
    job: KeptJob,
    thread: WorkThreadId,
    copy: WorkCopy | null,
  ): Promise<ThreadId> => {
    const before = threads.read(thread);
    if (before === null) throw new Error("Its thread is gone.");
    if (before.summary.owner !== null) return before.summary.owner;
    const [first, ...later] = before.entries;
    const quotes = await context.quotes.of(thread);
    const start: Omit<JobStart, "toAll"> = {
      thread,
      theirs: first === undefined || job.why.kind !== "person" || (await said.holds(thread, first)),
      quotes: quotes[first?.id ?? ""] ?? [],
      added: await addedIn(thread, later),
      notes: await store.notesOf(agent.id).lines(),
      copy,
    };
    const pictures = await picturesOf(thread);
    const source = job.why.kind === "person" ? "thread" : JOB_NOTICE_SOURCE;
    const toAll = context.toAll(agent.id);
    let delivery: TaskDelivery | undefined;
    try {
      const words = jobWords(agent, job, { ...start, toAll: toAll.texts });
      const home = FolderPath.parse(store.homeOf(agent.id));
      delivery = await chats.start(home, withAppNotice(source, words), pictures);
    } finally {
      toAll.end(delivery?.outcome === "sent" ? delivery.threadId : null);
    }
    if (delivery.outcome === "shut" || delivery.outcome === "gone")
      throw new Error(delivery.problem);
    if (delivery.outcome !== "sent")
      throw new JobMustWait(
        delivery.outcome === "held" ? CHATS_ARE_HELD : "Its chat could not take it yet.",
      );
    const chat = delivery.threadId;
    starting.set(thread, chat);
    // Given to another chat meanwhile: it stays that one's, and this chat is stopped as it comes.
    if ((threads.read(thread)?.summary.owner ?? null) !== null) return chat;
    await threads.post(thread, { type: "owner", owner: chat }, APP);
    // What was written there while the chat started, up to the last of it: nobody else passes the person's words on until
    // it has, nor another chat's from before the thread was this one's.
    let its = false;
    for (let at = before.entries.length; ; at += 1) {
      const { summary, entries } = threads.read(thread) ?? before;
      const entry = entries[at];
      if (entry === undefined) break;
      its ||= entry.type === "owner";
      if (!isPersonsMessage(entry)) {
        for (const added of its ? [] : await addedIn(thread, [entry]))
          await chats.tell(chat, withAppNotice(JOB_NOTICE_SOURCE, `In thread ${thread}. ${added}`));
        continue;
      }
      const pictures = await Promise.all(
        (entry.images ?? []).map(({ name }) =>
          store.pictureFor(agent.id, threads.imagePath(thread, name)),
        ),
      );
      const theirs = await said.holds(thread, entry);
      const notice = messageNotice(summary, entry.text, pictures, theirs);
      await chats.tell(chat, withAppNotice("thread", notice));
    }
    void Promise.all([
      chats.name(chat, `${agent.name}: ${job.title}`.slice(0, NAME_MAX)),
      chats.pauseAt(chat, AGENTS_UP_TO_PERCENT),
    ]).catch((error: unknown) =>
      logger?.warn("agents.chat_not_set_up", { chat, error: String(error) }),
    );
    return chat;
  };

  /** Tags a thread with its agent: Workbench finds an agent's jobs by it. */
  const tag = async (thread: WorkThreadSummary, agent: Agent, more: readonly string[] = []) => {
    const has = thread.tags ?? [];
    const tags = [...new Set([...has, ...more, agent.id])];
    if (tags.length > has.length) await threads.post(thread.id, { type: "tags", tags }, APP);
  };

  const room = new DiskRoom({
    folder: store.folder,
    now,
    ...(context.disk === undefined ? {} : { disk: context.disk }),
  });

  const heard = new Set<(job: AgentJob) => void>();
  const onJob = (listener: (job: AgentJob) => void): (() => void) => {
    heard.add(listener);
    return () => void heard.delete(listener);
  };
  /** The question each job told of last: told once, however often its chat works on before the answer. */
  const asked = new Map<string, string>();
  const newsOf = (job: AgentJob): JobNews | null => {
    const waits = job.thread === null ? [] : threads.unansweredOf(job.thread);
    const says = jobNews(
      job,
      waits.map(({ question }) => question.question),
    );
    if (says === null) return null;
    if (job.state === "asks") {
      const first = waits.map(({ ask, question }) => `${ask} ${question.id}`)[0] ?? "";
      if (asked.get(job.id) === first) return null;
      asked.set(job.id, first);
    } else asked.delete(job.id);
    return {
      title: `${store.get(job.agent)?.name ?? job.agent}: ${job.title}`,
      says,
      chat: job.chat,
      done: job.state === "done",
      still: () => jobs.is(job.id, job.state),
    };
  };

  /** Says something in a job's thread, as the app; `state`: and closes it, or opens it again. */
  const post = async (id: WorkThreadId, text: string, state?: WorkThreadState): Promise<void> => {
    const { summary } = await threads.post(id, { type: "update", text }, APP);
    if (state !== undefined && summary.state !== state)
      await threads.post(id, { type: "state", state }, APP);
    // The chat that gave the job hears its agent's words by itself, but not the app's.
    const first = threads.read(id)?.entries[0]?.by;
    if (first?.kind === "chat")
      await chats.tell(
        first.threadId,
        withAppNotice(JOB_NOTICE_SOURCE, `Thread ${id} ${titled(summary.title)}: ${text}`),
      );
  };

  const jobs = new AgentJobs({
    now,
    load: async () => {
      const { entries, damaged } = await readKeptList(
        jobsFile,
        "jobs",
        (each) => KeptJob.safeParse(each).data,
      );
      if (damaged) logger?.warn("agents.jobs_damaged", { path: jobsFile });
      return entries;
    },
    save: (kept) => writeKept(jobsFile, { jobs: kept }),
    agent: (id) => store.get(id),
    atWork: () => store.atWork,
    heldBack: context.heldBack,
    noRoom: () => room.short(),
    tooMuch: (working) =>
      room.tooMuch(
        working.map(({ id, agent, chat }) => ({
          id,
          folders: [store.folderOf(agent), chats.folderOf(agent)],
          memory: chat === null ? null : chats.socketsOf(chat),
        })),
      ),
    openThread: async (agent, job, images, over) => {
      const by = job.why.kind === "person" ? PERSON : APP;
      const text = paragraphs(job.standing, job.text);
      const opening = { title: job.title, kind: "task", text, owner: null } as const;
      const opened = await threads.open(opening, by, images, `agent-job:${job.id}`);
      const first = threads.read(opened.id)?.entries[0];
      if (over !== undefined && first !== undefined) said.posted(opened.id, first, over);
      await tag(opened, agent);
      return opened.id;
    },
    startChat,
    threadOf: (id, agent) => {
      const summary = threads.read(id)?.summary;
      return summary === undefined
        ? null
        : {
            closed: summary.state === "closed",
            elsewhere: summary.owner !== null && !chats.isOf(summary.owner, agent),
            asks: summary.unanswered > 0,
          };
    },
    settled: chats.settled,
    tell: (chat, text) => chats.tell(chat, withAppNotice(JOB_NOTICE_SOURCE, text)),
    post,
    refused: chats.refused,
    spent: async (agent, chat) => {
      const book = store.spentOf(agent);
      await book.look();
      return book.of(chat);
    },
    spentInWeek: (agent) => store.spentOf(agent).week(now()),
    stop: chats.stop,
    leave: chats.leave,
    haveCopy: async (agent, job) => {
      const said = await copies.again(agent, job);
      if (said !== null && job.chat !== null)
        await chats.tell(job.chat, withAppNotice(JOB_NOTICE_SOURCE, said));
    },
    bringWork: async (job, over) => {
      const said = await copies.bring(job, over);
      if (said !== null && job.thread !== null) await post(job.thread, said);
    },
    changed: tellApps,
    became: (job) => {
      for (const listener of heard) listener(job);
    },
    ...(logger === undefined ? {} : { logger }),
  });

  store.stays.onAside((id, chat, aside) => {
    logger?.warn("agents.put_aside", { agent: id, chat, files: aside.map(({ path }) => path) });
    const its = chat === null ? null : jobs.threadOf(chat);
    // A chat whose program ended before it was known by name: its agent's newest job.
    const thread = its ?? jobs.lastOf(id, 1)[0]?.thread ?? null;
    if (thread === null) return;
    void post(thread, asideWords(store.get(id)?.name ?? id, aside)).catch((error: unknown) =>
      logger?.warn("agents.not_said", { agent: id, error: String(error) }),
    );
  });
  const lookAtStays = () =>
    void store.stays.look((problem) =>
      logger?.warn("agents.stay_not_looked_at", { problem: String(problem) }),
    );
  let staysLooked: ReturnType<typeof setInterval> | undefined;

  /** The kept jobs are read: one given before would be lost under them. */
  const restored = Promise.withResolvers<void>();
  const give: AgentJobs["give"] = async (agent, job) => {
    await restored.promise;
    return jobs.give(agent, job);
  };

  const alarms = new Alarms({
    now,
    agents: () => store.list(),
    lookedUntil: () => readKept(clockFile, null, (saved) => KeptClock.parse(saved).lookedUntil),
    keepLookedUntil: (at) => writeKept(clockFile, { lookedUntil: at }),
    ring: async (agent, wake, at) => {
      const when = timeIn(wake.zone, at);
      await give(agent, {
        why: { kind: "time", wake: wake.id, from: when },
        title: titleOf(wake.text, `${agent.name}, ${when}`),
        text: "",
        standing: wake.text,
        once: `time:${wake.id}:${at}`,
      });
    },
    onProblem: (problem) => logger?.warn("agents.alarm_failed", { problem }),
  });

  const issues = new IssueWatch({
    now,
    agents: () => store.list(),
    ask: context.github,
    load: () => readKept(issuesFile, null, (saved) => KeptIssues.parse(saved)),
    save: (kept) => writeKept(issuesFile, kept),
    opened: async (agent, wake, issue) => {
      const name = `${wake.repo}#${issue.number}`;
      const says = `${issue.title}\n\n${issue.body ?? ""}`;
      const room = AGENT_JOB_TEXT_MAX - wake.text.length - 2;
      await give(agent, {
        why: { kind: "issue", wake: wake.id, from: name },
        title: titleOf(issue.title, name),
        text: quoted(`Issue ${name} (${issue.html_url})`, says, room),
        standing: wake.text,
        once: `issue:${name}`,
      });
    },
    commented: async (agent, wake, comment, on) => {
      const name = `${wake.repo}#${on}`;
      const from = `Comment on ${name} (${comment.html_url})`;
      await jobs.add(agent.id, `issue:${name}`, quoted(from, comment.body ?? "", COMMENT_MAX));
    },
    changed: tellApps,
  });

  const stops = [
    threads.subscribe((summary, entry) =>
      jobs.onThread(summary.id, entry !== undefined && hasItGoOn(entry)),
    ),
    chats.onTurnEnd((chat) => jobs.onTurnEnd(chat)),
    store.subscribe((agent) => {
      tellApps(agent);
      void alarms.look();
      void issues.look();
      void jobs.fill();
    }),
  ];

  const found = (id: unknown): Agent => {
    const agent = store.get(id as AgentId);
    if (agent === undefined) throw notThere("That agent is not there any more.");
    return agent;
  };
  /** An agent another program or chat names, that takes jobs just now. */
  const awake = (said: string): Agent => {
    const agent = store.find(said);
    if (agent === undefined) {
      const names = store.list().map(({ id }) => id);
      throw new AgentRefused(
        `There is no agent "${said}"${names.length === 0 ? "" : `; there is ${names.join(", ")}`}.`,
      );
    }
    if (!agent.on) throw new AgentRefused(`${agent.name} is turned off: it takes no jobs now.`);
    return agent;
  };
  const page = async (agent: Agent): Promise<AgentPage> => ({
    agent,
    revision: store.revisionOf(agent.id),
    notes: [...(await store.notesOf(agent.id).lines())],
    next: agent.on ? nextWake(agent.wakes, now()) : null,
    jobs: [...jobs.lastOf(agent.id, JOBS_ON_PAGE)],
    week: store.spentOf(agent.id).week(now()),
    problems: Object.fromEntries(
      agent.wakes.flatMap((wake) => {
        const problem = agent.on && wake.on ? issues.problemOf(wake) : null;
        return problem === null ? [] : [[wake.id, problem.slice(0, 300)]];
      }),
    ),
    open: context.open,
  });

  const list = (): AgentsResult => ({
    agents: store.list().map((agent) => ({
      id: agent.id,
      name: agent.name,
      about: agent.about,
      on: agent.on,
      next: agent.on ? nextWake(agent.wakes, now()) : null,
      jobs: [...jobs.openOf(agent.id)],
      week: store.spentOf(agent.id).week(now()),
      folder: FolderPath.parse(store.homeOf(agent.id)),
    })),
    atWork: store.atWork,
  });

  const handlers = {
    list,
    read: (args: unknown): Promise<AgentPage> => page(found((args as { id: string }).id)),
    save: (args: unknown, call: PortHandlerContext): Promise<AgentPage> =>
      refusedAsArgs(async () => {
        refuseOthers(context.counts(call.connectionId), "Change an agent");
        const { agent, revision } = args as { agent: Agent; revision: number | null };
        return page(await store.save(agent, revision));
      }),
    remove: async (args: unknown, call: PortHandlerContext): Promise<null> => {
      refuseOthers(context.counts(call.connectionId), "Remove an agent");
      const { id } = args as { id: AgentId };
      await jobs.stopAll(id);
      await store.remove(id);
      return null;
    },
    give: (args: unknown, { connectionId }: PortHandlerContext): Promise<AgentJob> =>
      refusedAsArgs(async () => {
        const { id, text, images, call } = args as {
          id: string;
          text: string;
          images?: readonly WorkThreadImageUpload[];
          call: string;
        };
        const agent = found(id);
        return give(agent, {
          why: { kind: "person", wake: null, from: null },
          title: titleOf(text, agent.name),
          text,
          over: connectionId,
          once: `call:${call}`,
          ...(images === undefined ? {} : { images }),
        });
      }),
    stopJob: async (args: unknown): Promise<null> => {
      await refusedAsArgs(() => jobs.stop((args as { job: string }).job));
      return null;
    },
    setAtWork: async (args: unknown): Promise<null> => {
      await store.setAtWork((args as { atWork: number }).atWork);
      return null;
    },
  };

  const takesFromChats = (agent: Agent) =>
    agent.wakes.find((each) => each.kind === "chat" && each.on);

  return {
    registration: { port: AgentsPort, context, handlers },
    list,
    jobs,
    onJob,
    onNews: (listener) =>
      onJob((job) => {
        const news = newsOf(job);
        if (news !== null) listener(news);
      }),
    start: async () => {
      await jobs.restore();
      restored.resolve();
      // An app that asked before has the agents without their jobs.
      tellApps(null);
      await alarms.start();
      await issues.start();
      lookAtStays();
      staysLooked = setInterval(lookAtStays, JOBS_TICK_MS);
    },
    close: () => {
      for (const stop of stops) stop();
      clearInterval(staysLooked);
      alarms.close();
      issues.close();
      jobs.close();
    },
    waitsForChat: (thread) => jobs.waitsForChat(thread),
    taking: () => store.list().filter((agent) => agent.on && takesFromChats(agent) !== undefined),
    wake: (args) =>
      refusedAsArgs(async () => {
        const call = WakeCall.safeParse(args);
        if (!call.success)
          throw new AgentRefused("Name the agent, who wakes it (--from) and what happened.");
        const { agent: said, from, text } = call.data;
        const agent = awake(said);
        const wake = agent.wakes.find((each) => each.kind === "program" && each.name === from);
        if (wake === undefined || !wake.on)
          throw new AgentRefused(
            `"${from}" does not wake ${agent.name}: ${wake === undefined ? "add it" : "turn it on"} under "Wakes it" on its page.`,
          );
        const room = AGENT_JOB_TEXT_MAX - wake.text.length - 2;
        const job = await give(agent, {
          why: { kind: "program", wake: wake.id, from },
          title: titleOf(text, agent.name),
          text: quoted(`From ${from}`, text, room),
          standing: wake.text,
        });
        return { job };
      }),
    hand: (said, given) =>
      refusedAsArgs(async () => {
        const agent = awake(said);
        const wake = takesFromChats(agent);
        if (wake === undefined)
          throw new AgentRefused(`${agent.name} takes no jobs from other chats.`);
        const theirs = given.quotes ?? null;
        const opened = await threads.open(
          { title: given.title, kind: given.kind, text: given.text, owner: null },
          given.by,
          [],
          given.call,
          theirs !== null,
        );
        const first = threads.read(opened.id)?.entries[0];
        if (theirs !== null && first !== undefined)
          await context.quotes.keep(opened.id, first.id, theirs);
        await tag(opened, agent, given.tags);
        return give(agent, {
          why: { kind: "chat", wake: wake.id, from: given.from.slice(0, 300) },
          title: opened.title,
          text: given.text,
          standing: wake.text,
          thread: opened.id,
          once: `thread:${opened.id}`,
        });
      }),
    notesCall: async ({ threadId, folder }, call, id) => {
      const agent = folder === null ? undefined : store.ofFolder(folder);
      if (agent === undefined) return refusal("Only an agent's chat keeps notes.");
      const [startingIn = null] = [...starting].find(([, chat]) => chat === threadId) ?? [];
      const from = { thread: jobs.threadOf(threadId) ?? startingIn, call: `${threadId} ${id}` };
      const answer = await answerNotesCall(store.notesOf(agent.id), call, from);
      if (answer.isError !== true) tellApps(agent.id);
      return answer;
    },
  };
}
