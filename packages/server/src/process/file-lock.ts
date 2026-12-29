import { Database, SQLiteError } from "bun:sqlite";

/**
 * Holds a file of its own (made where it is missing) for this process alone until it is closed or the process ends; null
 * where another process holds it, after `waitMs` for that one to let go. The lock is SQLite's, as every system has it and
 * it goes with the process, also one that is killed.
 */
export function lockFile(path: string, waitMs = 0): Database | null {
  const lock = new Database(path, { create: true });
  try {
    lock.run(`PRAGMA busy_timeout = ${waitMs}`);
    lock.run("BEGIN EXCLUSIVE");
    return lock;
  } catch (error) {
    lock.close();
    if (error instanceof SQLiteError && error.code === "SQLITE_BUSY") return null;
    throw error;
  }
}
