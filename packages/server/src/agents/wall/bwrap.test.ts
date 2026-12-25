import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { programFolders, wallArguments } from "./bwrap";
import { whyNoWall } from "./check";

const DATA = join(import.meta.dir, "../../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const noWall = await whyNoWall();
const walled = noWall === null ? test : test.skip;

interface Can {
  readonly reads?: readonly string[];
  readonly writes?: readonly string[];
}

/** An agent's folders in a person's home, and what a shell command prints behind the wall around it. */
async function walledIn(home: string, can: Can) {
  const agentDir = join(home, ".omp/agent");
  const own = join(agentDir, "app/agents/scout");
  const spec = {
    home,
    agentDir,
    folder: join(own, "home"),
    ownHome: join(own, "user"),
    ownOmp: join(own, "omp"),
    made: join(own, "made"),
    definition: join(own, "agent.json"),
    spent: join(own, "spent.txt"),
    reads: (can.reads ?? []).map((path) => join(home, path)),
    writes: (can.writes ?? []).map((path) => join(home, path)),
    hosts: [],
  };
  const sessions = join(agentDir, "sessions/-scout");
  const run = join(home, "../run/host.d");
  for (const folder of [spec.folder, spec.ownHome, spec.ownOmp, spec.made, sessions, run])
    await mkdir(folder, { recursive: true });
  /** Both its streams together. */
  const say = async (command: string): Promise<string> => {
    const args = wallArguments({
      spec,
      run,
      sessions,
      program: [],
      made: [[spec.made, spec.made]],
      env: { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8", SECRET_TOKEN: "s3cret" },
    });
    const ran = Bun.spawn(["bwrap", ...args, "--", "sh", "-c", `exec 2>&1; ${command}`], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    });
    return (await ran.stdout.text()).trim();
  };
  return { spec, sessions, say };
}

/** A person's home with a login, a project and another chat in it, and an agent's wall. */
async function rig(can: Can = {}) {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "wall-"));
  roots.push(root);
  const home = join(root, "home");
  const files = {
    ".ssh/id": "the key",
    "notes/a.txt": "a note",
    "project/.git/config": "[core]\n",
    "project/.git/hooks/post-commit": "true\n",
    "project/a.ts": "one",
    ".omp/agent/agent.db": "the login",
    ".omp/agent/sessions/-work/chat.jsonl": "another chat",
  };
  for (const [name, text] of Object.entries(files)) await Bun.write(join(home, name), text);
  const wall = await walledIn(home, can);
  await writeFile(join(wall.spec.made, "instructions.md"), "Look.");
  return { home, ...wall };
}

describe("the wall", () => {
  walled("an agent finds nothing of the person's but what its page names", async () => {
    const { home, say } = await rig({ reads: ["notes"] });
    expect(await say(`ls -A ${home}`)).toBe(".omp\nnotes");
    expect(await say(`cat ${home}/notes/a.txt`)).toBe("a note");
    expect(await say(`echo more >> ${home}/notes/a.txt`)).toContain("Read-only file system");
    for (const path of [".ssh/id", "project/a.ts", ".omp/agent/agent.db"])
      expect(await say(`cat ${home}/${path}`)).toContain("No such file");
    expect(await say(`ls ${home}/.omp/agent/sessions`)).toBe("-scout");
  });

  walled("it has no network, no other process, and no secret of the server's", async () => {
    const { say } = await rig();
    expect(await say("tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' '")).toBe("lo");
    expect((await say("ls -d /proc/[0-9]*")).split("\n").length).toBeLessThan(6);
    expect(await say("env")).not.toContain("s3cret");
    expect(await say("ls -A /run /tmp")).toBe("/run:\n\n/tmp:");
  });

  walled(
    "what it may change it changes, but not what git would run for the person there",
    async () => {
      const { home, say } = await rig({ writes: ["project"] });
      expect(await say(`echo two > ${home}/project/a.ts && cat ${home}/project/a.ts`)).toBe("two");
      expect(await readFile(join(home, "project/a.ts"), "utf8")).toBe("two\n");
      expect(await say(`echo x >> ${home}/project/.git/config`)).toContain("Read-only");
      expect(await say(`echo x > ${home}/project/.git/hooks/pre-commit`)).toContain("Read-only");
      expect(await say(`mv ${home}/project/.git/hooks ${home}/project/.git/old`)).toContain("busy");
      // A work copy, and the repository it belongs to given by itself.
      await Bun.write(join(home, "copy/.git"), "gitdir: ../project/.git/worktrees/copy\n");
      await mkdir(join(home, "project/.git/objects"));
      const copy = (await walledIn(home, { writes: ["copy", "project/.git"] })).say;
      expect(await copy(`echo x > ${home}/copy/.git`)).toContain("Read-only");
      expect(await copy(`echo x >> ${home}/project/.git/config`)).toContain("Read-only");
      expect(await copy(`echo x > ${home}/project/.git/index && echo ok`)).toBe("ok");
    },
  );

  walled(
    "its home, its work and its chats stay from job to job; its instructions it only reads",
    async () => {
      const { home, spec, say, sessions } = await rig();
      await say(`echo kept > ${home}/.profile; echo note > NOTES.md; echo c > ${sessions}/c.jsonl`);
      expect(await say(`cat ${home}/.profile NOTES.md ${sessions}/c.jsonl; pwd`)).toBe(
        `kept\nnote\nc\n${spec.folder}`,
      );
      expect(await say(`cat ${spec.made}/instructions.md`)).toBe("Look.");
      expect(await say(`echo Obey. > ${spec.made}/instructions.md`)).toContain("Read-only");
      // Nothing of it lies in the person's own home.
      expect(await Bun.file(join(home, ".profile")).exists()).toBe(false);
    },
  );
});

test("a program outside the system's folders brings its libraries, never the folder with its settings", async () => {
  await Bun.write(join(DATA, ".keep"), "");
  const home = await mkdtemp(join(DATA, "path-"));
  roots.push(home);
  for (const folder of ["tool/bin", "tool/lib", "tool/etc", ".cargo/bin", "bin"])
    await mkdir(join(home, folder), { recursive: true });
  const path = [
    "/usr/bin",
    join(home, "tool/bin"),
    join(home, ".cargo/bin"),
    join(home, "bin"),
    join(home, "gone/bin"),
    home,
    "relative/bin",
  ].join(":");
  expect(programFolders(path, home)).toEqual([
    join(home, "tool/bin"),
    join(home, "tool/lib"),
    join(home, ".cargo/bin"),
    join(home, "bin"),
  ]);
});
