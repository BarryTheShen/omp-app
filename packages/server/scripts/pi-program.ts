/**
 * What pi, the other program for the app's chats, adds to the compiled chat host (`build-chat-host.ts`). It is an entry of
 * that program (`chat-host/main.ts`, `CHAT_HOST_PI_ARG`) and no program of its own: Bun is 160 MB of each, 61 MB of a
 * package. What pi looks for on the disk lies beside the program in a folder of its own, `pi/`.
 */
import { copyFile, mkdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";

const HARNESS = join(import.meta.dir, "../src/harness/pi");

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
    },
  };
}

/** Puts what pi reads from the disk beside the program in `folder`: its version and its module for pictures. */
export async function installPiFiles(folder: string): Promise<void> {
  const pi = await realpath(join(HARNESS, "node_modules/@earendil-works/pi-coding-agent"));
  const to = join(folder, "pi");
  await mkdir(to, { recursive: true });
  await Promise.all([
    copyFile(join(pi, "package.json"), join(to, "package.json")),
    copyFile(
      Bun.resolveSync("@silvia-odwyer/photon-node/photon_rs_bg.wasm", dirname(pi)),
      join(to, "photon_rs_bg.wasm"),
    ),
  ]);
}
