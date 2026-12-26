/**
 * Publishes the iPhone app's JavaScript as an update over the air, on the server's own computer: the server serves it
 * (`packages/server/src/app-updates/route.ts`) to the paired phones whose installed build has the same runtime version.
 *
 *   bun apps/native/scripts/publish-update.ts --ipa <the installed build's .ipa> [--data <server data folder>]
 *
 * - The runtime version is the fingerprint of the app's native side (`expo-updates runtimeversion:resolve`). The phone
 *   takes only updates of its own .ipa's (its Expo.plist), so the update is published for that one: when it is this
 *   code's, or one that this code runs on without the native parts added since (`older-builds.ts`). Any other needs a new
 *   .ipa, and the script says so and stops.
 * - `expo export` makes the bundle and assets, `expo config` the public config the manifest carries; both go into a new
 *   folder `<data>/app-updates/<runtime>/<now, ms>/`, renamed into place whole, so the server never serves half of one.
 * - The newest five updates of a runtime are kept; each publish is a line in `<data>/app-updates/publish.log`.
 * - The new bundle gets a binary patch (`patches/<base update id>.bsdiff`) from each bundle a phone may be running: the
 *   one built into the .ipa and each kept update. The server sends a phone the patch from its own (300–700 KB, where the
 *   whole bundle is 3 MB compressed); a patch no smaller than the bundle's Brotli copy is not kept.
 * - The bytecode is laid out after the newest kept update, else the .ipa's own bundle (Hermes' delta optimizing mode,
 *   `OMP_HERMES_BASE_BYTECODE`, read by the patched `@expo/metro-config`): the patch from that base, the one phones most
 *   likely run, is about a fifth of the size (486 KB down to 100 KB, 2026-12-21). `OMP_PUBLISH_LAYOUT_BASE=<published
 *   folder>` lays it out after another kept update: the one a phone still runs when the newest never reached it (the
 *   owner's phone on update 1 could not finish update 3's 445 KB patch on his link, 2026-12-21).
 * Nothing goes over the network: the server signs each manifest with its key when it serves it.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { bsdiff } from "./bsdiff";
import { OLDER_BUILDS } from "./older-builds";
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

/** A bundle a phone may be running, by the id expo-updates knows its update by. */
interface Base {
  readonly id: string;
  readonly bundle: Uint8Array;
}

/**
 * The id the server gives a published update (`packages/server/src/app-updates/route.ts`): the first 32 hex digits of
 * the SHA-256 of its `metadata.json`, grouped as a UUID. The phone names the update it runs by it.
 */
function updateIdOf(folder: string): string {
  const hex = createHash("sha256")
    .update(readFileSync(join(folder, "metadata.json")))
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** The bundle file of an exported or published update for iOS, as its `metadata.json` names it. */
function bundleOf(folder: string): string {
  const metadata = JSON.parse(readFileSync(join(folder, "metadata.json"), "utf8")) as {
    fileMetadata: { ios: { bundle: string } };
  };
  return join(folder, metadata.fileMetadata.ios.bundle);
}

/** The update built into the .ipa: its bundle (`main.jsbundle`) and its id (`EXUpdates.bundle/app.manifest`). */
function embeddedOf(ipa: string): Base | undefined {
  const listing = run("unzip", ["-Z1", ipa]).split("\n");
  const bundle = listing.find((path) => /^Payload\/[^/]+\.app\/main\.jsbundle$/.test(path));
  const manifest = listing.find((path) =>
    /^Payload\/[^/]+\.app\/EXUpdates\.bundle\/app\.manifest$/.test(path),
  );
  if (bundle === undefined || manifest === undefined) return undefined;
  const read = (path: string) =>
    spawnSync("unzip", ["-p", ipa, path], { maxBuffer: 256 * 1024 * 1024 }).stdout;
  const { id } = JSON.parse(read(manifest).toString("utf8")) as { id: string };
  return { id: id.toLowerCase(), bundle: new Uint8Array(read(bundle)) };
}

/** The patches from each base to the new update's bundle, kept where smaller than its Brotli copy; how many. */
function writePatches(folder: string, bases: readonly Base[]): number {
  const path = bundleOf(folder);
  const next = new Uint8Array(readFileSync(path));
  const whole = statSync(`${path}.br`).size;
  mkdirSync(join(folder, "patches"));
  let written = 0;
  for (const base of bases) {
    const patch = bsdiff(base.bundle, next);
    if (patch.length >= whole) continue;
    writeFileSync(join(folder, "patches", `${base.id}.bsdiff`), patch);
    written++;
  }
  return written;
}
const app = resolve(import.meta.dir, "..");

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

function run(
  command: string,
  args: readonly string[],
  cwd = app,
  env?: Readonly<Record<string, string>>,
): string {
  const done = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
  });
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
const runtime = runtimeOfIpa(ipa);
if (runtime !== resolved.runtimeVersion && !OLDER_BUILDS.has(runtime)) {
  console.error(
    `This code's native side (${resolved.runtimeVersion}) is not the installed build's (${runtime}): native code ` +
      "changed since that build, so it needs a new .ipa, not an update.",
  );
  process.exit(1);
}

mkdirSync(join(updates, runtime), { recursive: true });
const embedded = embeddedOf(ipa);
const earlierFolders = readdirSync(join(updates, runtime))
  .filter((name) => /^\d+$/.test(name))
  .sort((a, b) => Number(b) - Number(a))
  .map((name) => join(updates, runtime, name));
const scratch = mkdtempSync(join(tmpdir(), "omp-publish-"));
const chosenBase = process.env.OMP_PUBLISH_LAYOUT_BASE;
if (chosenBase !== undefined && !earlierFolders.includes(join(updates, runtime, chosenBase))) {
  console.error(
    `No kept update ${chosenBase} for runtime ${runtime} to lay the bytecode out after.`,
  );
  process.exit(1);
}
const newest = chosenBase === undefined ? earlierFolders[0] : join(updates, runtime, chosenBase);
const layoutBase =
  newest !== undefined
    ? bundleOf(newest)
    : embedded === undefined
      ? undefined
      : join(scratch, "embedded.hbc");
if (layoutBase !== undefined && embedded !== undefined && newest === undefined)
  writeFileSync(layoutBase, embedded.bundle);
const staging = mkdtempSync(join(updates, runtime, ".publishing-"));
try {
  run(
    "bun",
    ["x", "expo", "export", "--platform", "ios", "--output-dir", staging],
    app,
    layoutBase === undefined ? undefined : { OMP_HERMES_BASE_BYTECODE: layoutBase },
  );
  writeFileSync(
    join(staging, "expoConfig.json"),
    run("bun", ["x", "expo", "config", "--type", "public", "--json"]),
  );
  writeBrotliCopies(staging);
  const earlier = earlierFolders.map((folder) => ({
    id: updateIdOf(folder),
    bundle: new Uint8Array(readFileSync(bundleOf(folder))),
  }));
  const patches = writePatches(staging, [
    ...(embedded === undefined ? [] : [embedded]),
    ...earlier,
  ]);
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
  console.log(
    `Published update ${published} for runtime ${runtime} (commit ${commit}${dirty}; ${patches} patches).`,
  );
} catch (failure) {
  rmSync(staging, { recursive: true, force: true });
  throw failure;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
