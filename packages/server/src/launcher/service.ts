/**
 * The app's user service (`packaging/omp-app.service`) as a start of the command sees it. `systemctl --user start
 * omp-app` is done as soon as the service's process is there, a second or more before it has the data folder. Typed just
 * then, `omp-app` took that folder first and became the server, in that terminal; the service ended, as the app "ran
 * already", and closing the terminal ended the app.
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { appDataFolder } from "../process/hosts-folder";

const SERVICE = "omp-app.service";
const ANSWER_MS = 3_000;

/** What is asked of the computer; a test gives its own. */
export interface ServiceProbe {
  /** The control groups this process is in. */
  readonly ownGroup: () => Promise<string>;
  /** The process that runs the service, 0 while none does. */
  readonly serviceProcess: () => Promise<number>;
  /** The variables that process was started with. */
  readonly variablesOf: (pid: number) => Promise<Readonly<Record<string, string>>>;
}

const COMPUTER: ServiceProbe = {
  ownGroup: () => readFile("/proc/self/cgroup", "utf8"),
  serviceProcess: async () => {
    const asked = Bun.spawn(
      ["systemctl", "--user", "show", "--property=MainPID", "--value", SERVICE],
      { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: ANSWER_MS },
    );
    const said = await new Response(asked.stdout).text();
    return (await asked.exited) === 0 ? Number(said.trim()) : 0;
  },
  variablesOf: async (pid) => {
    const lines = (await readFile(`/proc/${pid}/environ`, "utf8")).split("\0");
    return Object.fromEntries(
      lines.flatMap((line) => {
        const at = line.indexOf("=");
        return at > 0 ? [[line.slice(0, at), line.slice(at + 1)]] : [];
      }),
    );
  },
};

/**
 * Whether the service runs on this data folder and this process is another one: its server is the one to wait for. A
 * service on other data (a second app, tried in folders of its own) is none of this start's business.
 */
export async function serviceRunsOn(
  dataFolder: string,
  computer: ServiceProbe = COMPUTER,
): Promise<boolean> {
  try {
    if ((await computer.ownGroup()).includes(`/${SERVICE}`)) return false;
    const pid = await computer.serviceProcess();
    if (!(pid > 0)) return false;
    const its = await computer.variablesOf(pid);
    return appDataFolder(its, its.HOME ?? homedir()) === dataFolder;
  } catch {
    // No systemd (a container, macOS, Windows), or the process is gone again: there is no service to wait for.
    return false;
  }
}
