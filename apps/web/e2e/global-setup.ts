import { spawnSync } from "node:child_process";
import { createHash, type Hash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { CHAT_HOST_BUN_VERSION } from "../../../packages/server/scripts/chat-host-bun";

/**
 * Live tests run omp the way the packages ship it: the chat host program compiled by
 * `packages/server/scripts/build-chat-host.ts` (#2586, SDK plan H5.1), which runs every chat and answers omp's own
 * commands. omp's command line run from source on the Bun that runs the tests is not that program: on the test machine it failed
 * `fix-1351` and `fix-1910` 7 times in 9 (a slow first reply, a settings change a running chat did not see), which pass
 * on the compiled one.
 *
 * Once per run, before the workers start, this puts the compiled chat host in `OMP_APP_CHAT_HOST_BIN`, which the app's
 * server and the harness read (workers inherit the variable). A build is kept in `OMP_APP_CHAT_HOST_DIR` (on the test machine the
 * shared `/cache/bun/chat-host`), else this checkout's `.data/chat-host`, under a name from everything the program is
 * built from (`compiledChatHost`), so it is built once for each version of them; a lock keeps parallel runs from building
 * it twice.
 *
 * The build needs the Bun omp's release is built with (`chat-host-bun.ts`). `OMP_APP_CHAT_HOST_BUN` names it; else it is
 * downloaded once from Bun's release into the same folder, checked against the release's `SHASUMS256.txt`, as
 * `release.yml` does.
 */
const APP_ROOT = resolve(process.cwd(), "../..");
const BUILD_SCRIPT = join(APP_ROOT, "packages/server/scripts/build-chat-host.ts");
const BUILT_WITH = ["native-addon", "chat-host-bun", "pi-program"].map((script) =>
  join(APP_ROOT, `packages/server/scripts/${script}.ts`),
);
const LOCK_STALE_MS = 15 * 60_000;

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Bun's release asset, as text or bytes: the download is checked by its checksum, never trusted by its address. GitHub
 * refuses one now and then (403, with many machines behind one address), so it is asked for a few times.
 */
async function download(file: string): Promise<Uint8Array> {
  const url = `https://github.com/oven-sh/bun/releases/download/bun-v${CHAT_HOST_BUN_VERSION}/${file}`;
  for (let wait = 2_000; ; wait *= 2) {
    const got = await fetch(url).then(
      async (response) =>
        response.ok ? new Uint8Array(await response.arrayBuffer()) : `HTTP ${response.status}`,
      String,
    );
    if (typeof got !== "string") return got;
    if (wait > 16_000) throw new Error(`${url}: ${got}`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/** The Bun that compiles the chat host: `OMP_APP_CHAT_HOST_BUN`, else Bun's release, downloaded once into `dir`. */
async function chatHostBun(dir: string): Promise<string> {
  const named = process.env.OMP_APP_CHAT_HOST_BUN;
  if (named) return named;
  const bunDir = join(dir, `bun-${CHAT_HOST_BUN_VERSION}`);
  const bun = join(bunDir, "bun-linux-x64", "bun");
  if (existsSync(bun)) return bun;
  const [zip, sums] = await Promise.all([
    download("bun-linux-x64.zip"),
    download("SHASUMS256.txt"),
  ]);
  const expected = new TextDecoder()
    .decode(sums)
    .split("\n")
    .find((line) => line.trim().endsWith(" bun-linux-x64.zip"))
    ?.split(/\s+/)[0];
  const actual = createHash("sha256").update(zip).digest("hex");
  if (expected === undefined || actual !== expected) {
    throw new Error(`Bun ${CHAT_HOST_BUN_VERSION}'s download does not match its SHASUMS256.txt`);
  }
  const partial = `${bunDir}.${process.pid}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  writeFileSync(join(partial, "bun-linux-x64.zip"), zip);
  const unzipped = spawnSync("unzip", ["-q", "bun-linux-x64.zip"], {
    cwd: partial,
    encoding: "utf8",
  });
  if (unzipped.status !== 0) {
    rmSync(partial, { recursive: true, force: true });
    throw new Error(
      `unzip failed for Bun ${CHAT_HOST_BUN_VERSION}: ${unzipped.stderr || unzipped.error}`,
    );
  }
  rmSync(join(partial, "bun-linux-x64.zip"));
  // The folder is renamed into place whole, so one that is there without its binary was emptied by hand: replace it.
  rmSync(bunDir, { recursive: true, force: true });
  renameSync(partial, bunDir);
  return bun;
}

/**
 * The app's own code inside the program: the server's (its entry is `src/chat-host`, which imports from half a dozen
 * folders beside it) and the contracts', with the manifests whose `exports` resolve them. A change there needs a new
 * build as much as a new lockfile does: with the entry's folder alone, one in the others was tested on the old program.
 * So does one in the app's own changes to a package, which the lockfile names by their files alone.
 */
const PROGRAM_SOURCES = ["packages/server/src", "packages/contracts/src", "patches"];
const PROGRAM_MANIFESTS = ["packages/server/package.json", "packages/contracts/package.json"];

function hashProgramSources(hash: Hash): Hash {
  for (const dir of PROGRAM_SOURCES) {
    const root = join(APP_ROOT, dir);
    // Not the packages linked into a folder of these (`harness/pi/`): the lockfile stands for them.
    const files = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.(ts|json|patch)$/.test(file))
      .filter((file) => !file.endsWith(".test.ts") && !file.includes("node_modules"))
      .sort();
    for (const file of files)
      hash.update(`${dir}/${file}\0`).update(readFileSync(join(root, file)));
  }
  for (const manifest of PROGRAM_MANIFESTS) hash.update(readFileSync(join(APP_ROOT, manifest)));
  return hash;
}

/**
 * The compiled chat host for this checkout's lockfile, build script and program sources, built once and then reused.
 * Each build has a folder of its own (`chat-host-<key>/chat-host`), because the build writes omp's native addon files
 * and what pi reads next to the program, and builds of different omp versions share the cache folder.
 */
async function compiledChatHost(): Promise<string> {
  const hash = createHash("sha256");
  for (const file of [join(APP_ROOT, "bun.lock"), BUILD_SCRIPT, ...BUILT_WITH])
    hash.update(readFileSync(file));
  const key = hashProgramSources(hash).digest("hex").slice(0, 16);
  const dir = process.env.OMP_APP_CHAT_HOST_DIR ?? join(APP_ROOT, ".data", "chat-host");
  const folder = join(dir, `chat-host-${key}`);
  const target = join(folder, "chat-host");
  const lock = `${folder}.lock`;
  mkdirSync(dir, { recursive: true });
  for (;;) {
    if (existsSync(target)) return target;
    try {
      mkdirSync(lock);
    } catch {
      // Another run builds it; a lock older than any build is left over from a run that died.
      const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true });
      sleep(2_000);
      continue;
    }
    try {
      if (existsSync(target)) return target;
      const bun = await chatHostBun(dir);
      const partial = `${folder}.${process.pid}.partial`;
      rmSync(partial, { recursive: true, force: true });
      mkdirSync(partial);
      const built = spawnSync(bun, [BUILD_SCRIPT, join(partial, "chat-host")], {
        cwd: APP_ROOT,
        encoding: "utf8",
        timeout: 10 * 60_000,
      });
      if (built.status !== 0 || !existsSync(join(partial, "chat-host"))) {
        rmSync(partial, { recursive: true, force: true });
        throw new Error(
          `The chat host did not build (exit ${built.status}): ${`${built.stdout}${built.stderr}`.trim().slice(-2_000)}`,
        );
      }
      // A folder left without its program (emptied by hand) is replaced whole.
      rmSync(folder, { recursive: true, force: true });
      renameSync(partial, folder);
      return target;
    } finally {
      rmSync(lock, { recursive: true, force: true });
    }
  }
}

export default async function globalSetup(): Promise<void> {
  if (process.env.OMP_APP_REAL_OMP !== "1" || process.env.OMP_APP_CHAT_HOST_BIN) return;
  process.env.OMP_APP_CHAT_HOST_BIN = await compiledChatHost();
}
