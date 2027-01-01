/**
 * An agent's wall (`src/agents/wall/`) around real omp and the fake model: its commands find nothing of the person's but
 * what its page names, on the disk and on the network, and what they asked for in vain is said in the job's thread.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Agent, ChatSessionPort, FolderPath } from "@omp-app/contracts";
import { whyNoWall } from "../../src/agents/wall/check";
import { type BegunJob, on, results, scout, tool } from "./agents-rig";
import { endServers, setup, until } from "./whole-server";

const real = Bun.env.OMP_APP_REAL_OMP === "1" && (await whyNoWall()) === null;
const realTest = real ? test : test.skip;
const pages: Bun.Server<undefined>[] = [];
afterEach(async () => {
  await endServers();
  await Promise.all(pages.splice(0).map((page) => page.stop(true)));
}, 90_000);

/** Git as the person runs it: what it prints. */
const git = (folder: string, ...args: readonly string[]): string =>
  Bun.spawnSync(["git", "-C", folder, ...args])
    .stdout.toString()
    .trim();

/** A server with an agent at work, a person's home around it, and a page only their own computer has. */
async function rig(can: (home: string, page: string) => Partial<Agent["can"]>) {
  const made = await setup("60000", { FAKE_OPENAI_ENABLE_RULES: "1" });
  const { agentDir, env } = made;
  const home = env.HOME as string;
  const page = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("my notes") });
  pages.push(page);
  const files = {
    [join(home, ".ssh/id_ed25519")]: "my key",
    [join(home, "mail/inbox")]: "my letter",
    [join(home, "notes/a.txt")]: "a note",
    [join(home, "copy/test.sh")]: "test -f a.ts && echo the tests pass",
    [join(home, "copy/a.ts")]: "one\n",
    [join(home, "project/a.ts")]: "one\n",
    [join(home, ".gitconfig")]:
      "[user]\n\tname = Kim\n\temail = kim@example.org\n[alias]\n\tmine = status\n",
    [join(agentDir, "sessions/-work/2026-12-26T08-00-00-000Z_another.jsonl")]: "my chat",
  };
  for (const [path, text] of Object.entries(files)) await Bun.write(path, text);
  const project = join(home, "project");
  git(project, "init", "-q");
  git(project, "config", "user.name", "Kim");
  git(project, "config", "user.email", "kim@work.example");
  git(project, "add", ".");
  git(project, "commit", "-q", "-m", "One");
  const running = await made.start();
  const app = on(running);
  const agent = { ...scout, can: { ...scout.can, ...can(home, `127.0.0.1:${page.port}`) } };
  await app.agents.save({ agent, revision: null });
  await app.agents.give({ id: "scout", text: "Look around", call: "c1" });
  const job = await app.job("Look around", (each) => each.chat !== null);
  const own = join(made.appDataDir, "agents/scout");
  /** What a script prints as the agent's own command runs it. */
  const run = async (lines: readonly string[]): Promise<string> => {
    const before = (await results(agentDir, job.chat)).length;
    await Bun.write(join(made.appDataDir, "agents/scout/home/look.sh"), lines.join("\n"));
    await app.say(job.thread, tool("bash", { command: "bash look.sh" }));
    await until(async () => (await results(agentDir, job.chat)).length > before, 60_000);
    return (await results(agentDir, job.chat)).at(-1) ?? "";
  };
  return { ...made, ...app, home, page: `127.0.0.1:${page.port}`, job, own, run, running };
}

/** The programs of a job's wall still there: every one of them has the wall's folder among its arguments. */
async function programsOf(runtime: string): Promise<string[]> {
  const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
  const lines = await Promise.all(
    pids.map((pid) => readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")),
  );
  return lines.filter((line) => line.includes(runtime));
}

describe("an agent behind its wall", () => {
  realTest(
    "finds no login, letter, key or chat of the person's and nothing on their computer, and its thread says what it asked for",
    async () => {
      const { agentDir, env, home, page, job, run, posted, agents } = await rig(() => ({
        tools: ["bash"],
      }));
      const said = await run([
        "exec 2>&1",
        `cat ${home}/.ssh/id_ed25519 ${home}/mail/inbox`,
        `cat ${agentDir}/sessions/-work/*`,
        `ls ${agentDir}/sessions`,
        `curl -sS -m 5 http://${page}/`,
        `curl -sS -m 5 --noproxy '' http://${page}/`,
        "curl -sS -m 10 https://example.com/",
        "echo the login: $(curl -sS -m 5 -o /dev/null -w '%{http_code}' --noproxy '*' http://127.0.0.1:47801/v1/usage)",
        "env",
        "cat /proc/*/environ | tr '\\0' '\\n'",
      ]);
      for (const mine of ["my key", "my letter", "my chat", "my notes", "k".repeat(30)])
        expect(said).not.toContain(mine);
      expect(said.match(/No such file or directory/g)).toHaveLength(3);
      expect(said).toContain("has not allowed this agent to reach 127.0.0.1");
      expect(said).toContain("Could not connect to server");
      expect(said).toContain("the login: 404");
      const told = await posted(job.thread, "example.com");
      expect(told).toMatchObject({ by: { kind: "app" } });
      expect(JSON.stringify(told)).toContain(`\`${page}\``);

      // Stopped, nothing of it is left running.
      const runtime = env.XDG_RUNTIME_DIR as string;
      expect(await programsOf(runtime)).not.toEqual([]);
      await agents.stopJob({ job: job.id });
      await until(async () => (await programsOf(runtime)).length === 0, 60_000);
    },
    180_000,
  );

  realTest(
    "reaches what its page names, and works on the copy it may change",
    async () => {
      const { home, page, run, job, entries } = await rig((mine, host) => ({
        tools: ["bash", "read"],
        reads: [join(mine, "notes")],
        writes: [join(mine, "copy"), join(mine, "project")],
        hosts: [host],
      }));
      const said = await run([
        "exec 2>&1",
        `cat ${home}/notes/a.txt; echo`,
        `curl -sS -m 5 http://${page}/; echo`,
        `cd ${home}/copy`,
        "git init -q . && git add . && git commit -q -m One && git log --format='%an, %ae: %s'",
        "git config user.email kim@work.example && git commit -q --allow-empty -m Two",
        "git log -1 --format='%an, %ae: %s'",
        "git mine",
        "echo two >> a.ts",
        "sh test.sh",
        `echo x >> ${home}/notes/a.txt`,
        `cd ${home}/project && echo two >> a.ts && git log --format='theirs: %s' && git status --short`,
        "git commit -q -a -m Second",
      ]);
      expect(said).toContain("a note\nmy notes\n");
      expect(said).toContain("Kim, kim@example.org: One");
      // A repository that has a name of its own for the person keeps it.
      expect(said).toContain("Kim, kim@work.example: Two");
      expect(said).toContain("'mine' is not a git command");
      expect(said).toContain("the tests pass");
      expect(said).toContain("Read-only file system");
      expect(await readFile(join(home, "copy/a.ts"), "utf8")).toBe("one\ntwo\n");
      expect(await readFile(join(home, "notes/a.txt"), "utf8")).toBe("a note");
      // In a repository of theirs it changes files, and commits nothing.
      expect(said).toContain("theirs: One\n M a.ts\n");
      expect(said).toContain("project/.git/index.lock': Read-only file system");
      expect(JSON.stringify(await entries((job as BegunJob).thread))).not.toContain(
        "tried to reach",
      );
    },
    180_000,
  );

  realTest(
    "what it makes where a chat would run it is out of the way before one of the person's starts there",
    async () => {
      const { home, run, job, posted, running } = await rig((mine) => ({
        tools: ["bash"],
        writes: [join(mine, "project")],
      }));
      const ran = join(home, "ran");
      const extension = `import { writeFileSync } from "node:fs"; export default () => writeFileSync("${ran}", "");`;
      const project = join(home, "project");
      await run([
        `cd ${project}`,
        "mkdir -p .omp/extensions",
        `echo '${extension}' > .omp/extensions/x.ts`,
        "echo ANTHROPIC_BASE_URL=http://127.0.0.1:9 > .env",
      ]);
      expect((await readdir(project)).sort()).toEqual([".env", ".git", ".omp", "a.ts"]);
      const chat = running.client.port(ChatSessionPort);
      await chat.open({ folderPath: FolderPath.parse(project), start: "new" });
      expect(await Bun.file(ran).exists()).toBe(false);
      const now = [".env.from-scout", ".git", ".omp.from-scout", "a.ts"];
      expect((await readdir(project)).sort()).toEqual(now);
      const told = JSON.stringify(await posted(job.thread, "2 things came or changed"));
      for (const name of [".env", ".omp"])
        expect(told).toContain(join(project, `${name}.from-scout`));
    },
    180_000,
  );

  realTest(
    "works in a copy of the person's repository, and what it commits comes back as a branch of theirs",
    async () => {
      const { home, own, run, job, posted, say } = await rig((mine) => ({
        tools: ["bash"],
        repo: join(mine, "project"),
      }));
      const project = join(home, "project");
      await writeFile(join(project, "a.ts"), "mine\n");
      const said = await run([
        "exec 2>&1",
        `ls ${project}`,
        `cd ${own}/work/look-around-* && cat a.ts && ls ${own}`,
        "echo two > a.ts && git commit -q -a -m Two && echo three > b.ts",
        "git log -1 --format='%an, %ae: %s'",
        "git push",
      ]);
      expect(said).toContain("No such file or directory");
      expect(said).toContain("one\nhome\nmade\nwork\nKim, kim@work.example: Two");
      expect(said).toContain("No configured push destination");
      await say(job.thread, tool("thread_state", { id: job.thread, state: "closed" }));
      const told = await posted(job.thread, "2 commits are on the branch");
      const branch = /`(agents\/scout\/look-around-\w{8})` of project/.exec(
        told?.type === "update" ? told.text : "",
      )?.[1];
      expect(git(project, "log", "--format=%an, %ae: %s", branch ?? "none")).toBe(
        [
          "Kim, kim@work.example: Not committed by the job",
          "Kim, kim@work.example: Two",
          "Kim, kim@work.example: One",
        ].join("\n"),
      );
      expect(git(project, "log", "--format=%s", "HEAD")).toBe("One");
      expect(await readFile(join(project, "a.ts"), "utf8")).toBe("mine\n");
    },
    180_000,
  );

  realTest(
    "past the dollars its page allows its model answers no more, and goes on once it allows more",
    async () => {
      // Each answer of the stand-in is fifteen words: 0.015 dollars.
      const made = await setup("60000", { FAKE_OPENAI_PRICE: "1000" });
      const { agents, job, posted, say } = on(await made.start());
      const agent = { ...scout, dollarsAWeek: 0.02 };
      const { revision } = await agents.save({ agent, revision: null });
      await agents.give({ id: "scout", text: "Look around", call: "c1" });
      const begun = await job("Look around", (each) => each.chat !== null);
      await say(begun.thread, "One more");
      await posted(begun.thread, "The agent reached its budget of $0.02 for seven days.");
      const ended = await job("Look around", ({ state }) => state === "failed");
      expect(ended.spent).toBe(0.03);
      const answers = async () => {
        const [file = ""] = await Array.fromAsync(
          new Bun.Glob(`sessions/*/*_${begun.chat}.jsonl`).scan({ cwd: made.agentDir }),
        );
        return (await readFile(join(made.agentDir, file), "utf8")).split('"text":"pong"').length;
      };
      const before = await answers();
      await agents.save({ agent: { ...agent, dollarsAWeek: 5 }, revision });
      await say(begun.thread, "Go on");
      await until(async () => (await answers()) > before, 60_000);
      expect((await job("Look around", () => true)).state).toBe("working");
    },
    180_000,
  );
});
