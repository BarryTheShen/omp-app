import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";

let root = "";
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "own-environment-")));
});
afterAll(() => removeTree(root));

test("the .env of the folder the command is started in is not read, the user's own is", async () => {
  const [home, project] = [join(root, "home"), join(root, "project")];
  await mkdir(home);
  await mkdir(project);
  await writeFile(join(home, ".env"), "OF_THE_USER=1\n");
  await writeFile(join(project, ".env"), "OMP_APP_CHAT_HOST_BIN=./theirs\nOF_THE_USER=2\n");
  const command = join(root, "command.ts");
  await writeFile(
    command,
    `import ${JSON.stringify(join(import.meta.dir, "own-environment.ts"))};
import { $env, getProjectDir } from ${JSON.stringify(Bun.resolveSync("@oh-my-pi/pi-utils", import.meta.dir))};
const { OMP_APP_CHAT_HOST_BIN, OF_THE_USER } = $env;
console.log(JSON.stringify([OMP_APP_CHAT_HOST_BIN ?? null, OF_THE_USER, process.cwd(), getProjectDir()]));
`,
  );
  // As the compiled command starts: Bun itself reads no \`.env\` of the folder.
  const run = Bun.spawnSync([process.execPath, "--no-env-file", command], {
    cwd: project,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      USERPROFILE: home,
      SystemRoot: process.env.SystemRoot,
    },
  });
  expect(run.stderr.toString()).toBe("");
  const [program, ofTheUser, here, projectDir] = JSON.parse(run.stdout.toString());
  expect([program, ofTheUser, here]).toEqual([null, "1", project]);
  // omp leaves `/private` out of a Mac's paths.
  expect(await realpath(projectDir)).toBe(project);
});
