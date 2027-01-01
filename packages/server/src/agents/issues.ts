import { tmpdir } from "node:os";
import type { Agent, AgentId, AgentWake } from "@omp-app/contracts";
import { z } from "zod";
import { type GithubRefsOptions, runGh } from "../modules/A1/github-refs/github-refs";

type IssueWake = Extract<AgentWake, { kind: "issue" }>;

/** How often GitHub is asked: an answer that nothing changed costs nothing of the account's hourly limit. */
export const ISSUES_EVERY_MS = 2 * 60_000;
/** GitHub gives this many at most at once. */
const PAGE = 100;
/** Room for a page of the longest issues: one that did not fit would be asked for again and again, and never come. */
const ANSWER_MAX_BYTES = 64 * 1024 * 1024;
/** In a comment that a program writes with a person's own account: it is not that person's. */
export const NOT_THE_PERSONS = "<!-- omp-app -->";

const Writer = z.object({ id: z.int(), login: z.string() });
const Issue = z.object({
  number: z.int().positive(),
  title: z.string(),
  body: z.string().nullable(),
  html_url: z.string(),
  user: Writer.nullable(),
  labels: z.array(z.object({ name: z.string() })),
  created_at: z.string(),
  updated_at: z.string(),
  pull_request: z.unknown().optional(),
});
export type Issue = z.infer<typeof Issue>;
const Comment = z.object({
  id: z.int().positive(),
  body: z.string().nullable(),
  html_url: z.string(),
  issue_url: z.string(),
  user: Writer.nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Comment = z.infer<typeof Comment>;

/** From when a list was asked for, and the mark its answer had: with that, GitHub says when nothing changed since. */
const Asked = z.object({ since: z.string(), mark: z.string().nullable() });
export const KeptIssues = z.object({
  repos: z.record(
    z.string(),
    /** `last`: the newest comment of the lists read to their end; `taken`: those looked at of one that is not yet. */
    z.object({
      issues: Asked,
      comments: Asked,
      last: z.int().nonnegative(),
      taken: z.array(z.int()).default([]),
    }),
  ),
  /** Since when each wake counts (`<agent>/<wake>`): what was there before it gives no job. */
  wakes: z.record(z.string(), z.number()),
  /** The issues each wake handed on: one that changes months later is no new job, though its old one is kept no more. */
  given: z.record(z.string(), z.array(z.int())).default({}),
  /** The account behind each name, as it was first looked up: another one that takes the name later is not that person. */
  people: z.record(z.string(), z.int()),
});
export type KeptIssues = z.infer<typeof KeptIssues>;

/** What GitHub answers: `body` null when nothing changed since the answer with that mark. */
export interface GithubAnswer {
  readonly mark: string | null;
  readonly body: string | null;
}
/** Asks GitHub's API for a path; `mark`: of the answer before. Rejects with why it could not, in words. */
export type AskGithub = (path: string, mark: string | null) => Promise<GithubAnswer>;

/** GitHub knows no person or repository of that name. */
export class NotOnGithub extends Error {}

/** Asks with this computer's `gh`, as the account that is signed in there. */
export const askWithGh =
  (options: GithubRefsOptions = {}): AskGithub =>
  async (path, mark) => {
    const run = await runGh(
      tmpdir(),
      ["api", "-i", path, ...(mark === null ? [] : ["-H", `If-None-Match: ${mark}`])],
      { timeoutMs: 30_000, maxOutputBytes: ANSWER_MAX_BYTES, ...options },
    );
    const [head = "", ...rest] = run.stdout.split(/\r?\n\r?\n/);
    const status = Number(/^HTTP\/\S+ (\d+)/.exec(head)?.[1] ?? 0);
    if (status === 304) return { mark, body: null };
    if (status === 200 && !run.truncated)
      return { mark: /^etag: *(\S.*?)\s*$/im.exec(head)?.[1] ?? null, body: rest.join("\n\n") };
    if (status === 404)
      throw new NotOnGithub(
        "GitHub has no repository with this name, or your account cannot access it.",
      );
    const said = run.stderr.trim().split("\n")[0]?.replace(/^gh: /, "") ?? "";
    if (/auth login|not logged in|GH_TOKEN|HTTP 401/i.test(run.stderr))
      throw new Error("The GitHub command gh is not signed in on the server.");
    throw new Error(said === "" ? "GitHub did not respond." : said.slice(0, 200));
  };

export interface IssuesDeps {
  readonly now: () => number;
  readonly agents: () => readonly Agent[];
  readonly ask: AskGithub;
  readonly load: () => Promise<KeptIssues | null>;
  readonly save: (kept: KeptIssues) => Promise<void>;
  /** One of a wake's people opened an issue; told of again only when the server ended before it kept that it was. */
  readonly opened: (agent: Agent, wake: IssueWake, issue: Issue) => Promise<void>;
  /** One of them wrote under an issue. */
  readonly commented: (
    agent: Agent,
    wake: IssueWake,
    comment: Comment,
    on: number,
  ) => Promise<void>;
  /** Why GitHub cannot be asked for an agent changed (`problemOf`). */
  readonly changed: (agent: AgentId) => void;
}

interface Wanted {
  readonly key: string;
  readonly agent: Agent;
  readonly wake: IssueWake;
}

const NOTHING: KeptIssues = { repos: {}, wakes: {}, given: {}, people: {} };

/**
 * The issues that wake agents: each repository named is asked every two minutes for what changed, and what one of the
 * people a wake names opened since the wake is there, or wrote under an issue, is handed on. Nobody else's words are.
 */
export class IssueWatch {
  readonly #deps: IssuesDeps;
  #kept: KeptIssues = NOTHING;
  /** Why each repository could not be asked the last time. */
  readonly #problems = new Map<string, string>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #looking: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(deps: IssuesDeps) {
    this.#deps = deps;
  }

  async start(): Promise<void> {
    this.#kept = (await this.#deps.load().catch(() => null)) ?? NOTHING;
    await this.look();
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
  }

  /** Why GitHub could not be asked for a wake the last time; null: it could. */
  problemOf(wake: AgentWake): string | null {
    return wake.kind === "issue" ? (this.#problems.get(wake.repo) ?? null) : null;
  }

  /** Asks for what changed, and again in two minutes; also after an agent changed. */
  look(): Promise<void> {
    this.#looking = this.#looking.then(() => this.#look());
    return this.#looking;
  }

  #wanted(): readonly Wanted[] {
    return this.#deps
      .agents()
      .filter((agent) => agent.on)
      .flatMap((agent) =>
        agent.wakes.flatMap((wake) =>
          wake.on && wake.kind === "issue"
            ? [{ key: `${agent.id}/${wake.id}/${wake.repo}`, agent, wake }]
            : [],
        ),
      );
  }

  async #look(): Promise<void> {
    if (this.#closed) return;
    clearTimeout(this.#timer);
    const wanted = this.#wanted();
    const now = this.#deps.now();
    const before = JSON.stringify(this.#kept);
    // One turned off, or taken away, begins anew when it is back: what came meanwhile was not for it.
    this.#kept = {
      ...this.#kept,
      wakes: Object.fromEntries(wanted.map(({ key }) => [key, this.#kept.wakes[key] ?? now])),
      given: Object.fromEntries(wanted.map(({ key }) => [key, this.#kept.given[key] ?? []])),
    };
    for (const repo of new Set(wanted.map(({ wake }) => wake.repo))) {
      const its = wanted.filter(({ wake }) => wake.repo === repo);
      const problem = await this.#lookAt(repo, its).then(
        () => null,
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      if (problem === (this.#problems.get(repo) ?? null)) continue;
      if (problem === null) this.#problems.delete(repo);
      else this.#problems.set(repo, problem);
      for (const id of new Set(its.map(({ agent }) => agent.id))) this.#deps.changed(id);
    }
    if (JSON.stringify(this.#kept) !== before)
      await this.#deps.save(this.#kept).catch(() => undefined);
    if (!this.#closed && wanted.length > 0)
      this.#timer = setTimeout(() => void this.look(), ISSUES_EVERY_MS);
  }

  async #lookAt(repo: string, wanted: readonly Wanted[]): Promise<void> {
    let unknown: Error | null = null;
    for (const name of new Set(wanted.flatMap(({ wake }) => wake.by.map(plain)))) {
      if (this.#kept.people[name] !== undefined) continue;
      try {
        const { id } = Writer.parse(
          JSON.parse((await this.#deps.ask(`users/${name}`, null)).body ?? ""),
        );
        this.#kept = { ...this.#kept, people: { ...this.#kept.people, [name]: id } };
      } catch (error) {
        if (!(error instanceof NotOnGithub)) throw error;
        // The others' issues still count: it is said once those are looked at.
        unknown ??= new Error(`${name}: ${error.message}`);
      }
    }
    if (this.#kept.repos[repo] === undefined) {
      const since = new Date(this.#deps.now()).toISOString();
      const asked = { since, mark: null };
      this.#keep(repo, { issues: asked, comments: asked, last: 0, taken: [] });
    }
    const its = ({ wake, key }: Wanted, by: number | undefined, at: string): boolean =>
      by !== undefined &&
      wake.by.some((name) => this.#kept.people[plain(name)] === by) &&
      // GitHub's times are whole seconds.
      Date.parse(at) + 1_000 > (this.#kept.wakes[key] ?? 0);
    await this.#each(repo, "issues", `repos/${repo}/issues?state=open`, Issue, async (issue) => {
      if (issue.pull_request != null) return;
      for (const want of wanted) {
        const { agent, wake } = want;
        const labelled =
          wake.label === null ||
          issue.labels.some(({ name }) => plain(name) === plain(wake.label ?? ""));
        const given = this.#kept.given[want.key] ?? [];
        if (!labelled || !its(want, issue.user?.id, issue.created_at)) continue;
        if (given.includes(issue.number)) continue;
        await this.#deps.opened(agent, wake, issue);
        this.#kept = {
          ...this.#kept,
          given: { ...this.#kept.given, [want.key]: [...given, issue.number] },
        };
      }
    });
    await this.#each(
      repo,
      "comments",
      `repos/${repo}/issues/comments?`,
      Comment,
      async (comment) => {
        // Changed since: it was handed on as it was written. (They come by when they changed: an older one may still
        // follow a newer one that was not known before either.)
        const { last = 0, taken = [] } = this.#kept.repos[repo] ?? {};
        if (comment.id <= last || taken.includes(comment.id)) return;
        const on = Number(comment.issue_url.split("/").at(-1));
        if (comment.body?.includes(NOT_THE_PERSONS) !== true)
          for (const want of wanted)
            if (its(want, comment.user?.id, comment.created_at))
              await this.#deps.commented(want.agent, want.wake, comment, on);
        this.#keep(repo, { taken: [...taken, comment.id] });
      },
    );
    const { last = 0, taken = [] } = this.#kept.repos[repo] ?? {};
    if (taken.length > 0) this.#keep(repo, { last: Math.max(last, ...taken), taken: [] });
    if (unknown !== null) throw unknown;
  }

  /** Hands on each row of a list that changed since it was last asked for, the oldest change first. */
  async #each<Row extends { readonly updated_at: string }>(
    repo: string,
    list: "issues" | "comments",
    path: string,
    shape: z.ZodType<Row>,
    take: (row: Row) => Promise<void>,
  ): Promise<void> {
    for (;;) {
      const asked = this.#kept.repos[repo]?.[list];
      if (asked === undefined) return;
      const since = encodeURIComponent(asked.since);
      const { mark, body } = await this.#deps.ask(
        `${path}&since=${since}&sort=updated&direction=asc&per_page=${PAGE}`,
        asked.mark,
      );
      if (body === null) return;
      const rows = z.array(shape).parse(JSON.parse(body));
      for (const row of rows) await take(row);
      // Asked from the newest change on, the list is short, and what its mark says holds until the next one.
      const newest = rows.at(-1)?.updated_at ?? asked.since;
      const moved = newest !== asked.since;
      this.#keep(repo, { [list]: { since: newest, mark: moved ? null : mark } });
      if (!moved || rows.length < PAGE) return;
    }
  }

  #keep(repo: string, change: Partial<KeptIssues["repos"][string]>): void {
    const before = this.#kept.repos[repo];
    const now = { ...before, ...change } as KeptIssues["repos"][string];
    this.#kept = { ...this.#kept, repos: { ...this.#kept.repos, [repo]: now } };
  }
}

/** GitHub takes a name, a label and a repository in any case. */
const plain = (name: string): string => name.toLowerCase();
