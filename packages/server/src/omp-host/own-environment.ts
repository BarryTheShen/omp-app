/**
 * What the app's command and its server load before everything else (`scripts/omp-app.ts`, `scripts/dev.ts`). omp's
 * packages, of which the server uses a few, read the `.env` of the folder a program is started in as they load, and put it
 * into the program's environment. That folder may be a project from elsewhere, whose `.env` could then name the program
 * every chat runs on (`OMP_APP_CHAT_HOST_BIN`). So they load here, while the command stands in its own folder, where only
 * whoever installed it writes; then it goes back to where it was started. The user's own files (`~/.env`, omp's `.env`) are
 * read as before.
 */
import { homedir } from "node:os";
import { dirname } from "node:path";

/** Where the command was started; a folder that is gone by now is taken for the home folder. */
function startedIn(): string {
  try {
    return process.cwd();
  } catch {
    return homedir();
  }
}

const folder = startedIn();
const before = { ...process.env };
process.chdir(dirname(process.execPath));
// Not by `import`: a file's imports load before its first line.
require("@oh-my-pi/pi-utils/env.js");
const { setProjectDir } =
  require("@oh-my-pi/pi-utils/dirs.js") as typeof import("@oh-my-pi/pi-utils/dirs");
setProjectDir(folder);
process.chdir(folder);

/** What omp's `.env` files put into the environment as they were read: a provider's key among them is kept for omp. */
export const OMPS_OWN: readonly string[] = Object.keys(process.env).filter(
  (name) => process.env[name] !== before[name],
);
