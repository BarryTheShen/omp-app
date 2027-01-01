import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { programFolders, wallArguments } from "./bwrap";
import { whyNoWall } from "./check";
import { notAsMeant } from "./places";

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
  /** Folders of the person's programs. */
  readonly path?: readonly string[];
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
    changed: [],
  };
  const sessions = join(agentDir, "sessions/-scout");
  const run = join(home, "../run/host.d");
  for (const folder of [spec.folder, spec.ownHome, spec.ownOmp, spec.made, sessions, run])
    await mkdir(folder, { recursive: true });
  const build = () =>
    wallArguments({
      spec,
      run,
      sessions,
      program: [],
      made: [[spec.made, spec.made]],
      env: {
        PATH: [
          "/usr/local/bin:/usr/bin:/bin",
          ...(can.path ?? []).map((path) => join(home, path)),
        ].join(":"),
        LANG: "C.UTF-8",
        SECRET_TOKEN: "s3cret",
      },
    });
  /** Both its streams together. */
  const say = async (command: string, { args } = build()): Promise<string> => {
    const ran = Bun.spawn(["bwrap", ...args, "--", "sh", "-c", `exec 2>&1; ${command}`], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    });
    return (await ran.stdout.text()).trim();
  };
  /** The first place behind the wall where something else stands than was meant. */
  const wrong = async (built = build()): Promise<string | null> =>
    notAsMeant(built.meant, await say("cat /proc/self/mountinfo", built));
  return { spec, sessions, build, say, wrong };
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

  walled("what it may change it changes, but not what git keeps there", async () => {
    const { home, say, wrong } = await rig({ writes: ["project"] });
    expect(await wrong()).toBeNull();
    expect(await say(`echo two > ${home}/project/a.ts && cat ${home}/project/a.ts`)).toBe("two");
    expect(await readFile(join(home, "project/a.ts"), "utf8")).toBe("two\n");
    expect(await say(`echo x >> ${home}/project/.git/config`)).toContain("Read-only");
    expect(await say(`mkdir ${home}/project/.git/modules`)).toContain("Read-only");
    expect(await say(`mv ${home}/project/.git ${home}/project/old`)).toContain("busy");
  });

  walled("nor in the repositories further down, which stay where they are", async () => {
    const { home } = await rig();
    const files = {
      "all my work/app/.git/config": "[core]\n",
      "all my work/app/a.ts": "one",
      "all my work/copies/one/.git": "gitdir: ../../app/.git/worktrees/one\n",
      "all my work/plain/b.ts": "one",
      "store.git/HEAD": "ref: refs/heads/main\n",
      "store.git/objects/x": "",
      "store.git/refs/x": "",
    };
    for (const [name, text] of Object.entries(files)) await Bun.write(join(home, name), text);
    const writes = ["all my work", "store.git"];
    const { say, wrong } = await walledIn(home, { writes });
    expect(await wrong()).toBeNull();
    const work = `cd '${home}/all my work'`;
    expect(await say(`${work}; echo two > app/a.ts; mv plain other; cat app/a.ts other/b.ts`)).toBe(
      "two\none",
    );
    expect(await say(`${work}; echo x >> app/.git/config`)).toContain("Read-only");
    expect(await say(`${work}; echo x > copies/one/.git`)).toContain("Read-only");
    for (const folder of ["app", "copies", "copies/one"])
      expect(await say(`${work}; mv ${folder} away`)).toContain("busy");
    expect(await say(`echo x > ${home}/store.git/config`)).toContain("Read-only");
  });

  walled("a folder it may only read stays so in one it may change", async () => {
    const { home } = await rig();
    await Bun.write(join(home, "project/data/of/mine/c.txt"), "mine");
    await Bun.write(join(home, "project/data/of/its/d.txt"), "one");
    const can = { writes: ["project", "project/data/of/its"], reads: ["project/data"] };
    const { say, wrong } = await walledIn(home, can);
    expect(await wrong()).toBeNull();
    expect(await say(`cd ${home}/project/data/of; echo x > mine/c.txt`)).toContain("Read-only");
    expect(await say(`mv ${home}/project/data ${home}/project/old`)).toContain("busy");
    expect(await say(`cd ${home}/project/data/of; echo two > its/d.txt; cat its/d.txt`)).toBe(
      "two",
    );
  });

  walled("by a link it left nothing comes in, and nothing is made outside", async () => {
    const { home, say } = await rig({ writes: ["project"], path: ["tool/bin"] });
    await Bun.write(join(home, "tool/bin/tool"), "");
    await mkdir(join(home, "photos"));
    await say(`ln -s ../.ssh ${home}/project/data`);
    const named = await walledIn(home, { writes: ["project"], reads: ["project/data"] });
    expect(named.build).toThrow(`${join(home, "project/data")} is a link on the way to`);
    // In its own home, where the person's programs stand: they are left out.
    await say(`mv ${home}/tool ${home}/old; ln -s /oldroot${home}/photos ${home}/tool`);
    expect(await say("echo it starts")).toBe("it starts");
    expect(await readdir(join(home, "photos"))).toEqual([]);
    // Nor a folder that is named later.
    await say(`ln -s /oldroot${home}/photos ${home}/notes`);
    expect((await walledIn(home, { reads: ["notes"] })).build).toThrow(
      "is a link, but the app needs its own folder there.",
    );
  });

  walled("a folder that became a link as the wall was built is noticed", async () => {
    const { home, say } = await rig();
    await Bun.write(join(home, "project/data/a.txt"), "one");
    const can = { writes: ["project"], reads: ["project/data"] };
    const { build, wrong } = await walledIn(home, can);
    await say(`mkdir ${home}/.ssh`);
    const built = build();
    await rename(join(home, "project/data"), join(home, "project/old"));
    await symlink("../.ssh", join(home, "project/data"));
    expect(await wrong(built)).toBe(join(home, "project/data"));
  });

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
  // Behind a wall, which only Linux has: Windows parts the folders of a PATH otherwise.
  if (process.platform === "win32") return;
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
