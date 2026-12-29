/**
 * What pi, the other program for the app's chats, adds to the compiled chat host (`build-chat-host.ts`). It is an entry of
 * that program (`chat-host/main.ts`, `CHAT_HOST_PI_ARG`) and no program of its own: Bun is 160 MB of each, 61 MB of a
 * package. What pi looks for on the disk lies beside the program in a folder of its own, `pi/`.
 */
import { copyFile, mkdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";

const HARNESS = join(import.meta.dir, "../src/harness/pi");
const packageOf = (name: string): Promise<string> => realpath(join(HARNESS, "node_modules", name));

/** pi's thread for pictures: a file of its own in the program, since a thread begins with one. */
export const PI_WORKER = join(HARNESS, "picture-worker.ts");

/** `entry`: what runs in pi's place; the tests' chat, which has the made-up model beside it. */
export function piPlugin(entry?: string): Bun.BunPlugin {
  return {
    name: "pi",
    setup: (build) => {
      if (entry !== undefined)
        build.onResolve({ filter: /^\.\/main$/ }, ({ importer }) =>
          importer === join(HARNESS, "compiled.ts") ? { path: entry } : undefined,
        );
      // The plugin of helpers looks for pi on the disk, and asks for it by a name no bundler reads; its own files it reads
      // from beside its code: here from the folder of its name in pi's.
      build.onLoad({ filter: /[\\/]pi-subagents[\\/]bundle[\\/].*\.js$/ }, async ({ path }) => {
        const beside =
          'new URL("pi/pi-subagents/bundle/index.js", Bun.pathToFileURL(process.execPath)).href';
        const text = (await Bun.file(path).text())
          .replaceAll("import.meta.url", beside)
          .replace(
            "return import(PI_CODING_AGENT_PACKAGE);",
            'return import("@earendil-works/pi-coding-agent");',
          );
        return { contents: text, loader: "js" };
      });
    },
  };
}

/**
 * Puts what pi reads from the disk beside the program in `folder`: its version and its module for pictures; the version of
 * its plugin for helpers, the thread that has several of them work at once, and what that thread reads scripts with.
 */
export async function installPiFiles(folder: string): Promise<void> {
  const [pi, helpers] = (await Promise.all(
    ["@earendil-works/pi-coding-agent", "pi-subagents"].map(packageOf),
  )) as [string, string];
  const to = join(folder, "pi");
  const plugin = join(to, "pi-subagents");
  const parser = dirname(Bun.resolveSync("acorn/package.json", helpers));
  await mkdir(join(plugin, "node_modules/acorn/dist"), { recursive: true });
  await Promise.all([
    copyFile(join(pi, "package.json"), join(to, "package.json")),
    copyFile(
      Bun.resolveSync("@silvia-odwyer/photon-node/photon_rs_bg.wasm", dirname(pi)),
      join(to, "photon_rs_bg.wasm"),
    ),
    ...["package.json", "workflow-script-worker.cjs"].map((name) =>
      copyFile(join(helpers, name), join(plugin, name)),
    ),
    ...["package.json", "dist/acorn.js"].map((name) =>
      copyFile(join(parser, name), join(plugin, "node_modules/acorn", name)),
    ),
  ]);
}
