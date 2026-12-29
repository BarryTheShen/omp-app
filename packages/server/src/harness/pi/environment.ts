/**
 * What has to be so before any of pi's code is read, which looks some of it up as it loads: `main.ts` imports this first.
 *
 * pi's own folder (`~/.pi/agent`) holds what pi runs unasked: plugins, tools (`bin/`), keys that are commands, a system
 * prompt. A chat of the app has an empty one, made for this run. pi and its plugins read where it is in the environment; what
 * they start inherits no word of it, or a `pi` the agent starts in the shell would work in that empty folder too.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** pi's folder for this run. */
export const PI_FOLDER = mkdtempSync(join(tmpdir(), "omp-app-pi-"));
process.once("exit", () => rmSync(PI_FOLDER, { recursive: true, force: true }));

const told = process.env;
// Whatever else is set for a pi, by a shell inside one of its chats.
for (const name of Object.keys(told)) if (name.startsWith("PI_")) delete told[name];

/** What this program reads, and nobody who lists the environment, as each start of another program does. */
const hidden: Record<string, string> = {
  // The compiled program holds pi's code, and what pi reads from the disk lies beside it (`scripts/pi-program.ts`).
  ...(/\$bunfs|~BUN/i.test(import.meta.dir)
    ? { PI_PACKAGE_DIR: join(dirname(process.execPath), "pi") }
    : {}),
  PI_CODING_AGENT_DIR: PI_FOLDER,
  // It fetches no `rg` and no `fd`, and asks for no newer pi.
  PI_OFFLINE: "1",
  // Of the plugin for jobs in the background only that: its other parts start a pi each.
  PI_BG_FEATURES: "process",
};
process.env = new Proxy(told, {
  get: (env, name) => hidden[String(name)] ?? Reflect.get(env, name),
  has: (env, name) => String(name) in hidden || Reflect.has(env, name),
});

/** Where pi's plugin for jobs in the background writes what they print, from the next session on (`patches/`). */
export function keepJobsIn(folder: string): void {
  hidden.PI_BG_OUTPUT_DIR = folder;
}
