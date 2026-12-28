import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { installNativeAddon } from "../../scripts/native-addon";
import { removeTree } from "../modules/A1/fs/remove-tree";

let root = "";
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "own-environment-")));
});
afterAll(() => removeTree(root));

const omps = (file: string): string =>
  JSON.stringify(Bun.resolveSync(`@oh-my-pi/pi-utils/${file}`, import.meta.dir));

/** How the command runs: by Bun from its source, or compiled as the package's is. Bun itself reads no `.env` in either. */
const FORMS = {
  "from source": async (source: string) => [process.execPath, "--no-env-file", source],
  compiled: async (source: string) => {
    const outfile = join(root, process.platform === "win32" ? "command.exe" : "command");
    await Bun.build({
      entrypoints: [source],
      target: "bun",
      compile: { outfile, autoloadBunfig: false, autoloadDotenv: false },
    });
    // On Windows omp asks its native addon for a folder's long name as soon as it loads.
    await installNativeAddon(
      dirname(dirname(Bun.resolveSync("@oh-my-pi/pi-coding-agent/cli", import.meta.dir))),
      root,
    );
    return [outfile];
  },
};

test.each(Object.entries(FORMS))(
  "%s: the .env of the folder the command is started in is not read, the user's own is and is known as omp's",
  async (form, commandOf) => {
    const place = join(root, form.replace(" ", "-"));
    const [home, project] = [join(place, "home"), join(place, "project")];
    await mkdir(home, { recursive: true });
    await mkdir(project);
    await writeFile(join(home, ".env"), "OF_THE_USER=1\nGIVEN=2\n");
    await writeFile(join(project, ".env"), "OMP_APP_CHAT_HOST_BIN=./theirs\nOF_THE_USER=2\n");
    const source = join(place, "command.ts");
    await writeFile(
      source,
      `import { OMPS_OWN } from ${JSON.stringify(join(import.meta.dir, "own-environment.ts"))};
import { $env } from ${omps("env.js")};
import { getProjectDir } from ${omps("dirs.js")};
const { OMP_APP_CHAT_HOST_BIN, OF_THE_USER, GIVEN } = $env;
console.log(JSON.stringify({
  read: [OMP_APP_CHAT_HOST_BIN ?? null, OF_THE_USER, GIVEN],
  omps: OMPS_OWN,
  here: process.cwd(),
  projectDir: getProjectDir(),
}));
`,
    );
    const run = Bun.spawnSync(await commandOf(source), {
      cwd: project,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        USERPROFILE: home,
        SystemRoot: process.env.SystemRoot,
        GIVEN: "1",
      },
    });
    expect(run.stderr.toString()).toBe("");
    const { projectDir, ...told } = JSON.parse(run.stdout.toString());
    // What it was started with stays, and is not omp's.
    expect(told).toEqual({ read: [null, "1", "1"], omps: ["OF_THE_USER"], here: project });
    // omp leaves `/private` out of a Mac's paths.
    expect(await realpath(projectDir)).toBe(project);
  },
  60_000,
);
