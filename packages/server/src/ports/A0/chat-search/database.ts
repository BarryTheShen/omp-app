import { Database } from "bun:sqlite";
import { rm, stat } from "node:fs/promises";
import type { FolderPath, ThreadId } from "@omp-app/contracts";
import type { Chunk, FileState, KeptIndex, Kind } from "./kept";

/** Rows read in one go: the server answers everybody between two of them. */
const ROWS_AT_ONCE = 200;

/**
 * Takes over the index as releases until 0.3.2503 kept it (a SQLite database), then removes that: made anew, every
 * passage of every chat would be embedded again. Can go once no server is updated from such a release any more.
 */
export async function takeOverDatabase(
  path: string,
  kept: KeptIndex,
  stopped: () => boolean,
): Promise<void> {
  if ((await stat(path).catch(() => null)) === null) return;
  const db = new Database(path);
  try {
    const service = (
      db.query("SELECT value FROM meta WHERE key = 'service'").get() as { value: string } | null
    )?.value;
    const chats = new Map<string, FileState & { chunks: Chunk[] }>();
    for (const row of db
      .query("SELECT file, thread, title, folder, done_to AS doneTo, tail FROM files")
      .all() as {
      file: string;
      thread: ThreadId;
      title: string;
      folder: FolderPath;
      doneTo: number;
      tail: string;
    }[])
      chats.set(row.file, { ...row, chunks: [] });
    const after = db.query(
      "SELECT id, file, kind, text, vector FROM chunks WHERE id > ? ORDER BY id LIMIT ?",
    );
    for (let last = 0; service !== undefined; ) {
      if (stopped()) return;
      const rows = after.all(last, ROWS_AT_ONCE) as {
        id: number;
        file: string;
        kind: Kind;
        text: string;
        vector: Uint8Array;
      }[];
      for (const { id, file, kind, text, vector } of rows) {
        const { buffer, byteOffset, byteLength } = vector;
        const numbers = new Float32Array(buffer.slice(byteOffset, byteOffset + byteLength));
        // A chat it was forgetting as it stopped has rows left and no state: nothing of it is taken.
        chats.get(file)?.chunks.push({ kind, text, vector: numbers });
        last = id;
      }
      if (rows.length < ROWS_AT_ONCE) break;
      await Bun.sleep(0);
    }
    if (service !== undefined) await kept.takeOver(service, chats);
  } finally {
    // A prepared statement keeps the file open (Windows then cannot remove it): closed with them all.
    db.close(true);
  }
  for (const end of ["", "-wal", "-shm"]) await rm(`${path}${end}`, { force: true });
}
