import { Database, SQLiteError } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

let held: Database | undefined;

/**
 * Whether this process is the one server of a data folder; it stays so until it ends. The queue, the drafts, the devices
 * and the threads there have one writer: a second server, started while the first stood still or was only just starting,
 * sent queued messages twice. The lock is SQLite's on a file of its own, as every system has it and it goes with the
 * process that holds it, also one that is killed.
 */
export function holdServerLock(dataDir: string): boolean {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const lock = new Database(join(dataDir, "server.lock"), { create: true });
  try {
    lock.run("PRAGMA busy_timeout = 0");
    lock.run("BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    if (error instanceof SQLiteError && error.code === "SQLITE_BUSY") return false;
    throw error;
  }
  held = lock;
  return held.inTransaction;
}
