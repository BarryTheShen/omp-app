/**
 * The chat host's `__omp_app_leases` mode: which chats a live omp holds, for the server (`process/session-lease.ts`).
 *
 * Since 19.5.0 omp keeps its session leases in its daemon, so only omp's own lookup (`probeSessionLeases`, the one
 * `omp session lease --json` prints) sees them. That lookup waits on a worker thread synchronously, which the server's
 * own thread must never do; this program does it instead, and stays up so each question costs no start.
 *
 * Each stdin line is a JSON array of chat ids; each answer is one `{held, unknown}` line, in the order asked. An id in
 * neither list is free. A line that is not an array of strings, or a lookup that throws, answers every id as unknown.
 * The program ends when stdin closes.
 */

import { probeSessionLeases } from "@oh-my-pi/pi-coding-agent/session/lease-client";

export interface LeaseAnswer {
  readonly held: readonly string[];
  readonly unknown: readonly string[];
}

/** The answer to one request line. */
export function answerLeaseLine(
  line: string,
  probe: (ids: readonly string[]) => LeaseAnswer = probeSessionLeases,
): LeaseAnswer {
  let ids: unknown;
  try {
    ids = JSON.parse(line);
  } catch {
    return { held: [], unknown: [] };
  }
  if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === "string")) {
    return { held: [], unknown: [] };
  }
  try {
    const { held, unknown } = probe(ids);
    return { held, unknown };
  } catch {
    return { held: [], unknown: ids };
  }
}

export async function runLeases(): Promise<void> {
  for await (const line of console) {
    if (line.trim().length === 0) continue;
    process.stdout.write(`${JSON.stringify(answerLeaseLine(line))}\n`);
  }
  process.exit(0);
}
