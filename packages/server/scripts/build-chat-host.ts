/**
 * Compiles the chat host program: the app's entry (`src/chat-host/main.ts`, SDK plan H5.1) with the omp release
 * package.json pins, the way omp compiles its binary (18.18.5 `scripts/compile-binary.ts`, `compileCodingAgent`):
 * - precompiled bytecode, code splitting, names kept, omp's JSON-parse plugin and fetch user agent;
 * - omp's build constants: `PI_COMPILED` and `PI_DOCS_EMBED` (the package's shipped docs index);
 * - omp's external runtime dependencies (`COMPILED_EXTERNAL_DEPENDENCIES`), which omp installs on demand;
 * - omp's native addon written next to the program (`native-addon.ts`: one file per CPU variant, loaded from the
 *   program's folder; omp's own binary embeds it, which put four copies in the desktop package), and the stats
 *   dashboard and the browser's extension embedded, as omp's `gen:stats` and `embed-relay-extension.ts` do;
 * - omp's legacy-module registry (`omp-legacy-pi-modules`), which a compiled omp loads before any extension: built from
 *   the installed packages, as omp's `scripts/legacy-pi-virtual-module.ts` builds it from its monorepo;
 * - on the Bun omp's release is built with. On the test machine's Bun 1.3.14 each chat kept about 130 MB more memory (SDK plan, H0).
 *
 * The entry runs one chat on omp's SDK for `__omp_app_chat`, and hands every other argument list to omp's own command
 * line: omp's worker threads and subprocesses re-enter the program with their selectors, and `--version`,
 * `--smoke-test`, omp's subcommands and its terminal UI work as in omp's binary.
 *
 * pi, the other program for the app's chats, is in it as well (`pi-program.ts`).
 *
 *   <that Bun> packages/server/scripts/build-chat-host.ts <outfile>
 *
 * pi's tests name what is to run in pi's place after it (`test/harness-pi/`).
 */
import { readdir, readFile, realpath } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { CHAT_HOST_BUN_VERSION } from "./chat-host-bun";
import { COMPILE_TARGET, installNativeAddon } from "./native-addon";
import { installPiFiles, PI_WORKER, piPlugin } from "./pi-program";

if (Bun.version !== CHAT_HOST_BUN_VERSION) {
  console.error(
    `The chat host is compiled with Bun ${CHAT_HOST_BUN_VERSION}, the Bun omp's release is built with; this is Bun ${Bun.version}. Run this script with that Bun (CHAT_HOST_BUN in packaging/build-deb.sh).`,
  );
  process.exit(1);
}

// The package's exports map only `./src/*`, so its folder is found from one of them.
const packageDir = dirname(
  dirname(Bun.resolveSync("@oh-my-pi/pi-coding-agent/cli", import.meta.dir)),
);
const { createJsonParsePlugin } = (await import(
  join(packageDir, "scripts/json-parse-plugin.ts")
)) as { createJsonParsePlugin: () => Bun.BunPlugin };
const { USER_AGENT } = (await import(Bun.resolveSync("@oh-my-pi/pi-utils/dirs", packageDir))) as {
  USER_AGENT: string;
};

// The docs index the package ships for SDK users; omp's build inlines the same payload.
const docsEmbed = await readFile(join(packageDir, "dist/docs-index.generated.txt"), "utf8");

/**
 * The stats dashboard, embedded as omp's build does (`stats/scripts/generate-client-bundle.ts` at v18.18.5, run by
 * `gen:stats`): the base64 of a gzipped tar of its built files, in place of the package's empty
 * `src/embedded-client.generated.txt`. A compiled omp serves the dashboard only from it. The npm package ships the
 * built files (`dist/client`), so they are archived here. (omp also zeroes each entry's mtime, so its builds are
 * byte-identical; the dashboard does not read them.)
 */
async function embeddedStatsDashboard(): Promise<Record<string, string>> {
  // The keys must be the symlink-resolved paths the bundler resolves, as for the native addon.
  const statsDir = await realpath(
    dirname(Bun.resolveSync("@oh-my-pi/omp-stats/package.json", packageDir)),
  );
  const clientDir = join(statsDir, "dist/client");
  const names = (await readdir(clientDir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(clientDir, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
  if (!names.includes("index.html")) throw new Error(`No built stats dashboard in ${clientDir}`);
  const entries: Record<string, Uint8Array> = {};
  for (const name of names) entries[name] = await Bun.file(join(clientDir, name)).bytes();
  const tar = await new Bun.Archive(entries).bytes();
  return {
    [join(statsDir, "src/embedded-client.generated.txt")]: Buffer.from(
      Bun.gzipSync(tar, { level: 9 }),
    ).toString("base64"),
  };
}

/**
 * omp's extension for a browser, embedded as omp's build does (`scripts/embed-relay-extension.ts` at v19.9.0): the built
 * extension the npm package ships, compressed, in place of the package's empty `embedded-extension.ts`.
 */
async function embeddedRelayExtension(): Promise<Record<string, string | Uint8Array>> {
  const folder = join(await realpath(packageDir), "src/tools/browser/relay");
  const text = await readFile(join(folder, "extension.generated.json"), "utf8");
  const { build } = JSON.parse(text) as { build: string };
  return {
    [join(folder, "extension.generated.json.zst")]: await Bun.zstdCompress(text, { level: 19 }),
    [join(folder, "embedded-extension.ts")]:
      'import * as path from "node:path";\n' +
      'import zstPath from "./extension.generated.json.zst" with { type: "file" };\n' +
      "export const embeddedRelayExtensionZstPath: string | null = path.resolve(import.meta.dir, zstPath);\n" +
      `export const embeddedRelayExtensionBuild: string | null = ${JSON.stringify(build)};\n`,
  };
}

/**
 * omp's packages in its legacy-module registry, as `BUNDLED_PACKAGES` in its `scripts/legacy-pi-virtual-module.ts` at
 * v19.9.0 names them by monorepo folder (agent, ai, catalog, coding-agent, natives, ui, utils, omptype). Since omp 19.2
 * pi-tui has no root shim (its reactive runtime, theme and painter registries are shared through its modules), and
 * omptype is shared so extensions use the host's schema runtime.
 */
const LEGACY_PI_PACKAGES = [
  { name: "@oh-my-pi/pi-agent-core", rootShim: null, rootWildcard: null },
  { name: "@oh-my-pi/pi-ai", rootShim: "legacy-pi-ai-shim.ts", rootWildcard: null },
  { name: "@oh-my-pi/pi-catalog", rootShim: null, rootWildcard: "flat" },
  {
    name: "@oh-my-pi/pi-coding-agent",
    rootShim: "legacy-pi-coding-agent-shim.ts",
    rootWildcard: null,
  },
  { name: "@oh-my-pi/pi-natives", rootShim: null, rootWildcard: null },
  { name: "@oh-my-pi/pi-tui", rootShim: null, rootWildcard: "nested" },
  { name: "@oh-my-pi/pi-utils", rootShim: null, rootWildcard: "flat" },
  { name: "@oh-my-pi/omptype", rootShim: null, rootWildcard: "flat" },
] as const;

/** What an extension can import as a module; an export may also be a notice or a `.wasm` its package does not even hold. */
const MODULE_TARGET = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/;

/**
 * omp's native parts built for browsers: they need `@emnapi`, which omp's repository has and an install does not, and a
 * `.wasm` file that is published nowhere, so no extension can use them.
 */
const FOR_BROWSERS: ReadonlySet<string> = new Set([
  "@oh-my-pi/pi-natives/wasm",
  "@oh-my-pi/pi-natives/browser",
]);

/** The file an entry of a package's `exports` gives to an `import`. */
function importTarget(target: unknown): string | undefined {
  if (typeof target === "string") return target;
  return typeof target === "object" && target !== null && "import" in target
    ? String(target.import)
    : undefined;
}

function isSafeWildcardBasename(basename: string): boolean {
  if (!basename || basename.startsWith(".") || basename.startsWith("_")) return false;
  if (basename === "worker-entry") return false;
  return !/\.(test|spec|d|d\.json|generated|bench)$/.test(basename);
}

/**
 * The registry module: one lazy loader per key, as omp's `collectBundledPiEntries` and `__renderLegacyPiVirtualModule`
 * make it, with each package read from its installed folder. Every import is resolved here to a file, so the module
 * needs no resolution context of its own.
 */
async function legacyPiModulesSource(): Promise<string> {
  const entries: { key: string; file: string }[] = [];
  const seen = new Set<string>();
  const add = (key: string, specifier = key): void => {
    if (seen.has(key)) return;
    seen.add(key);
    const file = specifier.startsWith("/") ? specifier : Bun.resolveSync(specifier, packageDir);
    entries.push({ key, file });
  };
  const shim = (file: string): string => join(packageDir, "src/extensibility", file);
  for (const pkg of LEGACY_PI_PACKAGES) {
    const packageRoot = await realpath(
      dirname(Bun.resolveSync(`${pkg.name}/package.json`, packageDir)),
    );
    const manifest = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8")) as {
      exports?: Record<string, unknown>;
    };
    const exportsField = manifest.exports ?? {};
    add(pkg.name, pkg.rootShim ? shim(pkg.rootShim) : pkg.name);
    for (const [exportKey, value] of Object.entries(exportsField)) {
      if (!exportKey.startsWith("./") || exportKey === "." || exportKey.includes("*")) continue;
      const target = importTarget(value);
      if (target !== undefined && !MODULE_TARGET.test(target)) continue;
      const key = `${pkg.name}/${exportKey.slice(2)}`;
      if (!FOR_BROWSERS.has(key)) add(key);
    }
    for (const [exportKey, target] of Object.entries(exportsField)) {
      if (!exportKey.startsWith("./") || exportKey === "." || !exportKey.includes("*")) continue;
      const sourcePattern = importTarget(target);
      const exportStar = exportKey.indexOf("*");
      const sourceStar = sourcePattern?.indexOf("*") ?? -1;
      if (sourcePattern === undefined || !sourcePattern.startsWith("./") || sourceStar === -1)
        continue;
      if (
        exportKey.indexOf("*", exportStar + 1) !== -1 ||
        sourcePattern.indexOf("*", sourceStar + 1) !== -1
      )
        continue;
      const exportPrefix = exportKey.slice(2, exportStar);
      const exportSuffix = exportKey.slice(exportStar + 1);
      const sourcePrefix = sourcePattern.slice(2, sourceStar);
      const sourceSuffix = sourcePattern.slice(sourceStar + 1);
      if (!MODULE_TARGET.test(sourceSuffix)) continue;
      const rootWildcard = exportPrefix === "" || exportPrefix === "/";
      if (rootWildcard && !pkg.rootWildcard) continue;
      // A `.js` target names TypeScript sources: Bun resolves `x.js` to `x.ts` / `x.tsx` (omp 19.3).
      const sourceSuffixes = sourceSuffix === ".js" ? [".ts", ".tsx"] : [sourceSuffix];
      const matches: string[] = [];
      try {
        for await (const match of new Bun.Glob(
          sourceSuffix === ".js" ? "**/*.{ts,tsx}" : `**/*${sourceSuffix}`,
        ).scan({
          cwd: join(packageRoot, sourcePrefix),
          onlyFiles: true,
        })) {
          matches.push(match.split(sep).join("/"));
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      for (const match of matches.sort()) {
        const suffix = sourceSuffixes.find((candidate) => match.endsWith(candidate));
        if (suffix === undefined) continue;
        if (rootWildcard && pkg.rootWildcard === "flat" && match.includes("/")) continue;
        const basename = match.slice(0, match.length - suffix.length);
        const segments = basename.split("/");
        if (segments.some((segment) => segment.startsWith(".") || segment.startsWith("_")))
          continue;
        if (!isSafeWildcardBasename(segments.at(-1) ?? "")) continue;
        add(`${pkg.name}/${exportPrefix}${basename}${exportSuffix}`);
      }
    }
  }
  add("typebox", shim("legacy-typebox.ts"));
  const loaders = entries.map(
    ({ key, file }) => `\t${JSON.stringify(key)}: () => import(${JSON.stringify(file)}),`,
  );
  return ["export const BUNDLED_PI_MODULE_LOADERS = {", ...loaders, "};", ""].join("\n");
}

/** omp's `createLegacyPiVirtualModulePlugin`, over the registry built above. */
async function legacyPiModulesPlugin(): Promise<Bun.BunPlugin> {
  const source = await legacyPiModulesSource();
  return {
    name: "omp:legacy-pi-modules",
    setup(build) {
      build.onResolve({ filter: /^omp-legacy-pi-modules$/ }, () => ({
        path: "omp-legacy-pi-modules",
        namespace: "omp-legacy-pi-modules-build",
      }));
      build.onLoad({ filter: /.*/, namespace: "omp-legacy-pi-modules-build" }, () => ({
        contents: source,
        loader: "ts",
      }));
    },
  };
}

const [out = "chat-host", piEntry] = process.argv.slice(2);
const outfile = resolve(out);
const output = await Bun.build({
  entrypoints: [join(import.meta.dir, "../src/chat-host/main.ts"), PI_WORKER],
  // omp's own (COMPILED_EXTERNAL_DEPENDENCIES): native runtime dependencies come from omp's on-demand install.
  external: ["@huggingface/transformers", "fastembed", "onnxruntime-node"],
  files: { ...(await embeddedStatsDashboard()), ...(await embeddedRelayExtension()) },
  define: {
    "process.env.PI_COMPILED": JSON.stringify("true"),
    "process.env.PI_DOCS_EMBED": JSON.stringify(docsEmbed),
  },
  format: "esm",
  bytecode: true,
  splitting: true,
  // As omp 19.3's compile-binary.ts: the registry imports every exported module, so side-effect-only modules become
  // facade chunks of identical content and hash; the source folder in each name keeps same-named ones apart.
  naming: { chunk: "chunks/[dir]/[name]-[hash].[ext]" },
  minify: { identifiers: false, keepNames: true },
  plugins: [
    createJsonParsePlugin(),
    await legacyPiModulesPlugin(),
    piPlugin(piEntry === undefined ? undefined : resolve(piEntry)),
  ],
  compile: {
    execArgv: [`--user-agent=${USER_AGENT}`],
    outfile,
    target: COMPILE_TARGET,
    autoloadBunfig: false,
    autoloadDotenv: false,
    autoloadTsconfig: false,
    autoloadPackageJson: false,
  },
  throw: false,
});
if (!output.success) {
  console.error(output.logs.map((log) => log.message).join("\n"));
  process.exit(1);
}
console.log(`chat host compiled: ${outfile}`);
await Promise.all([
  installNativeAddon(packageDir, dirname(outfile)),
  installPiFiles(dirname(outfile)),
]);
