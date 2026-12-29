/**
 * One program at a time for a chat. A server that starts finds the programs the one before it left running; one that says
 * nothing just then, on a busy computer, is asked again later (`adoptRunningHosts`). Were the chat opened meanwhile, a
 * second program would go on with it: two replies at work, both paid for, of which Stop reaches one.
 *
 * The lock lies in the chat's own folder, so it goes with the chat, and one whose program runs behind an agent's wall has
 * the same one.
 */
import type { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { lockFile } from "../process/file-lock";

/** A server that looks whether the chat is run holds the lock for a moment itself. */
const LOOKED_AT_MS = 2_000;

const lockOf = (chat: string): string => join(chat.slice(0, -".jsonl".length), "program.lock");

/** What a chat's program holds: the chat it runs, by its file. */
export class OneProgram {
  #held: { readonly chat: string; readonly lock: Database } | undefined;

  /** This process runs the chat with this file from here on, and no longer the one before; false: another one runs it. */
  runs(chat: string): boolean {
    if (this.#held?.chat === chat) return true;
    const path = lockOf(chat);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const lock = lockFile(path, LOOKED_AT_MS);
    if (lock === null) return false;
    this.#held?.lock.close();
    this.#held = { chat, lock };
    return true;
  }
}

/** Whether some program runs the chat with this file now. */
export function isRun(chat: string): boolean {
  const path = lockOf(chat);
  if (!existsSync(path)) return false;
  const lock = lockFile(path);
  lock?.close();
  return lock === null;
}
