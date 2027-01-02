import { arch, platform, release } from "node:os";
import { basename } from "node:path";
import { brand } from "@omp-app/contracts/brand";
import { CHAT_HOST_SOCKET_ARG } from "@omp-app/contracts/chat-host";
import { readLogTail } from "./files";
import { scrubText, truncate } from "./scrub";

export interface DebugReportOptions {
  /** The folder holding the log files. */
  readonly directory: string;
  readonly version: string;
  readonly now?: Date;
  readonly omp?: { readonly path: string | null; readonly version: string | null };
  /** The omp and omp-app processes right now (see `listProcesses`). */
  readonly processes?: string;
  /** Log lines to include; default 2,000. */
  readonly lines?: number;
  /** Exact secrets (this launch's token) on top of the patterns every line is scrubbed with. */
  readonly secrets?: readonly string[];
}

export const REPORT_LOG_LINES = 2_000;

/** `omp-app-debug-20261007-064912.log`: sorts by time, safe in any file system. */
export function debugReportFileName(now: Date): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace("T", "-")
    .replace(/\.\d+Z$/, "");
  return `omp-app-debug-${stamp}.log`;
}

/**
 * One text file to drag into a bug report: what is running, the last lines of the log, and the omp
 * processes. Every line is scrubbed again here, even though the log is scrubbed as it is written.
 */
export function buildDebugReport(options: DebugReportOptions): string {
  const now = options.now ?? new Date();
  const secrets = options.secrets ?? [];
  const lines = options.lines ?? REPORT_LOG_LINES;
  const sections = [
    [
      `${brand.name} debug report`,
      `generated: ${now.toISOString()}`,
      `app version: ${options.version}`,
      `system: ${platform()} ${release()} ${arch()}`,
      `bun: ${process.versions.bun ?? "unknown"}`,
      `omp: ${options.omp?.version ?? "unknown"} at ${options.omp?.path ?? "unknown"}`,
      `log files: ${options.directory}`,
      "",
      "This report contains the app's own log (no prompts, file contents, tokens or keys are written to",
      "it) and the list of the processes of the chats and the statistics. File paths and error messages can appear in it.",
    ].join("\n"),
    `--- last ${lines} log lines ---\n${readLogTail(options.directory, lines)}`,
    `--- the processes of the chats and the statistics ---\n${options.processes ?? "(not collected)"}`,
  ];
  return `${scrubText(sections.join("\n\n"), secrets)}\n`;
}

/** A command word that names omp: `omp`, or the same with a script extension (`omp.js`, `omp.ts`). */
const OMP_COMMAND = /^omp(\.[cm]?[jt]s)?$/;

/**
 * Whether a command word is the app's chat host, which runs the chats: the program the packages install
 * (`chat-host`), or an entry of it from source (`src/chat-host/main.ts`, `src/harness/pi/main.ts`).
 */
function isChatHost(token: string): boolean {
  return basename(token) === "chat-host" || /\/(chat-host|harness\/pi)\/main\.ts$/.test(token);
}

/**
 * The omp processes of the server `ownerPid`, from `ps -eo pid,ppid,rss,etime,args` output: the header, then each process
 * it started whose command names omp or the app's chat host, and each chat's program that outlives its server, whichever
 * harness it is of and whichever server started it: it is told a socket in `hosts` (`hostsFolder`). Other processes are
 * left out, including those that only mention omp, omp-app or a chat's argument in their arguments, and omp processes
 * that other programs started.
 */
export function ompProcessLines(psOutput: string, ownerPid: number, hosts: string): string[] {
  const socket = `${CHAT_HOST_SOCKET_ARG}=${hosts}`;
  const [header = "", ...rows] = psOutput.split("\n");
  const owned = rows.filter((line) => {
    const [, parent, , , ...command] = line.trim().split(/\s+/);
    if (command.some((token) => token.startsWith(socket))) return true;
    return (
      Number(parent) === ownerPid &&
      command.some((token) => OMP_COMMAND.test(basename(token)) || isChatHost(token))
    );
  });
  return [header, ...owned];
}

/**
 * The omp processes of the server `ownerPid` (see `ompProcessLines`), or why they could not be listed. It is undefined
 * when no server is running.
 */
export async function listProcesses(ownerPid: number | undefined, hosts: string): Promise<string> {
  if (ownerPid === undefined)
    return `(no ${brand.name} server is running, so no process is listed)`;
  try {
    const child = Bun.spawn(["ps", "-eo", "pid,ppid,rss,etime,args"], {
      stdout: "pipe",
      stderr: "ignore",
    });
    const timer = setTimeout(() => child.kill(), 5_000);
    const output = await new Response(child.stdout).text();
    clearTimeout(timer);
    const lines = ompProcessLines(output, ownerPid, hosts).map((line) => truncate(line, 240));
    return lines.length > 1 ? lines.join("\n") : `(the server, process ${ownerPid}, runs no chat)`;
  } catch (error) {
    return `(could not list processes: ${error instanceof Error ? error.message : String(error)})`;
  }
}
