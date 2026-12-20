/**
 * Publishes the iPhone app's JavaScript as an update over the air, on the server's own computer: the server serves it
 * (`packages/server/src/app-updates/route.ts`) to the paired phones whose installed build has the same runtime version.
 *
 *   bun apps/native/scripts/publish-update.ts --ipa <the installed build's .ipa> [--data <server data folder>]
 *
 * - The runtime version is the fingerprint of the app's native side (`expo-updates runtimeversion:resolve`); it must equal
 *   the one in the installed .ipa (its Expo.plist), or the phone would never take the update: a change of native code
 *   needs a new .ipa, and the script says so and stops.
 * - `expo export` makes the bundle and assets, `expo config` the public config the manifest carries; both go into a new
 *   folder `<data>/app-updates/<runtime>/<now, ms>/`, renamed into place whole, so the server never serves half of one.
 * - The newest five updates of a runtime are kept; each publish is a line in `<data>/app-updates/publish.log`.
 * Nothing goes over the network: the server signs each manifest with its key when it serves it.
 */
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { plistString } from "./plist";

const KEEP = 5;
/** Already compressed: images are served as they are (the server's `PACKED`). */
const PACKED = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

/**
 * A Brotli copy (`<file>.br`, best quality) beside each file the server may send compressed: it serves it to an app that
 * accepts Brotli, 21% smaller than gzip over an update's largest files; made here, as the bundle alone takes 16 s.
 */
function writeBrotliCopies(folder: string): void {
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || PACKED.has(extname(entry.name).toLowerCase())) continue;
    const path = join(entry.parentPath, entry.name);
    const raw = readFileSync(path);
    writeFileSync(
      `${path}.br`,
      brotliCompressSync(raw, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: 11,
          [constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
        },
      }),
    );
  }
}
const app = resolve(import.meta.dir, "..");

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

function run(command: string, args: readonly string[], cwd = app): string {
  const done = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (done.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed:\n${done.stderr || done.stdout}`);
  }
  return done.stdout;
}

/**
 * The runtime version an installed build was made with: `EXUpdatesRuntimeVersion` in its Expo.plist (binary in a built
 * app), or, with the fingerprint policy, the file it names (`file:fingerprint` → `EXUpdates.bundle/fingerprint`,
 * written at build time).
 */
function runtimeOfIpa(ipa: string): string {
  const listing = run("unzip", ["-Z1", ipa]).split("\n");
  const plist = listing.find((path) => /^Payload\/[^/]+\.app\/Expo\.plist$/.test(path));
  if (plist === undefined)
    throw new Error(`${ipa} has no Expo.plist: it was built without expo-updates.`);
  const bytes = spawnSync("unzip", ["-p", ipa, plist], { maxBuffer: 16 * 1024 * 1024 }).stdout;
  const value = plistString(bytes, "EXUpdatesRuntimeVersion");
  if (value === undefined) throw new Error(`${ipa}'s Expo.plist names no runtime version.`);
  if (!value.startsWith("file:")) return value;
  const file = `${plist.slice(0, -"Expo.plist".length)}EXUpdates.bundle/${value.slice("file:".length)}`;
  if (!listing.includes(file))
    throw new Error(`${ipa} has no ${file}, which its Expo.plist names.`);
  return run("unzip", ["-p", ipa, file]).trim();
}

const ipa = flag("ipa");
if (ipa === undefined) {
  console.error("Name the installed build: --ipa <path to its .ipa>");
  process.exit(2);
}
const data = resolve(
  flag("data") ?? process.env.OMP_APP_DATA_DIR ?? join(homedir(), ".omp/agent/app"),
);
const updates = join(data, "app-updates");

const resolved = JSON.parse(
  run("bun", ["x", "expo-updates", "runtimeversion:resolve", "--platform", "ios"]),
) as {
  runtimeVersion: string;
};
const runtime = resolved.runtimeVersion;
const installed = runtimeOfIpa(ipa);
if (runtime !== installed) {
  console.error(
    `This code's native side (${runtime}) is not the installed build's (${installed}): native code changed since that ` +
      "build, so it needs a new .ipa, not an update.",
  );
  process.exit(1);
}

mkdirSync(join(updates, runtime), { recursive: true });
const staging = mkdtempSync(join(updates, runtime, ".publishing-"));
try {
  run("bun", ["x", "expo", "export", "--platform", "ios", "--output-dir", staging]);
  writeFileSync(
    join(staging, "expoConfig.json"),
    run("bun", ["x", "expo", "config", "--type", "public", "--json"]),
  );
  writeBrotliCopies(staging);
  const published = String(Date.now());
  renameSync(staging, join(updates, runtime, published));
  const commit = run("git", ["rev-parse", "--short", "HEAD"]).trim();
  const dirty =
    run("git", ["status", "--porcelain", "--", "."]).trim() === "" ? "" : " (with local changes)";
  appendFileSync(
    join(updates, "publish.log"),
    `${new Date().toISOString()} runtime=${runtime} update=${published} commit=${commit}${dirty}\n`,
  );
  const kept = readdirSync(join(updates, runtime))
    .filter((name) => /^\d+$/.test(name))
    .sort((a, b) => Number(b) - Number(a));
  for (const old of kept.slice(KEEP))
    rmSync(join(updates, runtime, old), { recursive: true, force: true });
  console.log(`Published update ${published} for runtime ${runtime} (commit ${commit}${dirty}).`);
} catch (failure) {
  rmSync(staging, { recursive: true, force: true });
  throw failure;
}
