/**
 * Compiles the app's command (`scripts/omp-app.ts`), on the Bun that runs this script, for the system it runs on (each
 * OS's packages are built on that OS): the server the packages install as `omp-app` and the one the desktop app bundles.
 * omp's native addon is written next to it (`native-addon.ts`): the browser relay's server (omp's
 * `tools/browser/relay/server`, `src/browser/edge-relay.ts`) loads it as it is imported since omp 18.18, from the
 * program's own folder. A package installs the program and the addon in one folder.
 *
 *   bun packages/server/scripts/build-server.ts <version> <outfile>
 */
import { dirname, join, resolve } from "node:path";
import { COMPILE_TARGET, installNativeAddon } from "./native-addon";

const [version, outfile] = process.argv.slice(2);
if (version === undefined || outfile === undefined) {
  console.error("usage: bun packages/server/scripts/build-server.ts <version> <outfile>");
  process.exit(2);
}

// omp's package folder (its exports map only `./src/*`, so it is found from one of them): it resolves the pi-natives the
// bundle does.
const packageDir = dirname(
  dirname(Bun.resolveSync("@oh-my-pi/pi-coding-agent/cli", import.meta.dir)),
);
const output = await Bun.build({
  entrypoints: [join(import.meta.dir, "omp-app.ts")],
  target: "bun",
  // omp's legacy-module registry is a module only omp's own builds supply (`build-chat-host.ts` builds it for the chat
  // host); omp imports it lazily, to load old pi extensions in a compiled omp, which the server never does.
  external: ["omp-legacy-pi-modules"],
  // With the functions' own names: the log's stacks and `held` lines are read by them (`logging/holds.ts`).
  minify: { whitespace: true, syntax: true, identifiers: false },
  define: { OMP_APP_VERSION: JSON.stringify(version) },
  // The command runs wherever the person stands, a project from elsewhere too: it never reads that folder's
  // `bunfig.toml`, whose `preload` ran the project's code before the app's own, or its `.env`. A compiled program does
  // both unless told not to.
  compile: {
    target: COMPILE_TARGET,
    outfile: resolve(outfile),
    autoloadBunfig: false,
    autoloadDotenv: false,
    autoloadTsconfig: false,
    autoloadPackageJson: false,
  },
});
if (!output.success) {
  for (const log of output.logs) console.error(log);
  process.exit(1);
}
await installNativeAddon(packageDir, dirname(resolve(outfile)));
