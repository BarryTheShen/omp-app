import { rename } from "node:fs/promises";

/** How long Windows may refuse the rename before it counts as failed. */
const REPLACE_FOR_MS = 2_000;
/** What Windows says of a file that something has open: these, by what has it open. */
const HELD_OPEN = new Set(["EPERM", "EACCES", "EBUSY"]);

/**
 * Renames a written file over the one it replaces. Windows refuses that while anything has the old one open, a reader
 * of this server included, if only for a moment, and the save was lost: so there it is tried again for a while.
 */
export async function replaceFile(written: string, path: string): Promise<void> {
  const until = Date.now() + REPLACE_FOR_MS;
  for (let pause = 1; ; pause = Math.min(pause * 2, 50)) {
    try {
      await rename(written, path);
      return;
    } catch (error) {
      const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
      const again = process.platform === "win32" && HELD_OPEN.has(code ?? "");
      if (!again || Date.now() >= until) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
}
