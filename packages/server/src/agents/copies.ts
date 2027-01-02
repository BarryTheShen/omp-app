import { existsSync } from "node:fs";
import { copyFile, mkdir, rename, rm } from "node:fs/promises";
import { devNull, homedir } from "node:os";
import { basename, join } from "node:path";
import {
  type Agent,
  type AgentId,
  type AgentJob,
  agentIdOf,
  asSentence,
  firstLetters,
} from "@omp-app/contracts";
import { z } from "zod";
import { readKept, writeKept } from "../modules/A1/fs";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { AgentRefused } from "./refused";
import { quietWallArguments } from "./wall/bwrap";

const MINUTE = 60_000;
/** How long one step of git may take: a large repository is copied within it. */
const STEP_MS = 5 * MINUTE;
/** The most one job's commits may be together. */
const COMMITS_MAX = 500 * 1024 ** 2;
/** How often a branch's name is tried with a number behind it, once it is taken. */
const NAMES_MAX = 20;
/** The longest reason of git's that is passed on. */
const REASON_MAX = 300;

/** The commit that holds what a job had left uncommitted. */
export const LEFT_BY_THE_JOB = "Not committed by the job";

/** What the server knows of a job's copy: beside the copies, where the agent reaches nothing. */
const Kept = z.object({
  repo: z.string(),
  /** The branch in the copy, and the one its commits come to in the person's repository. */
  branch: z.string(),
  /** The commit it began at. */
  base: z.string(),
  /** What the branch was set to last in the person's repository; null: not there yet. */
  brought: z.string().nullable(),
  /** The person's own commit the branch stood at as the copy was made anew from it: the branch is moved on over it only. */
  theirs: z.string().nullable().default(null),
  /** It could not be made anew for a job that goes on: said once. */
  lost: z.boolean().default(false),
  /** What was wrong with it the last time, which was said. */
  problem: z.string().nullable().default(null),
});
type Kept = z.infer<typeof Kept>;

/** A job's copy, as its chat is told of it. */
export interface WorkCopy {
  readonly path: string;
  readonly repo: string;
  readonly branch: string;
  readonly base: string;
}

type Job = Pick<AgentJob, "id" | "agent" | "title">;

/** Git as the server runs it here: with nobody's settings, hooks or questions, and in English for the reasons. */
const PLAIN = {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: devNull,
  GIT_TERMINAL_PROMPT: "0",
  GIT_NO_REPLACE_OBJECTS: "1",
  LC_ALL: "C",
} as const;
/** Settings a repository's own cannot change. */
const FIRM = [
  ["core.hooksPath", devNull],
  ["core.fsmonitor", "false"],
  ["gc.auto", "0"],
  ["maintenance.auto", "false"],
  // One job's git takes no more of the computer than it needs.
  ["pack.threads", "1"],
  ["pack.windowMemory", "100m"],
].flatMap(([name, value]) => ["-c", `${name}=${value}`]);

/** Where git finds, inside the wall, what a repository's work copies share (`gitrepository-layout`), and its parts. */
const SHARED = "/tmp/repository";
const SHARED_PARTS = ["objects", "refs", "packed-refs", "reftable", "logs", "info", "shallow"];

const plainEnv = (): Record<string, string | undefined> => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  ...PLAIN,
});

interface Ran {
  readonly code: number;
  readonly out: string;
  /** What it said last of what went wrong. */
  readonly reason: string;
}

async function ended(
  running: Bun.Subprocess<Blob, "pipe", "pipe">,
  out: Promise<string>,
): Promise<Ran> {
  const [code, said, errors] = await Promise.all([running.exited, out, running.stderr.text()]);
  const last = errors
    .split("\n")
    .map((line) => line.replace(/^(?:fatal|error|warning): /, "").trim())
    .findLast((line) => line !== "");
  const late =
    running.signalCode === null
      ? "Git stopped without an error message."
      : "Git did not finish in time.";
  return { code, out: said.trim(), reason: firstLetters(last ?? late, REASON_MAX) };
}

/** `given`: what it reads. */
const start = (
  command: readonly string[],
  env: Record<string, string | undefined>,
  given: Blob = new Blob(),
) =>
  Bun.spawn([...command], {
    env,
    stdin: given,
    stdout: "pipe",
    stderr: "pipe",
    timeout: STEP_MS,
    killSignal: "SIGKILL",
  });

async function tryGit(args: readonly string[], env = plainEnv(), given?: Blob): Promise<Ran> {
  const running = start(["git", ...FIRM, ...args], env, given);
  return ended(running, running.stdout.text());
}

/** What git answers; throws with its reason when it refuses. */
async function git(args: readonly string[], given?: Blob): Promise<string> {
  const { code, out, reason } = await tryGit(args, plainEnv(), given);
  if (code !== 0) throw new Error(reason);
  return out;
}

/** The root of the repository in this folder, which each job gets a copy of; refuses, with why, what cannot be copied. */
export async function repositoryAt(folder: string): Promise<string> {
  if (Bun.which("git") === null) throw new AgentRefused("Git is not installed on the server.");
  const here = ["-C", folder, "rev-parse"];
  if ((await tryGit([...here, "--git-dir"])).code !== 0)
    throw new AgentRefused(`There is no git repository in ${folder}.`);
  if ((await tryGit([...here, "--verify", "--quiet", "HEAD^{commit}"])).code !== 0)
    throw new AgentRefused(
      `The repository in ${folder} has no commits yet, so it cannot be copied.`,
    );
  // One without files of its own (a bare one) has no such root.
  const root = await tryGit([...here, "--show-toplevel"]);
  return root.code === 0 ? root.out : folder;
}

/**
 * A name for a job's folder and branch: its title in plain letters, and enough of its id to be one of its own. (With four
 * signs, two of three hundred jobs of the same title, as a set time gives them, had one name about every second time.)
 */
const nameOf = (job: Job): string => `${agentIdOf(job.title, [])}-${job.id.slice(0, 8)}`;

const commits = (count: number): string => (count === 1 ? "1 commit is" : `${count} commits are`);

export interface WorkCopiesOptions {
  /** All that is an agent's. */
  readonly folderOf: (agent: AgentId) => string;
  /** Whether agents are kept behind a wall here. */
  readonly walled: boolean;
  /** The most one job's commits may be together. */
  readonly mostBytes?: number;
}

/**
 * Each job's own copy of a repository of the person's (`can.repo`), in `work/` of the agent's folder. It is made where the
 * agent does not reach (`copies/`) and moved there whole. From then on the agent may have written anything into it: what
 * touches it runs behind a wall of its own, on the settings it was made with, and its commits leave through a program's
 * output, so nothing of the agent's runs or is followed outside.
 */
export class WorkCopies {
  readonly #options: WorkCopiesOptions;
  /** What is done with each job's copy now: one thing after the other. */
  readonly #doing = new Map<string, Promise<unknown>>();

  constructor(options: WorkCopiesOptions) {
    this.#options = options;
  }

  /** The copy a job begins in; null for an agent without a repository. One that is there already is its. */
  make(agent: Agent, job: Job): Promise<WorkCopy | null> {
    return this.#inTurn(job, () => this.#make(agent, job));
  }

  /** A job that goes on after its copy went away gets it anew; what its chat is to hear of that, if anything. */
  again(agent: Agent, job: Job): Promise<string | null> {
    return this.#inTurn(job, () => this.#again(agent, job));
  }

  /**
   * Brings a job's commits into the person's repository, on their branch, with what it left uncommitted as the last one;
   * `over`: the copy goes then, but for one whose commits could not be brought. What to say of it in the job's thread;
   * null when there is nothing new.
   */
  bring(job: Job, over: boolean): Promise<string | null> {
    return this.#inTurn(job, async () => {
      const before = await this.#read(job);
      const { copy, kept: file } = this.#places(job);
      if (before === null || !existsSync(copy)) return null;
      const said: string[] = [];
      let problem: string | null = null;
      try {
        const brought = await this.#bring(job, before);
        if (brought !== null) said.push(brought);
        const loose = await this.#loose(job, before.base);
        if (loose.length > 0)
          problem = `Could not commit ${someOf(loose)}. The files remain in the job's copy, \`${copy}\`.`;
        const apart = await this.#apart(job, before.base);
        if (apart.length > 0)
          problem = `${problem === null ? "" : `${problem} `}Only the current branch is copied. The commits on the branch ${someOf(apart)} remain in the job's copy, \`${copy}\`.`;
      } catch (error) {
        problem = `Could not copy the job's commits to ${basename(before.repo)}. ${asSentence(reasonOf(error))} They remain in the job's copy, \`${copy}\`.`;
      }
      if (problem === null && over)
        await this.#remove(job, copy).catch((error: unknown) => {
          problem = `Could not delete the job's copy, \`${copy}\`. ${asSentence(reasonOf(error))}`;
        });
      if (problem !== before.problem) {
        if (problem !== null) said.push(problem);
        await writeKept(file, { ...((await this.#read(job)) ?? before), problem });
      }
      return said.length === 0 ? null : said.join(" ");
    });
  }

  /** Takes away the copy of a job that did not begin. */
  drop(job: Job): Promise<void> {
    return this.#inTurn(job, async () => {
      const { copy } = this.#places(job);
      if (existsSync(copy)) await this.#remove(job, copy);
    });
  }

  #inTurn<T>(job: Job, work: () => Promise<T>): Promise<T> {
    const done = (this.#doing.get(job.id) ?? Promise.resolve()).then(work);
    const over = done
      .catch(() => undefined)
      .then(() => {
        if (this.#doing.get(job.id) === over) this.#doing.delete(job.id);
      });
    this.#doing.set(job.id, over);
    return done;
  }

  async #make(agent: Agent, job: Job): Promise<WorkCopy | null> {
    const kept = await this.#read(job);
    const repo = kept?.repo ?? agent.can.repo ?? null;
    if (repo === null) return null;
    const places = this.#places(job);
    if (kept !== null && existsSync(places.copy))
      return { path: places.copy, repo, branch: kept.branch, base: kept.base };
    for (const folder of [places.aside, places.work])
      await mkdir(folder, { recursive: true, mode: 0o700 });
    await removeTree(places.fresh);
    const branch = await placeFor(repo, kept?.branch ?? `agents/${job.agent}/${nameOf(job)}`);
    // One made anew holds what the job did before, if that is there still.
    const before = kept === null ? null : await tipOf(repo, branch);
    await git([
      "clone",
      "--quiet",
      // The history of what is checked out there; no other branch, nothing stashed or thrown away.
      "--no-local",
      "--single-branch",
      ...(before === null ? [] : ["--branch", branch]),
      "--no-tags",
      "--no-checkout",
      "--no-recurse-submodules",
      "--template=",
      "--",
      repo,
      places.fresh,
    ]);
    const inFresh = ["-C", places.fresh];
    const head = await git([...inFresh, "rev-parse", "--verify", "HEAD^{commit}"]);
    await git([...inFresh, "checkout", "--quiet", "-B", branch]);
    await git([...inFresh, "remote", "remove", "origin"]);
    for (const [name, value] of await personIn(repo, agent))
      await git([...inFresh, "config", `user.${name}`, value]);
    await copyFile(join(places.fresh, ".git/config"), places.settings);
    const base = kept !== null && before !== null ? kept.base : head;
    const theirs = before === kept?.brought ? (kept?.theirs ?? null) : before;
    const made: Kept = { repo, branch, base, brought: before, theirs, lost: false, problem: null };
    await writeKept(places.kept, made);
    await rename(places.fresh, places.copy);
    return { path: places.copy, repo, branch, base };
  }

  async #again(agent: Agent, job: Job): Promise<string | null> {
    const kept = await this.#read(job);
    const { copy } = this.#places(job);
    if (kept === null || kept.lost || existsSync(copy)) return null;
    try {
      const there = (await tipOf(kept.repo, kept.branch)) !== null;
      await this.#make(agent, job);
      const from = there
        ? `its branch \`${kept.branch}\``
        : `the last commit of ${basename(kept.repo)}, as its branch is not there any more`;
      return `This job's work copy had gone with its chat. It was made anew at \`${copy}\`, from ${from}: what was built or installed in it is not there.`;
    } catch (error) {
      await writeKept(this.#places(job).kept, { ...kept, lost: true });
      return `This job's work copy had gone with its chat, and it could not be made anew: ${reasonOf(error)}`;
    }
  }

  /** What no commit of a copy holds: files git could not read, and repositories of their own that the job made in there. */
  async #loose(job: Job, base: string): Promise<readonly string[]> {
    const files = ["ls-files", "--others", "--modified", "--exclude-standard", "-z"];
    const changes = ["diff", "--raw", "--no-renames", "-z", base, "HEAD"];
    const [left, changed] = [await this.#must(job, files), await this.#must(job, changes)];
    const { copy } = this.#places(job);
    const repositories = [...changed.matchAll(/:\d{6} 160000 \S+ \S+ \w\0([^\0]+)/g)]
      .map(([, path]) => path ?? "")
      .filter((path) => existsSync(join(copy, path, ".git")));
    return [...new Set([...left.split("\0"), ...repositories])].filter((path) => path !== "");
  }

  /** The other branches the job made commits on, which what is checked out does not hold. */
  async #apart(job: Job, base: string): Promise<readonly string[]> {
    const beside = ["--no-merged=HEAD", `--no-merged=${base}`, "refs/heads"];
    const names = await this.#must(job, ["for-each-ref", "--format=%(refname:short)", ...beside]);
    return names.split("\n").filter((name) => name !== "");
  }

  async #bring(job: Job, kept: Kept): Promise<string | null> {
    const { copy, aside, kept: file } = this.#places(job);
    const { repo, base } = kept;
    // Left by a git that was stopped with its chat.
    await this.#remove(job, join(copy, ".git/index.lock"));
    await this.#behind(job, ["add", "--all", "--ignore-errors"]);
    if ((await this.#behind(job, ["diff", "--cached", "--quiet"])).code === 1)
      await this.#must(job, ["commit", "--quiet", "--no-verify", "-m", LEFT_BY_THE_JOB]);
    const tip = await this.#must(job, ["rev-parse", "--verify", "HEAD^{commit}"]);
    if (tip === base || tip === kept.brought) return null;
    if (!/^[0-9a-f]{40,64}$/.test(tip)) throw new Error("Could not read the commits.");
    if ((await this.#must(job, ["rev-list", "--count", `${base}..${tip}`])) === "0") return null;

    const pack = join(aside, `${nameOf(job)}.pack`);
    const inRepo = ["-C", repo];
    try {
      await this.#pack(job, `${tip}\n^${base}\n`, pack);
      // Each object is looked at before it goes in: a file name that leads out of the folder, a part that is missing.
      await git([...inRepo, "index-pack", "--stdin", "--strict"], Bun.file(pack));
      await git([...inRepo, "rev-list", "--objects", "--quiet", tip, `^${base}`]);
    } finally {
      await rm(pack, { force: true });
    }
    const { branch, at } = await freeBranch(repo, kept, tip);
    // Only where the branch still stands as it did.
    const before = at ?? "0".repeat(tip.length);
    await git([...inRepo, "update-ref", `refs/heads/${branch}`, tip, before]);
    const theirs = branch === kept.branch ? kept.theirs : null;
    await writeKept(file, { ...kept, branch, brought: tip, theirs });
    const count = Number(await git([...inRepo, "rev-list", "--count", `${base}..${tip}`]));
    const last = await git([...inRepo, "log", "-1", "--format=%s", tip]);
    return `${commits(count)} on the branch \`${branch}\` of ${basename(repo)}.${
      last === LEFT_BY_THE_JOB
        ? " The last commit contains the uncommitted changes of the job."
        : ""
    }`;
  }

  #places(job: Job) {
    const folder = this.#options.folderOf(job.agent);
    const name = nameOf(job);
    const [aside, work] = [join(folder, "copies"), join(folder, "work")];
    return {
      aside,
      work,
      copy: join(work, name),
      fresh: join(aside, `${name}.new`),
      kept: join(aside, `${name}.json`),
      /** The copy's settings as it was made with them. */
      settings: join(aside, `${name}.gitconfig`),
    };
  }

  #read(job: Job): Promise<Kept | null> {
    return readKept(this.#places(job).kept, null, (saved) => Kept.parse(saved));
  }

  /** Git in a job's copy: on the settings it was made with, whatever the agent wrote there. */
  #start(job: Job, args: readonly string[], given?: Blob) {
    const { work, copy, settings } = this.#places(job);
    const git = join(copy, ".git");
    const command = ["git", ...FIRM, "-C", copy, ...args];
    // Said outright: a file in there could name another repository, with settings of its own.
    const which = { GIT_DIR: git, GIT_COMMON_DIR: git, GIT_WORK_TREE: copy };
    if (!this.#options.walled) return start(command, { ...plainEnv(), ...which }, given);
    // All a repository's work copies share is taken from a folder that holds the settings and leads to the rest. Laid
    // over the ones in the copy, they would be put where a link in there leads: that is done before the wall stands.
    return this.#walled(command, work, {
      env: { ...which, GIT_COMMON_DIR: SHARED },
      files: [[settings, join(SHARED, "config")]],
      links: SHARED_PARTS.map((part) => [join(git, part), join(SHARED, part)]),
      given,
    });
  }

  /** A program that sees the agent's copies and nothing else, and reaches nothing. */
  #walled(
    command: readonly string[],
    folder: string,
    {
      env = {},
      files = [],
      links = [],
      given,
    }: {
      readonly env?: Readonly<Record<string, string>>;
      readonly files?: readonly (readonly [from: string, to: string])[];
      readonly links?: readonly (readonly [to: string, at: string])[];
      readonly given?: Blob | undefined;
    } = {},
  ) {
    const all = { ...PLAIN, HOME: "/tmp", PATH: `/usr/bin:/bin:${process.env.PATH ?? ""}`, ...env };
    const wall = quietWallArguments({ folder, files, links, env: all, home: homedir() });
    return start(["bwrap", ...wall, "--", ...command], { PATH: process.env.PATH }, given);
  }

  #behind(job: Job, args: readonly string[]): Promise<Ran> {
    const running = this.#start(job, args);
    return ended(running, running.stdout.text());
  }

  async #must(job: Job, args: readonly string[]): Promise<string> {
    const { code, out, reason } = await this.#behind(job, args);
    if (code !== 0) throw new Error(reason);
    return out;
  }

  async #remove(job: Job, path: string): Promise<void> {
    if (!this.#options.walled) return removeTree(path);
    // Folders a program made for reading only (a package store's) are taken away too.
    const away = `chmod -R u+rwX -- "$0" 2>/dev/null; rm -rf -- "$0"`;
    const running = this.#walled(["sh", "-c", away, path], this.#places(job).work);
    const { code, reason } = await ended(running, running.stdout.text());
    if (code !== 0) throw new Error(reason);
  }

  /** Writes the commits of a copy that `which` names into one file of the server's. */
  async #pack(job: Job, which: string, to: string): Promise<void> {
    const args = ["pack-objects", "--quiet", "--revs", "--stdout"];
    const running = this.#start(job, args, new Blob([which]));
    const file = Bun.file(to).writer();
    const most = this.#options.mostBytes ?? COMMITS_MAX;
    let bytes = 0;
    const write = async (): Promise<string> => {
      for await (const part of running.stdout) {
        bytes += part.byteLength;
        if (bytes > most) {
          running.kill("SIGKILL");
          break;
        }
        file.write(part);
        await file.flush();
      }
      await file.end();
      return "";
    };
    const { code, reason } = await ended(running, write());
    if (bytes > most)
      throw new Error(`The commits are larger than ${Math.round(most / 1024 ** 2)} MB in total.`);
    if (code !== 0) throw new Error(reason);
  }
}

/**
 * Words the job may have chosen (a file's name, git's answer about one) as a piece of one of the app's sentences: a line
 * break or a backtick would end the quotes they stand in, and what follows would read as the app's own.
 */
function quotable(words: string, most: number): string {
  const signs = [...words.replace(/[\p{C}\p{Z}`]+/gu, " ").trim()];
  return `${signs.slice(0, most).join("")}${signs.length > most ? "…" : ""}`;
}

/** Why something failed, as a sentence. */
function reasonOf(error: unknown): string {
  const said = quotable(error instanceof Error ? error.message : String(error), 300);
  return /[.!?…]$/.test(said) ? said : `${said}.`;
}

/** The first of some paths, as a sentence names them. */
function someOf(paths: readonly string[]): string {
  const named = paths.slice(0, 3).map((path) => `\`${quotable(path, 120)}\``);
  const more = paths.length - named.length;
  return `${named.join(", ")}${more === 0 ? "" : ` and ${more} more`}`;
}

/** The commit a branch of the person's stands at; null: there is no such branch. */
async function tipOf(repo: string, branch: string): Promise<string | null> {
  const ref = `refs/heads/${branch}`;
  const { code, out } = await tryGit(["-C", repo, "rev-parse", "--verify", "--quiet", ref]);
  return code === 0 ? out : null;
}

/** A branch's name, in one word where the person has a branch called as one of its folders (`agents`): git takes no both. */
async function placeFor(repo: string, branch: string): Promise<string> {
  const parts = branch.split("/");
  const folders = parts.slice(1).map((_, at) => parts.slice(0, at + 1).join("/"));
  const tips = await Promise.all(folders.map((folder) => tipOf(repo, folder)));
  return tips.some((tip) => tip !== null) ? parts.join("-") : branch;
}

/**
 * The branch a job's commits go to, and the commit it stands at (null: not there): its own, where that is not there or
 * stands as the job left it. Where the person committed on it, or has it checked out, it stays as it is, and the commits
 * go to one beside it; `next`: the job's last commit, which may hold the person's.
 */
async function freeBranch(
  repo: string,
  { branch: wanted, brought, theirs }: Kept,
  next: string,
): Promise<{ readonly branch: string; readonly at: string | null }> {
  const branch = await placeFor(repo, wanted);
  const holds = async (commit: string) =>
    (await tryGit(["-C", repo, "merge-base", "--is-ancestor", commit, next])).code === 0;
  const moves = theirs === null || (await holds(theirs));
  const worktrees = await git(["-C", repo, "worktree", "list", "--porcelain"]);
  const inUse = new Set(
    worktrees.split("\n").map((line) => line.replace("branch refs/heads/", "")),
  );
  for (let at = 1; at <= NAMES_MAX; at += 1) {
    const name = at === 1 ? branch : `${branch}-${at}`;
    if (inUse.has(name)) continue;
    const tip = await tipOf(repo, name);
    // (There already: the server ended as it had set it, before it noted so.)
    if (tip === null || tip === next || (at === 1 && moves && tip === brought))
      return { branch: name, at: tip };
  }
  throw new Error(`${NAMES_MAX} branches with a name like ${branch} already exist.`);
}

/** The name the person commits with in a repository, as its settings and theirs say; where nothing does, the agent's. */
async function personIn(
  repo: string,
  agent: Agent,
): Promise<readonly (readonly [name: "name" | "email", value: string])[]> {
  const own = { ...process.env, LC_ALL: "C" };
  const said = async (name: string) =>
    (await tryGit(["-C", repo, "config", "--get", `user.${name}`], own)).out;
  const [name, email] = await Promise.all([said("name"), said("email")]);
  return name === "" || email === ""
    ? [
        ["name", agent.name],
        ["email", `${agent.id}@localhost`],
      ]
    : [
        ["name", name],
        ["email", email],
      ];
}
