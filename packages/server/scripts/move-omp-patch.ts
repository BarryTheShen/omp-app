#!/usr/bin/env bun
/**
 * Carries the app's changes to omp (`patches/@oh-my-pi%2F<package>@<version>.patch`) over to another omp release, once the
 * `@oh-my-pi/*` pins are moved to it: bun applies a patch to the one version it names, and to any other silently none.
 * Run from the repository's root; it installs the packages.
 *
 *   bun packages/server/scripts/move-omp-patch.ts <old version> <new version>
 *
 * Exit 0 when the patches are for the new release now (or there are none), 2 when the changes no longer fit it: port them
 * by hand (the output names the places), or drop a patch when omp has mended what it was for.
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { $ } from "bun";

const [from, to] = process.argv.slice(2);
if (from === undefined || to === undefined) {
  console.error("usage: move-omp-patch.ts <old version> <new version>");
  process.exit(1);
}
const patchFile = (name: string, version: string) =>
  `patches/${name.replace("/", "%2F")}@${version}.patch`;

type Manifest = { patchedDependencies?: Record<string, string> };
const manifest = JSON.parse(await readFile("package.json", "utf8")) as Manifest;
const named = manifest.patchedDependencies ?? {};
const isMoved = (key: string) => key.startsWith("@oh-my-pi/") && key.endsWith(`@${from}`);
/** omp's packages the app changes. */
const packages = Object.keys(named)
  .filter(isMoved)
  .map((key) => key.slice(0, -`@${from}`.length));

/** Names omp's patches in package.json for `version`, or none, and installs. */
async function install(version: string | undefined): Promise<void> {
  const others = Object.entries(named).filter(([key]) => !isMoved(key));
  const moved = packages.map((name) => [`${name}@${version}`, patchFile(name, `${version}`)]);
  manifest.patchedDependencies = Object.fromEntries(
    [...others, ...(version === undefined ? [] : moved)].sort(([a = ""], [b = ""]) =>
      a < b ? -1 : 1,
    ),
  );
  await writeFile("package.json", `${JSON.stringify(manifest, null, 2)}\n`);
  await $`bun install`.quiet();
}

/** The patch of a package as it is for the new release, wherever its places have moved to; the reason when it does not fit. */
async function moved(name: string): Promise<{ patch: string } | { misfit: string }> {
  const patch = await readFile(patchFile(name, `${from}`), "utf8");
  const files = [...patch.matchAll(/^\+\+\+ b\/(.+)$/gm)].map((match) => match[1] as string);
  const work = await mkdtemp(join(tmpdir(), "omp-patch-"));
  try {
    for (const file of files)
      for (const side of ["a", "b"]) {
        await mkdir(dirname(join(work, side, file)), { recursive: true });
        await cp(join("packages/server/node_modules", name, file), join(work, side, file));
      }
    await writeFile(join(work, "old.patch"), patch);
    const laid =
      await $`patch -p1 --batch --forward --no-backup-if-mismatch -d ${join(work, "b")} -i ${join(work, "old.patch")}`
        .nothrow()
        .quiet();
    if (laid.exitCode !== 0) return { misfit: `${laid.stdout}${laid.stderr}` };
    const { stdout } = await $`git diff --no-index --no-color a b`.cwd(work).nothrow().quiet();
    return {
      patch: stdout
        .toString()
        .replace(/^diff --git a\/a\/(\S+) b\/b\/(\S+)$/gm, "diff --git a/$1 b/$2")
        .replace(/^--- a\/a\//gm, "--- a/")
        .replace(/^\+\+\+ b\/b\//gm, "+++ b/"),
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (packages.length === 0) {
  await $`bun install`;
  console.log("omp has no patch of the app's");
  process.exit(0);
}
// The release as omp published it, for the changes to be laid over.
await install(undefined);
const results = await Promise.all(packages.map(async (name) => ({ name, ...(await moved(name)) })));
const misfits = results.flatMap((each) =>
  "misfit" in each
    ? [`the app's changes to ${each.name} ${from} do not fit ${to}:\n${each.misfit}`]
    : [],
);
if (misfits.length > 0) {
  console.error(misfits.join("\n"));
  process.exit(2);
}
for (const each of results) {
  await rm(patchFile(each.name, from));
  if ("patch" in each) await writeFile(patchFile(each.name, to), each.patch);
}
await install(to);
console.log(`the app's changes to omp are laid over ${to}: ${packages.join(", ")}`);
