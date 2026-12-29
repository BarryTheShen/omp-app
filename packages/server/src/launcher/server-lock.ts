import type { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { lockFile } from "../process/file-lock";

let held: Database | null = null;

/**
 * Whether this process is the one server of a data folder; it stays so until it ends. The queue, the drafts, the devices
 * and the threads there have one writer: a second server, started while the first stood still or was only just starting,
 * sent queued messages twice.
 */
export function holdServerLock(dataDir: string): boolean {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  held = lockFile(join(dataDir, "server.lock"));
  return held?.inTransaction === true;
}
