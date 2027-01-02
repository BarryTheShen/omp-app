import {
  type Agent,
  type AgentId,
  AgentJob,
  asSentence,
  firstLetters,
  type ThreadId,
  type WorkThreadId,
  type WorkThreadImageUpload,
  type WorkThreadState,
} from "@omp-app/contracts";
import { z } from "zod";
import type { Logger } from "../logging/logger";
import { AgentRefused } from "./refused";
import { paragraphs, refusedWords } from "./words";

const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;
/** Once a limit that held jobs back is over, the person's chats go on first: jobs follow, this long after one another. */
export const AFTER_LIMIT_MS = 2 * MINUTE;
/** How long a job's chat stays loaded after its thread closed: an answer to its last words finds it still there. */
export const JOB_LINGERS_MS = 10 * MINUTE;
/** The same words from the same program within this are one job, however often its alarm rings. */
export const SAME_ALARM_MS = 60 * MINUTE;
/** How often jobs that wait, work or linger are looked at when nothing else says so. */
export const JOBS_TICK_MS = MINUTE;
/**
 * A chat that did nothing for this long, with its thread open and nothing asked, is told so. An answer or a message on its
 * way to it takes a moment to start its next turn.
 */
export const JOB_QUIET_MS = 45_000;
/** A job that cannot begin is tried this often before it counts as failed. */
const TRIES = 3;
/** The longest `AgentJob.problem`. */
const PROBLEM_MAX = 512;
/** How many jobs are kept, over all agents; more only of those still needed (`#trim`). */
const JOBS_KEPT = 300;

/** A job as the server keeps it: what the apps read, and what beginning and ending it takes. */
export const KeptJob = AgentJob.extend({
  /** What it says itself: the person's words, another chat's, or what came with what woke the agent. */
  text: z.string(),
  /** What the person wrote on the agent's page for each job of this wake. */
  standing: z.string().default(""),
  /** What it was asked for with: the same call, or the same issue, is the same job. */
  once: z.string().nullable(),
  tries: z.int().nonnegative(),
  /** Its chat was told once that the thread is still open with nothing asked. */
  nudged: z.boolean(),
  /** Its chat was ended after the job. */
  left: z.boolean(),
  /** What it committed was brought over, once its chat had nothing left to do after the job. */
  brought: z.boolean().default(false),
  /** The hosts it asked for and may not reach that its thread told of. */
  refused: z.array(z.string()).default([]),
});
export type KeptJob = z.infer<typeof KeptJob>;

export type JobWhy = AgentJob["why"];

/** Why a job cannot begin just now, which counts as no failure: it waits, and is looked at again. */
export class JobMustWait extends Error {}

export interface NewJob {
  readonly why: JobWhy;
  readonly title: string;
  readonly text: string;
  readonly standing?: string;
  readonly once?: string;
  /** The connection the person gave it over. */
  readonly over?: string;
  /** Pictures the person sent with it: they go into its thread. */
  readonly images?: readonly WorkThreadImageUpload[];
  /** The thread it has already: another chat opened it. */
  readonly thread?: WorkThreadId;
}

/** How a job's thread stands: open or closed, and whether something in it waits for the person. */
export interface JobThread {
  readonly closed: boolean;
  /** The person gave it to a chat that is not the agent's: the job is that chat's now. */
  readonly elsewhere: boolean;
  readonly asks: boolean;
}

export interface AgentJobsDeps {
  readonly now: () => number;
  readonly load: () => Promise<readonly KeptJob[]>;
  readonly save: (jobs: readonly KeptJob[]) => Promise<void>;
  readonly agent: (id: AgentId) => Agent | undefined;
  /** How many jobs may work at once. */
  readonly atWork: () => number;
  /** Why no job of this agent may begin now (the Claude limit, an update under way); null: it may. */
  readonly heldBack: (agent: Agent) => Promise<string | null>;
  /** Why no job at all may begin now: the computer's disk is short of room; null: there is some. */
  readonly noRoom: () => Promise<string | null>;
  /** Which jobs at work must stop for what they take of the disk, and why. */
  readonly tooMuch: (
    working: readonly Pick<AgentJob, "id" | "agent" | "chat">[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** Opens the job's thread; for a job that has one, answers that. */
  readonly openThread: (
    agent: Agent,
    job: KeptJob,
    images: readonly WorkThreadImageUpload[],
    over?: string,
  ) => Promise<WorkThreadId>;
  /** Starts the job's chat and gives it the job. */
  readonly startChat: (agent: Agent, job: KeptJob, thread: WorkThreadId) => Promise<ThreadId>;
  readonly threadOf: (id: WorkThreadId, agent: AgentId) => JobThread | null;
  /** Whether a chat has nothing left to do: no turn, command, helper or background job. */
  readonly settled: (chat: ThreadId) => Promise<boolean>;
  /** Says something to a job's chat, as the app. */
  readonly tell: (chat: ThreadId, text: string) => Promise<void>;
  /** Says something in a job's thread, as the app; `state`: and closes it, or opens it again. */
  readonly post: (thread: WorkThreadId, text: string, state?: WorkThreadState) => Promise<void>;
  /** The hosts a chat's programs asked for and may not reach. */
  readonly refused: (chat: ThreadId) => Promise<readonly string[]>;
  /** What a chat of an agent's used of the models so far, in dollars, and what all of its did in the last seven days. */
  readonly spent: (agent: AgentId, chat: ThreadId) => Promise<number>;
  readonly spentInWeek: (agent: AgentId) => number;
  /** Stops what a chat does: its turn, all it left running, and what waits for it. */
  readonly stop: (chat: ThreadId) => Promise<void>;
  /**
   * Ends a chat's omp, if nobody looks at it and it has settled (`stopped`: or not); the chat itself stays. False: it goes
   * on for now.
   */
  readonly leave: (chat: ThreadId, stopped: boolean) => Promise<boolean>;
  /** Gives a job that goes on its work copy anew, where it had one and that is gone; its chat hears of it. */
  readonly haveCopy: (agent: Agent, job: AgentJob) => Promise<void>;
  /** Brings what a job committed in its work copy over, and says so in its thread; `over`: the copy goes with its chat. */
  readonly bringWork: (job: AgentJob, over: boolean) => Promise<void>;
  /** An agent's jobs changed. */
  readonly changed: (agent: AgentId) => void;
  /** A job is in another state than before. */
  readonly became: (job: AgentJob) => void;
  readonly newId?: () => string;
  readonly logger?: Logger;
}

const isOpen = (job: AgentJob): boolean =>
  job.state === "waiting" || job.state === "working" || job.state === "asks";
const inOrder: Record<AgentJob["state"], number> = {
  working: 0,
  asks: 1,
  waiting: 2,
  done: 3,
  failed: 3,
  stopped: 3,
};

/** An ended job that goes on in the chat it has. */
const GOES_ON = {
  state: "working",
  endedAt: null,
  problem: null,
  nudged: false,
  left: false,
  brought: false,
} as const;

/** What a chat is told whose turn ended with its job's thread open and nothing asked there. */
export const NUDGE =
  "Your turn ended, but this job's thread is still open and asks the user nothing. If the job is done, post its result and close the thread. If you need something from the user, ask it there. If something is left to do, do it now.";

/**
 * The jobs of all agents: each has a thread from the start, waits for its turn, gets a fresh chat, and ends when its thread
 * closes. At most `atWork` of them work at once; one that waits for the person's answer holds no place. Kept on disk at
 * each change.
 */
export class AgentJobs {
  readonly #deps: AgentJobsDeps;
  #jobs: KeptJob[] = [];
  #restored = false;
  #saving: Promise<void> = Promise.resolve();
  #ticker: ReturnType<typeof setInterval> | undefined;
  /** Jobs that begin now, or are looked at now: neither is done twice at once. */
  readonly #beginning = new Set<string>();
  /** What each job that begins still does until it has its chat, or will not get one. */
  readonly #begins = new Map<string, Promise<void>>();
  readonly #looking = new Map<string, boolean>();
  /** Jobs the person stops now: their threads close with it. */
  readonly #stopping = new Set<string>();
  /** Since when a job's chat does nothing though its thread is open and asks nothing. */
  readonly #quietSince = new Map<string, number>();
  #filling: Promise<void> | undefined;
  #fillAgain = false;
  /** Agents whose jobs a limit holds back, and from when on the next one may begin once it is over; null: at once. */
  readonly #held = new Set<AgentId>();
  #nextAfterLimit: number | null = null;

  constructor(deps: AgentJobsDeps) {
    this.#deps = deps;
  }

  /** Takes up the jobs kept before the server started, and looks at them from then on. */
  async restore(): Promise<void> {
    this.#jobs = [...(await this.#deps.load())];
    this.#restored = true;
    this.#ticker = setInterval(() => void this.tick(), JOBS_TICK_MS);
    // Not waited for: a chat that does not answer would hold up what comes after the jobs.
    void this.tick();
  }

  close(): void {
    clearInterval(this.#ticker);
  }

  /** The last write's end (tests). */
  saved(): Promise<void> {
    return this.#saving;
  }

  /** An agent's jobs that are open: at work, asking, waiting, each the oldest first. */
  openOf(agent: AgentId): readonly AgentJob[] {
    return this.#jobs
      .filter((job) => job.agent === agent && isOpen(job))
      .sort((a, b) => inOrder[a.state] - inOrder[b.state] || a.createdAt - b.createdAt)
      .map(shown);
  }

  /** Whether a thread is an open job's; any may be one until the kept jobs are read. */
  needs(thread: WorkThreadId): boolean {
    return !this.#restored || this.#jobs.some((job) => job.thread === thread && isOpen(job));
  }

  /** Whether a thread is an open job's whose chat has not started. */
  waitsForChat(thread: WorkThreadId): boolean {
    return this.#jobs.some((job) => job.thread === thread && isOpen(job) && job.chat === null);
  }

  /** The thread of the job a chat was started for. */
  threadOf(chat: ThreadId): WorkThreadId | null {
    return this.#jobs.findLast((job) => job.chat === chat)?.thread ?? null;
  }

  /** The same for a chat that asks something of its agent: it may as it begins, a moment before its job knows it. */
  async threadOfCaller(chat: ThreadId, agent: AgentId): Promise<WorkThreadId | null> {
    for (;;) {
      const thread = this.threadOf(chat);
      const begins = this.#jobs.flatMap((job) =>
        job.agent === agent ? (this.#begins.get(job.id) ?? []) : [],
      );
      if (thread !== null || begins.length === 0) return thread;
      await Promise.race(begins);
    }
  }

  /** Whether a job is in this state still. */
  is(id: string, state: AgentJob["state"]): boolean {
    return this.#job(id)?.state === state;
  }

  /** Whether a chat's job waits for the person's answer in its thread. */
  asks(chat: ThreadId): boolean {
    return this.#jobs.some((job) => job.chat === chat && job.state === "asks");
  }

  /** An agent's last jobs, the newest first. */
  lastOf(agent: AgentId, count: number): readonly AgentJob[] {
    return this.#jobs
      .filter((job) => job.agent === agent)
      .slice(-count)
      .reverse()
      .map(shown);
  }

  /** Gives an agent a job; the same one asked for again (`once`) is the one it has. */
  async give(agent: Agent, given: NewJob): Promise<AgentJob> {
    const now = this.#deps.now();
    const same = this.#jobs.find(
      (job) =>
        job.agent === agent.id &&
        ((given.once !== undefined && job.once === given.once) ||
          (given.why.kind === "program" &&
            job.why.kind === "program" &&
            job.why.from === given.why.from &&
            job.text === given.text &&
            now - job.createdAt < SAME_ALARM_MS)),
    );
    if (same !== undefined) return shown(same);
    const job: KeptJob = {
      id: this.#deps.newId?.() ?? crypto.randomUUID(),
      agent: agent.id,
      why: given.why,
      title: given.title,
      state: "waiting",
      thread: given.thread ?? null,
      chat: null,
      createdAt: now,
      startedAt: null,
      endedAt: null,
      problem: null,
      text: given.text,
      standing: given.standing ?? "",
      once: given.once ?? null,
      tries: 0,
      nudged: false,
      left: false,
      brought: false,
      refused: [],
      spent: 0,
    };
    this.#jobs.push(job);
    this.#trim();
    this.#changed(agent.id);
    // Kept once it is on disk: a server that ends now finds it at its start, and opens its thread as it begins.
    // It begins only then: begun before, its thread would be opened without the pictures.
    this.#beginning.add(job.id);
    try {
      await this.#saving;
      if (job.thread === null) await this.#open(agent, job, given.images ?? [], given.over);
    } catch (error) {
      // Whoever asked is told it did not go, and may ask again.
      this.#jobs = this.#jobs.filter((each) => each.id !== job.id);
      this.#changed(agent.id);
      throw error;
    } finally {
      this.#beginning.delete(job.id);
      void this.fill();
    }
    return shown(this.#job(job.id) ?? job);
  }

  /**
   * Something more on what a job was given for (`once`), as a comment on its issue: in its thread, and to its chat. An
   * ended job goes on with it, but for one the person stopped.
   */
  async add(agent: AgentId, once: string, text: string): Promise<void> {
    const job = this.#jobs.findLast((each) => each.agent === agent && each.once === once);
    if (job === undefined || job.state === "stopped" || job.thread === null) return;
    // One whose chat has not started is told with the job.
    if (job.chat === null) this.#set(job.id, { text: paragraphs(job.text, text) });
    await this.#deps.post(job.thread, text, "open");
    this.onThread(job.thread, true);
    if (job.chat !== null) await this.#deps.tell(job.chat, `New in thread ${job.thread}. ${text}`);
  }

  /** Stops a job in the person's name: one that waits never begins, one at work stops, and its thread closes. */
  async stop(id: string): Promise<void> {
    const job = this.#jobs.find((each) => each.id === id);
    if (job === undefined) throw new AgentRefused("This job no longer exists.");
    if (!isOpen(job)) return;
    this.#stopping.add(id);
    try {
      this.#set(id, { state: "stopped", endedAt: this.#deps.now(), problem: null });
      if (job.chat !== null) await this.#deps.stop(job.chat);
      if (job.thread !== null) await this.#deps.post(job.thread, "Stopped.", "closed");
    } finally {
      this.#stopping.delete(id);
    }
    void this.fill();
  }

  /** Stops all of an agent's open jobs, and brings over what its jobs committed (it is taken away). */
  async stopAll(agent: AgentId): Promise<void> {
    for (const job of this.openOf(agent)) await this.stop(job.id);
    for (const job of this.#jobs.filter((each) => each.agent === agent && !each.left))
      if (job.chat !== null) await this.#deps.bringWork(job, true);
  }

  /** A thread changed, `person`: by the person's own word. The job it belongs to is looked at; a failed one goes on. */
  onThread(id: WorkThreadId, person = false): void {
    const job = this.#jobs.find((each) => each.thread === id);
    if (job === undefined) return;
    if (
      person &&
      job.state === "failed" &&
      this.#deps.threadOf(id, job.agent)?.elsewhere !== true
    ) {
      this.#set(job.id, {
        ...GOES_ON,
        ...(job.chat === null ? { state: "waiting", startedAt: null, tries: 0 } : {}),
      });
      if (job.chat === null) void this.fill();
    }
    void this.#look(job.id);
  }

  /** A chat's turn ended: the job it works on is looked at. */
  onTurnEnd(chat: ThreadId): void {
    const job = this.#jobs.findLast((each) => each.chat === chat);
    if (job !== undefined) void this.#look(job.id);
  }

  /** Looks at every job something may have changed for without a word: a background job that ended, a limit, the time. */
  async tick(): Promise<void> {
    for (const job of this.#jobs)
      if (job.state === "working" || job.state === "asks" || (job.chat !== null && !job.left))
        await this.#look(job.id);
    await this.#keepRoom();
    await this.fill();
  }

  /** Stops the jobs that would fill the disk; a word in its thread has one go on. */
  async #keepRoom(): Promise<void> {
    const working = this.#jobs.filter((job) => job.state === "working" && job.chat !== null);
    for (const [id, why] of await this.#deps.tooMuch(working)) {
      const job = this.#job(id);
      if (job?.state !== "working" || job.chat === null || job.thread === null) continue;
      this.#fail(id, why);
      try {
        await this.#deps.stop(job.chat);
        await this.#deps.post(job.thread, `${why} The job was stopped. Write here to continue it.`);
      } catch (error) {
        this.#deps.logger?.warn("agents.not_stopped", { job: id, error: String(error) });
      }
    }
  }

  /** Begins the jobs whose turn it is, while there is room. */
  fill(): Promise<void> {
    if (this.#filling !== undefined) {
      this.#fillAgain = true;
      return this.#filling;
    }
    this.#filling = (async () => {
      do {
        this.#fillAgain = false;
        await this.#fillOnce();
      } while (this.#fillAgain);
    })().finally(() => {
      this.#filling = undefined;
      // Asked in the moment between the last look and this: a job given then would wait for the next one.
      return this.#fillAgain ? this.fill() : undefined;
    });
    return this.#filling;
  }

  async #fillOnce(): Promise<void> {
    const waiting = this.#jobs
      .filter((job) => job.state === "waiting" && !this.#beginning.has(job.id))
      .sort((a, b) => a.createdAt - b.createdAt);
    if (waiting.length === 0) {
      this.#nextAfterLimit = null;
      this.#held.clear();
    }
    const noRoom = waiting.length === 0 ? null : await this.#deps.noRoom();
    /** None begins any more in this round; the others are still told apart from those that something holds back. */
    let full = false;
    for (const { id, agent: agentId } of waiting) {
      full ||= this.#working() >= this.#deps.atWork();
      const agent = this.#deps.agent(agentId);
      if (agent === undefined) {
        this.#fail(id, "The agent was deleted.");
        continue;
      }
      const limit = await this.#deps.heldBack(agent);
      if (this.#job(id)?.state !== "waiting") continue;
      const now = this.#deps.now();
      if (limit !== null) this.#held.add(agent.id);
      else if (this.#held.delete(agent.id)) this.#nextAfterLimit ??= now + AFTER_LIMIT_MS;
      const held = noRoom ?? this.#tooMany(agent) ?? limit;
      this.#set(id, { problem: held });
      if (held !== null) continue;
      full ||= this.#nextAfterLimit !== null && now < this.#nextAfterLimit;
      if (full) continue;
      if (this.#nextAfterLimit !== null) this.#nextAfterLimit = now + AFTER_LIMIT_MS;
      this.#begin(agent, id);
    }
  }

  #working(): number {
    return this.#jobs.filter((job) => job.state === "working").length;
  }

  #tooMany(agent: Agent): string | null {
    const since = this.#deps.now() - DAY_MS;
    const begun = this.#jobs.filter(
      (job) => job.agent === agent.id && job.startedAt !== null && job.startedAt > since,
    ).length;
    return begun < agent.jobsADay
      ? this.#pastItsDollars(agent)
      : `The agent used ${agent.jobsADay === 1 ? "its only job" : `all ${agent.jobsADay} of its jobs`} in the last 24 hours.`;
  }

  #pastItsDollars({ id, dollarsAWeek }: Agent): string | null {
    return dollarsAWeek !== null && this.#deps.spentInWeek(id) >= dollarsAWeek
      ? `The agent reached its budget of $${dollarsAWeek} for seven days.`
      : null;
  }

  /** Opens a job's thread, and closes it again when the job was stopped meanwhile. */
  async #open(
    agent: Agent,
    job: KeptJob,
    images: readonly WorkThreadImageUpload[],
    over?: string,
  ): Promise<WorkThreadId> {
    const thread = await this.#deps.openThread(agent, job, images, over);
    this.#set(job.id, { thread });
    if (this.#job(job.id)?.state === "stopped") await this.#deps.post(thread, "Stopped.", "closed");
    return thread;
  }

  /** Gives a job its thread and its chat, without holding up the others. */
  #begin(agent: Agent, id: string): void {
    this.#beginning.add(id);
    this.#set(id, { state: "working", startedAt: this.#deps.now(), problem: null });
    const begin = async (): Promise<void> => {
      const job = this.#job(id);
      if (job === undefined) return;
      const thread = job.thread ?? (await this.#open(agent, job, []));
      await this.#saving;
      const over = () => this.#unwanted(thread, agent.id);
      if (over()) this.#neverBegan(id);
      if (this.#job(id)?.state !== "working") return;
      const chat = await this.#deps.startChat(agent, job, thread);
      this.#set(id, { chat });
      const now = this.#job(id);
      // Stopped, or its thread closed or given to another chat, while its chat started: the chat is stopped as it comes.
      if (now?.state === "stopped" || over()) await this.#deps.stop(chat);
      // What was added meanwhile (`add`) is not in the words it started with.
      else if (now !== undefined && now.text !== job.text)
        await this.#deps.tell(
          chat,
          `New in thread ${thread}. ${now.text.slice(job.text.length).trim()}`,
        );
    };
    const begins = begin()
      .catch(async (error: unknown) => {
        const problem = error instanceof Error ? error.message : String(error);
        if (!(error instanceof JobMustWait))
          this.#deps.logger?.warn("agents.job_not_begun", { agent: agent.id, job: id, problem });
        const job = this.#job(id);
        if (job?.state !== "working" || job.chat !== null) return;
        const tries = job.tries + (error instanceof JobMustWait ? 0 : 1);
        if (tries < TRIES) {
          this.#set(id, { state: "waiting", startedAt: null, tries, problem });
          return;
        }
        this.#fail(id, `Could not start the job. ${asSentence(problem)}`);
        if (job.thread !== null)
          await this.#deps.post(
            job.thread,
            `Could not start this job. ${asSentence(problem)}\n\nWrite here to try again.`,
          );
      })
      .catch((error: unknown) => {
        this.#deps.logger?.warn("agents.not_said", { job: id, error: String(error) });
      })
      .finally(() => {
        this.#beginning.delete(id);
        this.#begins.delete(id);
        // What happened in its thread meanwhile.
        void this.#look(id);
      });
    this.#begins.set(id, begins);
  }

  /** Whether a thread was closed, or given to another chat: nobody wants its job of the agent any more. */
  #unwanted(thread: WorkThreadId, agent: AgentId): boolean {
    const its = this.#deps.threadOf(thread, agent);
    return its?.closed === true || its?.elsewhere === true;
  }

  /** A job nobody wants any more before it has a chat. */
  #neverBegan(id: string): void {
    this.#set(id, { state: "stopped", startedAt: null, endedAt: this.#deps.now(), problem: null });
    void this.fill();
  }

  /** Looks at one job, once more when something changed while it was looked at. */
  async #look(id: string): Promise<void> {
    if (this.#looking.has(id)) {
      this.#looking.set(id, true);
      return;
    }
    try {
      do {
        this.#looking.set(id, false);
        await this.#lookOnce(id).catch((error: unknown) =>
          this.#deps.logger?.warn("agents.look_failed", { job: id, error: String(error) }),
        );
      } while (this.#looking.get(id) === true);
    } finally {
      this.#looking.delete(id);
    }
  }

  async #lookOnce(id: string): Promise<void> {
    const job = this.#job(id);
    if (job === undefined || this.#beginning.has(id)) return;
    // The server ended while it began: it begins again, in the thread it has.
    if (job.state === "working" && job.chat === null) {
      this.#set(id, { state: "waiting", startedAt: null });
      return void this.fill();
    }
    if (job.thread === null) return;
    const { thread: threadId, chat } = job;
    const thread = this.#deps.threadOf(threadId, job.agent);
    if (chat === null) {
      const unwanted = this.#unwanted(threadId, job.agent);
      if (job.state === "waiting" && unwanted) this.#neverBegan(id);
      // Opened again after that: it waits for its turn once more.
      else if (job.state === "stopped" && !unwanted && !this.#stopping.has(id) && thread !== null) {
        this.#set(id, { state: "waiting", endedAt: null, tries: 0 });
        void this.fill();
      }
      return;
    }
    if (thread === null) {
      if (isOpen(job)) this.#fail(id, "The job's thread no longer exists.");
      return;
    }
    if (thread.elsewhere && isOpen(job)) {
      this.#set(id, { state: "stopped", endedAt: this.#deps.now(), problem: null });
      await this.#deps.stop(chat);
      return void this.fill();
    }
    // To the cent: what an answer costs beyond that is no news.
    const spent = Math.round((await this.#deps.spent(job.agent, chat)) * 100) / 100;
    if (!job.left && spent > job.spent) this.#set(id, { spent });
    if (!isOpen(job)) {
      // Its thread was opened again, by the person or its chat: the job goes on, before any that waits.
      if (
        !this.#unwanted(threadId, job.agent) &&
        job.state !== "failed" &&
        !this.#stopping.has(id)
      ) {
        this.#set(id, GOES_ON);
        this.#looking.set(id, true);
      } else if (!job.left) await this.#endWith(job, chat);
      return;
    }
    await this.#tellRefused(job, threadId, chat);
    if (thread.closed) {
      this.#set(id, { state: "done", endedAt: this.#deps.now(), problem: null });
      // Once more at once: its chat may have nothing left to do already.
      this.#looking.set(id, true);
      return void this.fill();
    }
    const its = this.#deps.agent(job.agent);
    if (its !== undefined) await this.#deps.haveCopy(its, job);
    if (!(await this.#deps.settled(chat))) {
      this.#quietSince.delete(id);
      if (this.#job(id)?.state === "asks") this.#set(id, { state: "working" });
      return;
    }
    const after = this.#deps.threadOf(threadId, job.agent);
    const now = this.#job(id);
    if (after === null || after.closed || now === undefined || !isOpen(now)) return;
    if (after.asks) {
      this.#quietSince.delete(id);
      this.#set(id, { state: "asks", nudged: false });
      return void this.fill();
    }
    // Its model answers it no more: neither a word to its chat nor time would move it.
    const agent = this.#deps.agent(job.agent);
    const gone = agent === undefined ? null : this.#pastItsDollars(agent);
    if (gone !== null) {
      this.#fail(id, gone);
      await this.#deps.post(
        threadId,
        `${gone} Increase the budget and write here to continue this job.`,
      );
      return;
    }
    const since = this.#quietSince.get(id) ?? this.#deps.now();
    this.#quietSince.set(id, since);
    this.#set(id, { state: "working" });
    if (this.#deps.now() - since < JOB_QUIET_MS) return;
    this.#quietSince.delete(id);
    if (!now.nudged) {
      this.#set(id, { nudged: true });
      await this.#saving;
      await this.#deps.tell(chat, NUDGE);
      return;
    }
    this.#fail(id, "The job ended without a result.");
    await this.#deps.post(
      threadId,
      "This job's chat ended twice without a result or a question. Write here to continue the job.",
    );
  }

  /** What follows a job's end: its commits are brought over once its chat is through, and its chat ends a while later. */
  async #endWith(job: KeptJob, chat: ThreadId): Promise<void> {
    const over = this.#deps.now() - (job.endedAt ?? 0) >= JOB_LINGERS_MS;
    if (!over && (job.brought || !(await this.#deps.settled(chat)))) return;
    if (over && !(await this.#deps.leave(chat, job.state === "stopped"))) return;
    await this.#deps.bringWork(job, over);
    const now = this.#job(job.id);
    // Opened again meanwhile, it goes on.
    if (now === undefined || isOpen(now)) return;
    this.#set(job.id, over ? { brought: true, left: true } : { brought: true });
  }

  /** Says in the thread, once each, which hosts the job's programs asked for and may not reach. */
  async #tellRefused(job: KeptJob, thread: WorkThreadId, chat: ThreadId): Promise<void> {
    const hosts = (await this.#deps.refused(chat)).filter((host) => !job.refused.includes(host));
    if (hosts.length === 0) return;
    this.#set(job.id, { refused: [...job.refused, ...hosts] });
    const name = this.#deps.agent(job.agent)?.name ?? job.agent;
    await this.#deps.post(thread, refusedWords(name, hosts));
  }

  #job(id: string): KeptJob | undefined {
    return this.#jobs.find((job) => job.id === id);
  }

  #fail(id: string, problem: string): void {
    this.#set(id, { state: "failed", endedAt: this.#deps.now(), problem });
    void this.fill();
  }

  #set(id: string, change: Partial<KeptJob>): void {
    const at = this.#jobs.findIndex((job) => job.id === id);
    const job = this.#jobs[at];
    if (job === undefined) return;
    // A program's own words can be of any length; a longer one could be neither shown nor read back.
    if (change.problem != null) change.problem = firstLetters(change.problem, PROBLEM_MAX);
    if (Object.entries(change).every(([key, value]) => job[key as keyof KeptJob] === value)) return;
    const next = { ...job, ...change };
    this.#jobs[at] = next;
    this.#changed(job.agent);
    if (next.state !== job.state) this.#deps.became(shown(next));
  }

  #changed(agent: AgentId): void {
    const jobs = [...this.#jobs];
    this.#saving = this.#saving
      .then(() => this.#deps.save(jobs))
      .catch((error: unknown) => {
        this.#deps.logger?.warn("agents.jobs_not_saved", { error: String(error) });
      });
    this.#deps.changed(agent);
  }

  /**
   * Lets the oldest ended jobs go, and what an ended one said once its thread alone needs it. An open one stays; so does
   * one that counts for its agent's day (`#tooMany`), and one whose chat is not ended and its commits not brought over.
   */
  #trim(): void {
    const old = this.#deps.now() - SAME_ALARM_MS;
    const today = this.#deps.now() - DAY_MS;
    this.#jobs = this.#jobs.map((job) =>
      job.left && paragraphs(job.standing, job.text) !== "" && job.createdAt < old
        ? { ...job, text: "", standing: "" }
        : job,
    );
    const over = this.#jobs.length - JOBS_KEPT;
    if (over <= 0) return;
    const gone = new Set(
      this.#jobs
        .filter(
          (job) => !isOpen(job) && (job.left || job.chat === null) && (job.startedAt ?? 0) <= today,
        )
        .slice(0, over)
        .map((job) => job.id),
    );
    this.#jobs = this.#jobs.filter((job) => !gone.has(job.id));
  }
}

const shown = (job: KeptJob): AgentJob => AgentJob.parse(job);
