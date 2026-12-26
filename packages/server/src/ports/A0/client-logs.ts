import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ClientLogReport, ClientLogSaved } from "@omp-app/contracts";
import { scrubText } from "../../logging/scrub";

/** The logs apps hand in, beside the server's own log. */
export const CLIENT_LOGS_DIR = "client-logs";
/** The newest this many are kept; older ones go as a new one comes. */
export const CLIENT_LOGS_KEPT = 20;

/**
 * Keeps an app's own log (`reportClientLog`) as `client-logs/<client>-<time>.log` in `logDir`, readable by this account
 * only, with a head saying whose it is, and drops all but the newest `CLIENT_LOGS_KEPT`.
 */
export async function saveClientLog(
  logDir: string,
  report: ClientLogReport,
  now: Date,
): Promise<ClientLogSaved> {
  const dir = join(logDir, CLIENT_LOGS_DIR);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const fileName = `${report.client}-${stampOf(now)}.log`;
  const head = `${report.client} ${report.version}, handed in ${now.toISOString()}\n\n`;
  await writeFile(join(dir, fileName), head + (await scrubbed(report.text)), { mode: 0o600 });
  // The oldest go first, whichever app handed them in: each name ends with its time.
  const all = (await readdir(dir))
    .filter((name) => name.endsWith(".log"))
    .sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
  for (const name of all.slice(0, Math.max(0, all.length - CLIENT_LOGS_KEPT))) {
    await rm(join(dir, name), { force: true });
  }
  return { fileName };
}

/** How much of a log is scrubbed in one go: a whole one held the server's thread. */
const AT_ONCE = 64 * 1024;

/** The log without what may be a secret in it, a piece at a time, each ending with a line. */
async function scrubbed(text: string): Promise<string> {
  const pieces: string[] = [];
  for (let from = 0; from < text.length; ) {
    const line = text.indexOf("\n", from + AT_ONCE);
    const to = line === -1 ? text.length : line + 1;
    pieces.push(scrubText(text.slice(from, to)));
    from = to;
    await new Promise<void>((done) => setImmediate(done));
  }
  return pieces.join("");
}

/** A time as a file name may hold it: `2026-12-05T01-23-45-678Z`. */
const stampOf = (now: Date): string => now.toISOString().replace(/[:.]/g, "-");

/** The time a kept log's name ends with. */
const timeOf = (name: string): string => name.slice(-`${stampOf(new Date(0))}.log`.length);
