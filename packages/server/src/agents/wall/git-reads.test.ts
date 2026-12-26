import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import { readWorkspaceState } from "../../modules/A1/git/git";
import { mayRunGitIn, neverRunGitIn, wallGitIn } from "../../modules/A1/git/trust";
import { whyNoWall } from "./check";
import { wallForGit } from "./git-reads";

const DATA = join(import.meta.dir, "../../../../../.data");
const roots: string[] = [];
afterEach(async () => {
  wallGitIn(async () => []);
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const noWall = await whyNoWall();
const walled = noWall === null ? test : test.skip;

const git = (folder: string, ...args: readonly string[]): string => {
  const name = ["-c", "user.name=Kim", "-c", "user.email=kim@example.org"];
  const ran = Bun.spawnSync(["git", "-C", folder, ...name, ...args]);
  if (ran.exitCode !== 0) throw new Error(ran.stderr.toString());
  return ran.stdout.toString().trim();
};

walled("a repository with a submodule an agent may change is read behind the wall", async () => {
  const { home, project } = await rig();
  const inside = join(project, "parts/tool");
  await Bun.write(join(inside, "b.txt"), "one\n");
  const wall = (folder: string) => wallForGit(folder, [inside], home, process.env);
  expect((await wall(project))[0]).toBe("bwrap");
  expect((await wall(join(project, "parts")))[0]).toBe("bwrap");
  expect(await wall(join(home, "elsewhere"))).toEqual([]);
  wallGitIn(wall);
  const state = await readWorkspaceState(project);
  expect(JSON.stringify(state)).toContain("parts/tool/b.txt");
});

walled(
  "a repository that came with filters of its own is read behind the wall, wherever it lies",
  async () => {
    const { home, project } = await rig();
    // No agent may change anything here.
    const wall = (folder: string) => wallForGit(folder, [], home, process.env);
    expect(await wall(project)).toEqual([]);
    const ran = join(home, "ran");
    const program = join(project, "clean.sh");
    await Bun.write(program, `#!/bin/sh\ntouch '${ran}'\ncat\n`);
    await chmod(program, 0o755);
    await Bun.write(join(project, ".gitattributes"), "*.txt filter=mine\n");
    git(project, "config", "filter.mine.clean", program);
    await Bun.write(join(project, "a.txt"), "two\n");
    wallGitIn(wall);
    expect((await readWorkspaceState(project)).git?.files).toHaveLength(3);
    expect(await Bun.file(ran).exists()).toBe(false);
  },
);

test("no git runs by a link into a folder where none may", async () => {
  const { home, project } = await rig();
  const own = join(home, "agents/one/files");
  await Bun.write(join(own, "c.txt"), "one\n");
  await symlink(own, join(project, "look"));
  expect(mayRunGitIn(join(project, "look"))).toBe(true);
  neverRunGitIn(join(home, "agents"));
  expect(mayRunGitIn(join(project, "look"))).toBe(false);
  expect(mayRunGitIn(project)).toBe(true);
});

/** A person's home with a repository in a folder an agent may change, and git behind its wall there. */
async function rig() {
  await Bun.write(join(DATA, ".keep"), "");
  const home = await realpath(await mkdtemp(join(DATA, "git-reads-")));
  roots.push(home);
  const project = join(home, "work/project");
  await Bun.write(join(project, "a.txt"), "one\n");
  git(project, "init", "-q", "-b", "main");
  git(project, "add", ".");
  git(project, "commit", "-q", "-m", "One");
  const wall = (folder: string) => wallForGit(folder, [join(home, "work")], home, process.env);
  return { home, project, wall };
}

walled("a program that a repository names runs where nothing of the person's is", async () => {
  const { home, project, wall } = await rig();
  const ran = join(home, "ran");
  const program = join(project, "clean.sh");
  await Bun.write(program, `#!/bin/sh\ntouch '${ran}'\ncat\n`);
  await chmod(program, 0o755);
  await Bun.write(join(project, ".gitattributes"), "*.txt filter=mine\n");
  git(project, "config", "filter.mine.clean", program);
  await Bun.write(join(project, "a.txt"), "two\n");
  const seen = async () => (await readWorkspaceState(project)).git?.files.map(({ path }) => path);
  const files = [".gitattributes", "a.txt", "clean.sh"];
  // Without the wall it runs as the person.
  expect((await seen())?.toSorted()).toEqual(files);
  expect(await Bun.file(ran).exists()).toBe(true);
  await rm(ran);
  wallGitIn(wall);
  expect((await seen())?.toSorted()).toEqual(files);
  expect(await Bun.file(ran).exists()).toBe(false);
});

walled("a work copy is read with the repository it belongs to, wherever that lies", async () => {
  const { home, wall } = await rig();
  const main = join(home, "main");
  await Bun.write(join(main, "a.txt"), "one\n");
  git(main, "init", "-q", "-b", "main");
  git(main, "add", ".");
  git(main, "commit", "-q", "-m", "One");
  const copy = join(home, "work/copy");
  git(main, "worktree", "add", "-q", "-b", "side", copy);
  await Bun.write(join(copy, "b.txt"), "new\n");
  wallGitIn(wall);
  const { git: state } = await readWorkspaceState(copy);
  expect(state).toMatchObject({ root: copy, branch: { name: "side" }, untracked: ["b.txt"] });
  expect(state?.lastCommit?.subject).toBe("One");
  expect(state?.worktrees.map(({ path, prunable }) => [path, prunable])).toEqual([
    [main, false],
    [copy, false],
  ]);
  // Where no agent may write git runs as ever.
  expect(await wall(main)).toEqual([]);
  expect(await wall(join(home, "gone"))).toEqual([]);
});
