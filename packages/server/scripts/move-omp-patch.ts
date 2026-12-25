#!/usr/bin/env bun
/**
 * Carries the app's changes to omp (`patches/@oh-my-pi%2Fpi-coding-agent@<version>.patch`) over to another omp release,
 * once the `@oh-my-pi/*` pins are moved to it: bun applies a patch to the one version it names, and to any other
 * silently none. Run from the repository's root; it installs the packages.
 *
 *   bun packages/server/scripts/move-omp-patch.ts <old version> <new version>
 *
 * Exit 0 when the patch is for the new release now (or there is none), 2 when the changes no longer fit it: port them by
 * hand (the output names the places), or drop the patch when omp has mended what it was for.
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { $ } from "bun";

const PACKAGE = "@oh-my-pi/pi-coding-agent";
const [from, to] = process.argv.slice(2);
if (from === undefined || to === undefined) {
  console.error("usage: move-omp-patch.ts <old version> <new version>");
  process.exit(1);
}
const patchFile = (version: string) => `patches/${PACKAGE.replace("/", "%2F")}@${version}.patch`;

type Manifest = { patchedDependencies?: Record<string, string> };
/** package.json with the patch named for `version`, or for none. */
async function name(version: string | undefined): Promise<boolean> {
  const manifest = JSON.parse(await readFile("package.json", "utf8")) as Manifest;
  const { [`${PACKAGE}@${from}`]: had, ...others } = manifest.patchedDependencies ?? {};
  const named = version === undefined ? {} : { [`${PACKAGE}@${version}`]: patchFile(version) };
  manifest.patchedDependencies = Object.fromEntries(
    Object.entries({ ...others, ...named }).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  await writeFile("package.json", `${JSON.stringify(manifest, null, 2)}\n`);
  return had !== undefined;
}

const patch = await readFile(patchFile(from), "utf8").catch(() => undefined);
if (!(await name(undefined)) || patch === undefined) {
  await $`git checkout -q package.json`.nothrow();
  await $`bun install`;
  console.log("omp has no patch of the app's");
  process.exit(0);
}
// The release as omp published it, then with the changes laid over it, wherever their places have moved to.
await $`bun install`.quiet();
const files = [...patch.matchAll(/^\+\+\+ b\/(.+)$/gm)].map((match) => match[1] as string);
const work = await mkdtemp(join(tmpdir(), "omp-patch-"));
try {
  for (const file of files)
    for (const side of ["a", "b"]) {
      await mkdir(dirname(join(work, side, file)), { recursive: true });
      await cp(join("packages/server/node_modules", PACKAGE, file), join(work, side, file));
    }
  await writeFile(join(work, "old.patch"), patch);
  const laid =
    await $`patch -p1 --batch --forward --no-backup-if-mismatch -d ${join(work, "b")} -i ${join(work, "old.patch")}`
      .nothrow()
      .quiet();
  if (laid.exitCode !== 0) {
    console.error(
      `the app's changes to omp ${from} do not fit ${to}:\n${laid.stdout}${laid.stderr}`,
    );
    process.exit(2);
  }
  const { stdout } = await $`git diff --no-index --no-color a b`.cwd(work).nothrow().quiet();
  const moved = stdout
    .toString()
    .replace(/^diff --git a\/a\/(\S+) b\/b\/(\S+)$/gm, "diff --git a/$1 b/$2")
    .replace(/^--- a\/a\//gm, "--- a/")
    .replace(/^\+\+\+ b\/b\//gm, "+++ b/");
  await rm(patchFile(from));
  await writeFile(patchFile(to), moved);
} finally {
  await rm(work, { recursive: true, force: true });
}
await name(to);
await $`bun install`.quiet();
console.log(`the app's changes to omp are laid over ${to}: ${files.length} files`);
