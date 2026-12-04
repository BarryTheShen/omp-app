/**
 * omp's native addon (`@oh-my-pi/pi-natives`) for the app's compiled programs: the chat host (`build-chat-host.ts`) and
 * the app's command (`build-server.ts`, whose browser relay server, omp's `tools/browser/relay/server`, loads the addon
 * as it is imported since omp 18.18). Each build writes the addon file next to the program it compiles
 * (`pi_natives.<platform>.node`; on x64 one x86-64-v2 build since omp 19.4, which replaced its modern and baseline
 * variants): a compiled program that embeds no addon loads it from its own folder (pi-natives' `loader-state.js`,
 * `execDir`, the folder of `process.execPath`, which Bun gives symlink-resolved). Until 2026-11-20 both programs embedded
 * the addons (zstd, 44 MB each) and each extracted its copy into `~/.omp/natives/<version>/` on first load.
 */
import { copyFile, readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * The platform a build is for: the one it runs on (each OS's packages are built on that OS), as omp's native packages
 * name it: `linux-x64`, `darwin-arm64`, `win32-x64`.
 */
export const PLATFORM_TAG = `${process.platform}-${process.arch}`;

/** Bun's compile target for `PLATFORM_TAG`: `bun-linux-x64`, `bun-darwin-arm64`, `bun-windows-x64`. */
export const COMPILE_TARGET =
  `bun-${process.platform === "win32" ? "windows" : process.platform}-${process.arch}` as Bun.Build.CompileTarget;

/**
 * Copies the addon of the `@oh-my-pi/pi-natives` that `fromDir` resolves into `outDir` (the compiled program's folder),
 * checked to carry that package's version stamp. Returns the file written.
 */
export async function installNativeAddon(fromDir: string, outDir: string): Promise<string> {
  const nativeDir = await realpath(dirname(Bun.resolveSync("@oh-my-pi/pi-natives", fromDir)));
  const { version } = JSON.parse(await readFile(join(nativeDir, "../package.json"), "utf8")) as {
    version: string;
  };
  const sentinel = (await import(join(nativeDir, "version-sentinel.js"))) as {
    containsVersionStamp: (bytes: Uint8Array, version: string) => boolean;
    containsLegacyVersionSentinel: (bytes: Uint8Array, version: string) => boolean;
  };
  const addonDir = dirname(
    Bun.resolveSync(`@oh-my-pi/pi-natives-${PLATFORM_TAG}/package.json`, nativeDir),
  );
  const filename = `pi_natives.${PLATFORM_TAG}.node`;
  const from = join(addonDir, filename);
  const bytes = new Uint8Array(
    await readFile(from).catch(() => {
      throw new Error(`No native addon for ${PLATFORM_TAG}: expected ${from}`);
    }),
  );
  if (
    !sentinel.containsVersionStamp(bytes, version) &&
    !sentinel.containsLegacyVersionSentinel(bytes, version)
  ) {
    throw new Error(`${from} is not stamped @oh-my-pi/pi-natives@${version}`);
  }
  const to = join(outDir, filename);
  await copyFile(from, to);
  return to;
}
