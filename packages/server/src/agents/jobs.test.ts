import { afterEach, describe, expect, test } from "bun:test";
import type { Agent, AgentId, ThreadId, WorkThreadId } from "@omp-app/contracts";
import { AFTER_LIMIT_MS, AgentJobs, type JobThread, KeptJob, NUDGE } from "./jobs";

const MINUTE = 60_000;

/** Agents, threads and chats as the jobs see them, with a clock of the test's own. */
class World {
  now = Date.parse("2026-12-28T08:00:00Z");
  atWork = 3;
  kept: readonly KeptJob[] = [];
  held: string | null = null;
  /** Why each job at work takes too much of the disk. */
  tooMuch = new Map<string, string>();
  agents = new Map<string, Agent>();
  threads = new Map<
    string,
    { closed: boolean; elsewhere: boolean; asks: boolean; said: string[] }
  >();
  chats = new Map<string, { busy: boolean; told: string[]; stopped: number; left: boolean }>();
  /** The hosts each chat asked for and may not reach. */
  refused = new Map<string, string[]>();
  /** The dollars each chat used, all of them in the last seven days. */
  spent = new Map<string, number>();
  /** Beginnings that fail before one works. */
  failing = 0;
  failure = "omp could not start.";
  watched = false;
  /** What opening a thread waits for, or fails with; and the pictures each thread was opened with. */
  opening: Promise<void> | null = null;
  pictures = new Map<string, number>();
  /** What a chat's start waits for. */
  starting: Promise<void> | null = null;
  /** Chats whose omp answers nothing. */
  silent = new Set<string>();
  /** What was done with the jobs' work copies: had again, brought over, brought over for good. */
  copies: string[] = [];
  /** What bringing a job's commits over waits for. */
  bringing: Promise<void> | null = null;
  jobs = this.server();

  /** A server that starts with what the last one kept. */
  server(): AgentJobs {
    let made = 0;
    return new AgentJobs({
      now: () => this.now,
      load: async () => this.kept,
      save: async (jobs) => {
        this.kept = structuredClone(jobs) as KeptJob[];
      },
      agent: (id) => this.agents.get(id),
      atWork: () => this.atWork,
      heldBack: async () => this.held,
      noRoom: async () => null,
      tooMuch: async (working) =>
        new Map([...this.tooMuch].filter(([id]) => working.some((job) => job.id === id))),
      openThread: async (_agent, job, images) => {
        const id = `thread${job.id}`;
        await this.opening;
        if (!this.threads.has(id)) {
          this.threads.set(id, { closed: false, elsewhere: false, asks: false, said: [] });
          this.pictures.set(id, images.length);
        }
        return id as WorkThreadId;
      },
      startChat: async (_agent, job) => {
        if (this.failing > 0) {
          this.failing -= 1;
          throw new Error(this.failure);
        }
        await this.starting;
        const id = `c-${job.id}`;
        this.chats.set(id, { busy: true, told: [], stopped: 0, left: false });
        return id as ThreadId;
      },
      threadOf: (id) => (this.threads.get(id) as JobThread | undefined) ?? null,
      settled: (chat) =>
        this.silent.has(chat)
          ? new Promise(() => undefined)
          : Promise.resolve(this.chats.get(chat)?.busy !== true),
      refused: async (chat) => this.refused.get(chat) ?? [],
      spent: async (_agent, chat) => this.spent.get(chat) ?? 0,
      spentInWeek: () => [...this.spent.values()].reduce((sum, each) => sum + each, 0),
      tell: async (chat, text) => {
        const there = this.chats.get(chat);
        if (there === undefined) throw new Error("no such chat");
        there.told.push(text);
        there.busy = true;
        there.left = false;
      },
      post: async (thread, text, state) => {
        const there = this.threads.get(thread);
        there?.said.push(text);
        if (there !== undefined && state !== undefined) there.closed = state === "closed";
        this.jobs.onThread(thread);
      },
      stop: async (chat) => {
        const there = this.chats.get(chat);
        if (there === undefined) return;
        there.stopped += 1;
        there.busy = false;
      },
      leave: async (chat) => {
        if (this.watched) return false;
        const there = this.chats.get(chat);
        if (there !== undefined) there.left = true;
        return true;
      },
      haveCopy: async (_agent, job) => {
        if (this.copies.at(-1) === `${job.id} for good`) this.copies.push(`${job.id} again`);
      },
      bringWork: async (job, over) => {
        await this.bringing;
        this.copies.push(over ? `${job.id} for good` : job.id);
      },
      changed: () => undefined,
      became: () => undefined,
      newId: () => `j${this.kept.length + ++made}`,
    });
  }

  agent(id: string, change: Partial<Agent> = {}): Agent {
    const agent: Agent = {
      id: id as AgentId,
      name: id,
      about: "",
      brief: "",
      model: null,
      on: true,
      wakes: [],
      can: { tools: [], reads: [], writes: [], hosts: [] },
      jobsADay: 100,
      dollarsAWeek: null,
      createdAt: 0,
      updatedAt: 0,
      ...change,
    };
    this.agents.set(id, agent);
    return agent;
  }

  give(agent: Agent, text = "Do it") {
    return this.jobs.give(agent, {
      why: { kind: "person", wake: null, from: null },
      title: text,
      text,
    });
  }

  states(agent: Agent): string {
    return this.jobs
      .lastOf(agent.id, 50)
      .map((job) => job.state)
      .reverse()
      .join(" ");
  }

  /** The chat of a job ends its turn, having closed its thread, asked, or neither. */
  async turnEnds(job: string, how: { closed?: boolean; asks?: boolean } = {}) {
    const thread = this.threads.get(`thread${job}`);
    const chat = this.chats.get(`c-${job}`);
    if (thread === undefined || chat === undefined) throw new Error(`no job ${job}`);
    if (how.closed === true) thread.closed = true;
    thread.asks = how.asks === true;
    this.jobs.onThread(`thread${job}` as WorkThreadId);
    chat.busy = false;
    this.jobs.onTurnEnd(`c-${job}` as ThreadId);
    await settle();
  }

  async later(ms: number) {
    this.now += ms;
    await this.jobs.tick();
    await settle();
  }
}

/** Everything the jobs do without waiting for time has been done. */
const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
};

let world = new World();
afterEach(() => {
  world.jobs.close();
  world = new World();
});

describe("a job", () => {
  test("gets a thread and a chat, and is done when its thread closes; its omp ends ten minutes later", async () => {
    const agent = world.agent("issues");
    const job = await world.give(agent);
    await settle();
    expect(world.jobs.lastOf(agent.id, 1)[0]).toMatchObject({
      state: "working",
      thread: `thread${job.id}`,
      chat: `c-${job.id}`,
      startedAt: world.now,
    });

    await world.turnEnds(job.id, { closed: true });
    expect(world.states(agent)).toBe("done");
    await world.later(9 * MINUTE);
    expect(world.chats.get(`c-${job.id}`)?.left).toBe(false);
    await world.later(MINUTE);
    expect(world.chats.get(`c-${job.id}`)?.left).toBe(true);
  });

  test("is kept while it counts for its agent's day, and until its commits are over, however many come after it", async () => {
    const agent = world.agent("issues", { jobsADay: 1 });
    const { id } = await world.give(agent);
    await settle();
    await world.turnEnds(id, { closed: true });
    const other = world.agent("other");
    for (let count = 0; count < 310; count += 1)
      await world.jobs.stop((await world.give(other, `Job ${count}`)).id);
    await world.later(10 * MINUTE);
    expect(world.copies).toContain(`${id} for good`);
    await world.give(other, "One more");
    await world.give(agent, "A second");
    await settle();
    expect(world.jobs.openOf(agent.id)).toMatchObject([
      { state: "waiting", problem: "The agent used its only job in the last 24 hours." },
    ]);
    await world.later(24 * 60 * MINUTE);
    expect(world.states(agent)).toEndWith("working");
  });

  test("does not begin before the thread with its pictures is there", async () => {
    const agent = world.agent("issues");
    const opening = Promise.withResolvers<void>();
    world.opening = opening.promise;
    const why = { kind: "person", wake: null, from: null } as const;
    const images = [{ data: "AAAA", mimeType: "image/png" as const }];
    const given = world.jobs.give(agent, { why, title: "Look", text: "Look", images });
    await settle();
    // Another job's end, a limit read anew, an agent saved.
    await world.jobs.fill();
    expect(world.states(agent)).toBe("waiting");
    opening.resolve();
    const job = await given;
    await settle();
    expect(world.pictures.get(`thread${job.id}`)).toBe(1);
    expect(world.states(agent)).toBe("working");
  });

  test("whose pictures its thread refuses is not there: whoever gave it is told so", async () => {
    const agent = world.agent("issues");
    world.opening = Promise.reject(new Error("the images are 30 MB together"));
    await expect(world.give(agent)).rejects.toThrow("30 MB");
    world.opening = null;
    await settle();
    await world.jobs.saved();
    expect(world.states(agent)).toBe("");
    expect(world.kept).toEqual([]);
    expect(world.chats.size).toBe(0);
  });

  test("says in its thread, once each, which hosts its agent asked for and may not reach", async () => {
    const agent = world.agent("issues", { name: "Issue keeper" });
    const job = await world.give(agent);
    await settle();
    const said = () => world.threads.get(`thread${job.id}`)?.said ?? [];
    world.refused.set(`c-${job.id}`, ["api.example.org"]);
    await world.later(MINUTE);
    world.refused.set(`c-${job.id}`, ["api.example.org", "a.example.org", "b.example.org:22"]);
    // Kept with the job: a server that starts meanwhile does not say it again.
    world.jobs.close();
    world.jobs = world.server();
    await world.jobs.restore();
    await world.later(MINUTE);
    await world.later(MINUTE);
    expect(said()).toEqual([
      "Issue keeper tried to open `api.example.org`, which is not allowed. If the work requires it, add it to the sites on the agent's page.",
      "Issue keeper tried to open `a.example.org` and `b.example.org:22`, which is not allowed. If the work requires it, add them to the sites on the agent's page.",
    ]);
  });

  test("a chat somebody looks at does not end under them", async () => {
    const agent = world.agent("issues");
    const job = await world.give(agent);
    await settle();
    await world.turnEnds(job.id, { closed: true });
    world.watched = true;
    await world.later(30 * MINUTE);
    expect(world.chats.get(`c-${job.id}`)?.left).toBe(false);
    world.watched = false;
    await world.later(MINUTE);
    expect(world.chats.get(`c-${job.id}`)?.left).toBe(true);
  });

  test("brings what it committed over once its chat is through, and for good as that ends; opened again it has its copy again", async () => {
    const agent = world.agent("issues");
    const job = await world.give(agent);
    await settle();
    const thread = world.threads.get(`thread${job.id}`);
    const chat = world.chats.get(`c-${job.id}`);
    if (thread === undefined || chat === undefined) throw new Error("no job");
    // It closes its thread, and its turn goes on for a word more.
    thread.closed = true;
    await world.later(1);
    expect([world.states(agent), world.copies]).toEqual(["done", []]);
    chat.busy = false;
    await world.later(MINUTE);
    await world.later(MINUTE);
    expect(world.copies).toEqual([job.id]);
    await world.later(8 * MINUTE);
    await world.later(MINUTE);
    expect(world.copies).toEqual([job.id, `${job.id} for good`]);

    thread.closed = false;
    chat.busy = true;
    world.jobs.onThread(`thread${job.id}` as WorkThreadId);
    await settle();
    expect(world.copies.at(-1)).toBe(`${job.id} again`);
    world.copies = [];
    // Opened again while its commits are brought over: they are once more, after its next end.
    const bringing = Promise.withResolvers<void>();
    world.bringing = bringing.promise;
    await world.turnEnds(job.id, { closed: true });
    thread.closed = false;
    chat.busy = true;
    world.jobs.onThread(`thread${job.id}` as WorkThreadId);
    bringing.resolve();
    await settle();
    expect(world.states(agent)).toBe("working");
    await world.turnEnds(job.id, { closed: true });
    expect(world.copies).toEqual([job.id, job.id]);
  });

  test("of an agent that is taken away leaves what it committed", async () => {
    const agent = world.agent("issues");
    const job = await world.give(agent);
    await settle();
    await world.jobs.stopAll(agent.id);
    await settle();
    expect(world.copies).toContain(`${job.id} for good`);
  });

  test("written in again after its end, it goes on in the same chat", async () => {
    const agent = world.agent("issues");
    const job = await world.give(agent);
    await settle();
    await world.turnEnds(job.id, { closed: true });
    await world.later(10 * MINUTE);

    const thread = world.threads.get(`thread${job.id}`);
    if (thread !== undefined) thread.closed = false;
    const chat = world.chats.get(`c-${job.id}`);
    if (chat !== undefined) chat.busy = true;
    world.jobs.onThread(`thread${job.id}` as WorkThreadId);
    await settle();
    expect(world.states(agent)).toBe("working");
    expect(world.chats.size).toBe(1);

    await world.turnEnds(job.id, { closed: true });
    expect(world.states(agent)).toBe("done");
  });

  test("that ends its turn with neither a result nor a question is told once, then failed, and says so in its thread", async () => {
    const agent = world.agent("issues");
    const job = await world.give(agent);
    await settle();
    await world.turnEnds(job.id);
    expect(world.chats.get(`c-${job.id}`)?.told).toEqual([]);
    await world.later(MINUTE);
    expect(world.chats.get(`c-${job.id}`)?.told).toEqual([NUDGE]);
    expect(world.states(agent)).toBe("working");

    await world.turnEnds(job.id);
    await world.later(MINUTE);
    expect(world.jobs.lastOf(agent.id, 1)[0]).toMatchObject({
      state: "failed",
      problem: "The job ended without a result.",
    });
    expect(world.threads.get(`thread${job.id}`)?.said).toHaveLength(1);

    // The person writes there: it goes on, in the chat it has.
    world.jobs.onThread(`thread${job.id}` as WorkThreadId, true);
    await settle();
    expect(world.states(agent)).toBe("working");
  });

  test("that takes too much of the disk is stopped and says why; the person's word has it go on", async () => {
    const agent = world.agent("issues");
    const job = await world.give(agent);
    const other = await world.give(agent, "Another");
    await settle();
    world.tooMuch.set(job.id, "The disk has only 2 GB left.");
    await world.later(MINUTE);
    expect(world.jobs.lastOf(agent.id, 2)).toMatchObject([
      { id: other.id, state: "working" },
      { id: job.id, state: "failed", problem: "The disk has only 2 GB left." },
    ]);
    const [chat, thread] = [`c-${job.id}`, `thread${job.id}`];
    expect(world.chats.get(chat)?.stopped).toBe(1);
    expect(world.threads.get(thread)?.said).toEqual([
      "The disk has only 2 GB left. The job was stopped. Write here to continue it.",
    ]);

    world.tooMuch.clear();
    world.jobs.onThread(thread as WorkThreadId, true);
    await settle();
    expect(world.states(agent)).toBe("working working");
  });

  test("an answer on its way to the chat is not taken for a chat that does nothing", async () => {
    const agent = world.agent("issues");
    const job = await world.give(agent);
    await settle();
    await world.turnEnds(job.id, { asks: true });
    expect(world.states(agent)).toBe("asks");

    // Answered: the thread asks nothing any more, and the chat has not begun its next turn yet.
    const thread = world.threads.get(`thread${job.id}`);
    if (thread !== undefined) thread.asks = false;
    world.jobs.onThread(`thread${job.id}` as WorkThreadId);
    await settle();
    expect(world.states(agent)).toBe("working");
    const chat = world.chats.get(`c-${job.id}`);
    if (chat !== undefined) chat.busy = true;
    await world.later(MINUTE);
    expect(chat?.told).toEqual([]);
  });

  test("that cannot begin is tried again, in the thread it has, and failed at the third time", async () => {
    const agent = world.agent("issues");
    world.failing = 2;
    await world.give(agent);
    await settle();
    expect(world.jobs.lastOf(agent.id, 1)[0]).toMatchObject({
      state: "waiting",
      problem: "omp could not start.",
    });
    await world.later(MINUTE);
    await world.later(MINUTE);
    expect(world.states(agent)).toBe("working");
    expect(world.threads.size).toBe(1);

    world.failing = 3;
    await world.give(agent, "Another");
    await settle();
    await world.later(MINUTE);
    await world.later(MINUTE);
    expect(world.states(agent)).toBe("working failed");

    const failed = world.jobs.lastOf(agent.id, 1)[0];
    // Said once, where the person or the chat that gave it reads it.
    expect(world.threads.get(failed?.thread ?? "")?.said).toEqual([
      "Could not start this job. omp could not start.\n\nWrite here to try again.",
    ]);
    world.jobs.onThread(failed?.thread as WorkThreadId, true);
    await settle();
    expect(world.states(agent)).toBe("working working");
    expect(world.threads.size).toBe(2);
  });

  test("that cannot begin for a long reason is still listed, and found again by the next server", async () => {
    const agent = world.agent("issues");
    world.failing = 1;
    world.failure = "x".repeat(5_000);
    await world.give(agent);
    await settle();
    expect(world.jobs.openOf(agent.id)[0]?.problem).toBe("x".repeat(512));
    await world.jobs.saved();
    expect(KeptJob.safeParse(world.kept[0]).success).toBe(true);
  });

  test("stopped before it began never begins; stopped at work, its chat stops and its thread closes", async () => {
    const agent = world.agent("issues");
    world.atWork = 1;
    const first = await world.give(agent, "First");
    const second = await world.give(agent, "Second");
    await settle();
    await world.jobs.stop(second.id);
    await world.jobs.stop(first.id);
    await settle();
    expect(world.states(agent)).toBe("stopped stopped");
    expect(world.chats.size).toBe(1);
    expect(world.chats.get(`c-${first.id}`)?.stopped).toBe(1);
    expect(world.threads.get(`thread${first.id}`)?.closed).toBe(true);
  });
});

describe("a job whose chat has not started", () => {
  const close = async (job: string, closed: boolean) => {
    const thread = world.threads.get(`thread${job}`);
    if (thread !== undefined) thread.closed = closed;
    world.jobs.onThread(`thread${job}` as WorkThreadId, true);
    await settle();
  };

  test("never begins once its thread is closed, and waits for its turn again once it is opened", async () => {
    const agent = world.agent("issues");
    world.atWork = 1;
    const first = await world.give(agent, "First");
    world.now += 1;
    const second = await world.give(agent, "Second");
    await settle();
    await close(second.id, true);
    await world.turnEnds(first.id, { closed: true });
    expect(world.states(agent)).toBe("done stopped");
    expect(world.chats.size).toBe(1);

    await close(second.id, false);
    expect(world.states(agent)).toBe("done working");
  });

  test("stopped while its thread is opened, starts no chat and leaves no open thread", async () => {
    const agent = world.agent("issues");
    const opening = Promise.withResolvers<void>();
    world.opening = opening.promise;
    const given = world.give(agent);
    await settle();
    await world.jobs.stop(world.jobs.lastOf(agent.id, 1)[0]?.id ?? "");
    opening.resolve();
    const job = await given;
    await world.later(MINUTE);
    expect(world.states(agent)).toBe("stopped");
    expect(world.threads.get(`thread${job.id}`)?.closed).toBe(true);
    expect(world.chats.size).toBe(0);
  });

  test("tells its chat of a comment that came while that chat started", async () => {
    const agent = world.agent("issues");
    const starting = Promise.withResolvers<void>();
    world.starting = starting.promise;
    const why = { kind: "issue", wake: "w", from: "kim/boards#3" } as const;
    const once = "issue:kim/boards#3";
    const job = await world.jobs.give(agent, { why, title: "Empty", text: "Look into it.", once });
    await settle();
    await world.jobs.add(agent.id, once, "Only on the phone.");
    starting.resolve();
    await settle();
    expect(world.chats.get(`c-${job.id}`)?.told).toEqual([
      `New in thread thread${job.id}. Only on the phone.`,
    ]);
    expect(world.states(agent)).toBe("working");
  });

  test("closed while the chat starts, does not go on in that chat unheard", async () => {
    const agent = world.agent("issues");
    const starting = Promise.withResolvers<void>();
    world.starting = starting.promise;
    const job = await world.give(agent);
    await settle();
    await close(job.id, true);
    starting.resolve();
    await settle();
    expect(world.chats.get(`c-${job.id}`)).toMatchObject({ busy: false, stopped: 1 });
    expect(world.states(agent)).toBe("done");
  });
});

describe("how many work at once", () => {
  test("of ten jobs three work and seven wait, the oldest next; one that asks makes room", async () => {
    const agent = world.agent("issues");
    const jobs = [];
    for (let i = 0; i < 10; i += 1) {
      jobs.push(await world.give(agent, `Job ${i}`));
      world.now += 1;
    }
    await settle();
    expect(world.states(agent)).toBe(`${"working ".repeat(3)}${"waiting ".repeat(7)}`.trim());

    await world.turnEnds(jobs[1]?.id ?? "", { asks: true });
    expect(world.states(agent)).toBe(`working asks working working ${"waiting ".repeat(6)}`.trim());
    await world.turnEnds(jobs[0]?.id ?? "", { closed: true });
    expect(world.states(agent)).toBe(
      `done asks working working working ${"waiting ".repeat(5)}`.trim(),
    );
    expect(world.jobs.openOf(agent.id).map((job) => job.title)).toEqual([
      "Job 2",
      "Job 3",
      "Job 4",
      "Job 1",
      "Job 5",
      "Job 6",
      "Job 7",
      "Job 8",
      "Job 9",
    ]);
  });

  test("held back, a job waits and says why, and goes once nothing holds it", async () => {
    const agent = world.agent("issues");
    world.held = "The Claude limit is at 61 %.";
    await world.give(agent);
    await settle();
    expect(world.jobs.lastOf(agent.id, 1)[0]).toMatchObject({
      state: "waiting",
      problem: "The Claude limit is at 61 %.",
    });
    world.held = null;
    await world.later(MINUTE);
    // The person's chats go on first.
    expect(world.jobs.lastOf(agent.id, 1)[0]).toMatchObject({ state: "waiting", problem: null });
    await world.later(AFTER_LIMIT_MS);
    expect(world.states(agent)).toBe("working");
  });

  test("one more than work at once no longer shows a limit that is over", async () => {
    const agent = world.agent("issues");
    world.atWork = 1;
    await world.give(agent);
    await settle();
    world.held = "The Claude limit is at 61 %.";
    await world.give(agent, "Later");
    await world.later(MINUTE);
    expect(world.jobs.lastOf(agent.id, 1)[0]?.problem).toBe("The Claude limit is at 61 %.");
    world.held = null;
    await world.later(MINUTE);
    expect(world.jobs.lastOf(agent.id, 1)[0]).toMatchObject({ state: "waiting", problem: null });
  });

  test("a job stopped while a limit held it does not make a later one wait for that limit", async () => {
    const agent = world.agent("issues");
    world.held = "The Claude limit is at 61 %.";
    const job = await world.give(agent);
    await settle();
    await world.jobs.stop(job.id);
    await settle();
    world.held = null;
    world.now += 60 * MINUTE;
    await world.give(agent, "Later");
    await settle();
    expect(world.states(agent)).toBe("stopped working");
  });

  test("once a limit is over, the jobs it held begin one after another; those after them wait for nothing", async () => {
    const agent = world.agent("issues");
    world.held = "The Claude limit is at 61 %.";
    for (const text of ["A", "B"]) {
      await world.give(agent, text);
      world.now += 1;
    }
    await settle();
    world.held = null;
    await world.later(MINUTE);
    await world.later(AFTER_LIMIT_MS);
    expect(world.states(agent)).toBe("working waiting");
    await world.later(MINUTE);
    expect(world.states(agent)).toBe("working waiting");
    await world.later(MINUTE);
    expect(world.states(agent)).toBe("working working");
    await world.later(MINUTE);
    await world.give(agent, "C");
    await settle();
    expect(world.states(agent)).toBe("working working working");
  });

  test("past the dollars its page allows for seven days, a job waits and one at work ends; both go on once it allows more", async () => {
    const agent = world.agent("issues", { dollarsAWeek: 50 });
    const first = await world.give(agent, "First");
    await settle();
    world.spent.set(`c-${first.id}`, 50.004);
    world.now += 1;
    await world.give(agent, "Second");
    await settle();
    expect(world.jobs.openOf(agent.id).map(({ state, problem }) => [state, problem])).toEqual([
      ["working", null],
      ["waiting", "The agent reached its budget of $50 for seven days."],
    ]);
    // Its model answers it no more, so its turn ends.
    await world.turnEnds(first.id);
    expect(world.jobs.lastOf(agent.id, 2)[1]).toMatchObject({
      state: "failed",
      problem: "The agent reached its budget of $50 for seven days.",
      spent: 50,
    });
    expect(world.threads.get(`thread${first.id}`)?.said.at(-1)).toBe(
      "The agent reached its budget of $50 for seven days. Increase the budget and write here to continue this job.",
    );
    world.agent("issues", { dollarsAWeek: 100 });
    world.jobs.onThread(first.thread as WorkThreadId, true);
    await world.later(MINUTE);
    expect(world.states(agent)).toBe("working working");
  });

  test("an agent at its jobs of a day waits, and another agent's job goes before it", async () => {
    const busy = world.agent("busy", { jobsADay: 1 });
    const other = world.agent("other");
    const first = await world.give(busy, "First");
    await settle();
    await world.turnEnds(first.id, { closed: true });
    await world.give(busy, "Second");
    world.now += 1;
    await world.give(other, "Other");
    await settle();
    expect(world.states(busy)).toBe("done waiting");
    expect(world.jobs.openOf(busy.id)[0]?.problem).toBe(
      "The agent used its only job in the last 24 hours.",
    );
    expect(world.states(other)).toBe("working");
    await world.later(24 * 60 * MINUTE);
    expect(world.states(busy)).toBe("done working");
  });
});

describe("the same job asked for twice", () => {
  test("a call sent again, and an alarm that rings again within the hour, are one job", async () => {
    const agent = world.agent("issues");
    const why = { kind: "person", wake: null, from: null } as const;
    const once = { why, title: "A", text: "A", once: "call-1" };
    const [first, again] = [await world.jobs.give(agent, once), await world.jobs.give(agent, once)];
    expect(again.id).toBe(first.id);

    const alarm = {
      why: { kind: "program", wake: "w", from: "watch" } as const,
      title: "disk",
      text: "The disk is full.",
    };
    await world.jobs.give(agent, alarm);
    world.now += 59 * MINUTE;
    await world.jobs.give(agent, alarm);
    expect(world.jobs.lastOf(agent.id, 50)).toHaveLength(2);
    world.now += 2 * MINUTE;
    await world.jobs.give(agent, alarm);
    expect(world.jobs.lastOf(agent.id, 50)).toHaveLength(3);
  });
});

describe("a server that starts again", () => {
  test("goes on with every job where it was: at work, asking, waiting, and one cut off as it began", async () => {
    const agent = world.agent("issues");
    world.atWork = 2;
    const working = await world.give(agent, "Working");
    world.now += 1;
    const waiting = await world.give(agent, "Next");
    world.now += 1;
    await world.give(agent, "Waiting");
    await settle();
    await world.turnEnds(waiting.id, { asks: true });
    await world.jobs.saved();
    // The third one had its thread when the server ended, and no chat yet.
    const cut = world.kept.map((job) => (job.title === "Waiting" ? { ...job, chat: null } : job));
    world.jobs.close();
    world.kept = cut;
    const chats = world.chats.size;
    world.jobs = world.server();
    await world.jobs.restore();
    await settle();

    expect(world.states(agent)).toBe("working asks working");
    expect(world.threads.size).toBe(3);
    expect(world.chats.size).toBe(chats);
    await world.turnEnds(working.id, { closed: true });
    expect(world.states(agent)).toBe("done asks working");
  });

  test("needs the thread of every open job, and any of them until it has read which those are", async () => {
    const agent = world.agent("issues");
    const [open, done] = [await world.give(agent, "Open"), await world.give(agent, "Done")];
    await settle();
    await world.turnEnds(done.id, { closed: true });
    await world.jobs.saved();
    world.jobs.close();
    world.jobs = world.server();
    const threads = [`thread${open.id}`, `thread${done.id}`] as WorkThreadId[];
    expect(threads.map((id) => world.jobs.needs(id))).toEqual([true, true]);
    await world.jobs.restore();
    expect(threads.map((id) => world.jobs.needs(id))).toEqual([true, false]);
  });

  test("does not wait for a chat that answers nothing", async () => {
    const agent = world.agent("issues");
    const job = await world.give(agent);
    await settle();
    await world.jobs.saved();
    world.jobs.close();
    world.silent.add(`c-${job.id}`);
    world.jobs = world.server();
    const restored = world.jobs.restore().then(() => "restored");
    expect(await Promise.race([restored, settle().then(() => "waits")])).toBe("restored");
    expect(world.states(agent)).toBe("working");
  });
});
