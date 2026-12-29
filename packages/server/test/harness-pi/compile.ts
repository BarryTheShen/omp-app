/**
 * Compiles the tests' chat as omp's program is compiled (`scripts/build-chat-host.ts`), with Bun 1.5.0:
 * `bun test/harness-pi/compile.ts <folder>`. Beside the program lie what pi looks for there: its `package.json`, for its
 * version, and the module that reads pictures.
 */
import { copyFile, mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BunPlugin } from "bun";
import { COMPILE_TARGET } from "../../scripts/native-addon";

const PI = join(
  import.meta.dir,
  "../../src/harness/pi/node_modules/@earendil-works/pi-coding-agent",
);
const folder = resolve(process.argv[2] ?? "pi-chat");
await mkdir(folder, { recursive: true });
/** pi starts the program's part that makes pictures smaller by this name, from the root of what is compiled in. */
const root = join(folder, "root");
const worker = join(root, "src/utils/image-resize-worker.ts");
await Bun.write(worker, `import ${JSON.stringify(join(PI, "dist/utils/image-resize-worker.js"))};`);

/**
 * The plugin of helpers looks for pi on the disk, and asks for it by a name no bundler reads; its own files it reads from
 * beside its code: in the compiled program from the folder of its name beside that.
 */
const helpersPlugin: BunPlugin = {
  name: "helpers-plugin",
  setup: (build) => {
    build.onLoad({ filter: /pi-subagents\/bundle\/.*\.js$/ }, async ({ path }) => {
      const text = await Bun.file(path).text();
      const beside =
        'new URL("pi-subagents/bundle/index.js", Bun.pathToFileURL(process.execPath)).href';
      return {
        contents: text
          .replaceAll("import.meta.url", beside)
          .replace(
            "return import(PI_CODING_AGENT_PACKAGE);",
            'return import("@earendil-works/pi-coding-agent");',
          ),
        loader: "js",
      };
    });
  },
};
const output = await Bun.build({
  entrypoints: [join(import.meta.dir, "compiled.ts"), worker],
  plugins: [helpersPlugin],
  root,
  format: "esm",
  bytecode: true,
  splitting: true,
  naming: { chunk: "chunks/[dir]/[name]-[hash].[ext]" },
  minify: { identifiers: false, keepNames: true },
  compile: {
    outfile: join(folder, "pi-chat"),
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
await rm(root, { recursive: true });
await copyFile(join(PI, "package.json"), join(folder, "package.json"));
const photon = Bun.resolveSync("@silvia-odwyer/photon-node/photon_rs_bg.wasm", PI);
await copyFile(photon, join(folder, "photon_rs_bg.wasm"));
await mkdir(join(folder, "pi-subagents"), { recursive: true });
await copyFile(
  join(PI, "../../pi-subagents/package.json"),
  join(folder, "pi-subagents/package.json"),
);
