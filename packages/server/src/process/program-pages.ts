import { open } from "node:fs/promises";

/** The pause after the file came from memory alone, and after some of it had to come from the disk. */
const PAUSE_MS = 20_000;
const SOON_MS = 3_000;
/** A program of 100 MB is read from memory in about 20 ms; slower than this, the disk was asked. */
const FROM_MEMORY_MS = 100;
const BYTES_AT_ONCE = 1024 * 1024;

export interface ProgramPagesOptions {
  readonly pauseMs?: number;
  readonly soonMs?: number;
  readonly fromMemoryMs?: number;
}

/**
 * Keeps a program's own file in the computer's memory: read through again and again, beside the server's one thread.
 *
 * A system short of memory throws out the pages of programs too, as they can be read again. The thread that needs such a
 * page next waits for the disk, and this server has one thread for everybody: while other programs filled the disk it
 * stood 3.8 s, and with it every chat and page (2026-12-24). Read often, the pages stay, or are back before that thread
 * wants them; while the system is throwing them out, the file is read more often.
 *
 * Returns how to stop it.
 */
export function keepProgramInMemory(
  path: string,
  { pauseMs = PAUSE_MS, soonMs = SOON_MS, fromMemoryMs = FROM_MEMORY_MS }: ProgramPagesOptions = {},
): () => void {
  const buffer = Buffer.allocUnsafeSlow(BYTES_AT_ONCE);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  /** Reads the file through and answers how long that took. Opened anew each time: an update puts another in its place. */
  const readThrough = async (): Promise<number> => {
    const from = performance.now();
    const file = await open(path, "r");
    try {
      while (!stopped && (await file.read(buffer, 0, BYTES_AT_ONCE)).bytesRead > 0);
    } finally {
      await file.close();
    }
    return performance.now() - from;
  };
  const next = (pause: number): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      readThrough().then(
        (took) => next(took > fromMemoryMs ? soonMs : pauseMs),
        // Not there for a moment (an update): the next time.
        () => next(pauseMs),
      );
    }, pause);
    timer.unref();
  };
  next(pauseMs);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
