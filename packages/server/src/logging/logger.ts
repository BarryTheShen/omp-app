import { appendFileSync, chmodSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { appendFile, chmod, rename } from "node:fs/promises";
import { logPath } from "./files";
import { scrubText, truncate } from "./scrub";

/** Both files together stay under this: the current one and the one before it. */
export const DEFAULT_MAX_LOG_BYTES = 15 * 1024 * 1024;

type FieldValue = string | number | boolean | null | undefined | readonly (string | number)[];
export type LogFields = Readonly<Record<string, FieldValue>>;
type Level = "INFO" | "WARN" | "ERROR";

export interface Logger {
  /** The current log file (older lines are in the same name with `.1`). */
  readonly path: string;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  /** Exact secret values (this launch's token) that must never be written, whatever the text. */
  addSecret(value: string): void;
  /** Resolves once every line said so far is in the file (or could not be written). */
  flush(): Promise<void>;
}

/**
 * The log for what is said of one chat: of a harness other than omp, each line names it (`harness=`), so an update of
 * omp can leave those out. omp's lines stay as they are.
 */
export function chatLog(logger: Logger, harness: string | undefined): Logger {
  if (harness === undefined) return logger;
  return {
    path: logger.path,
    info: (event, fields) => logger.info(event, { ...fields, harness }),
    warn: (event, fields) => logger.warn(event, { ...fields, harness }),
    error: (event, fields) => logger.error(event, { ...fields, harness }),
    addSecret: (value) => logger.addSecret(value),
    flush: () => logger.flush(),
  };
}

export interface LoggerOptions {
  readonly dir: string;
  /** Total size of the two files; default 15 MiB. */
  readonly maxBytes?: number;
  readonly now?: () => Date;
}

/** Most values are cut at this; a stack trace is worth more room. */
const FIELD_VALUE_MAX = 300;
const STACK_VALUE_MAX = 2_000;
/** How far past the cut a value is looked through for secrets: one the cut goes through is whole there. */
const PAST_THE_CUT = 4_000;

function formatValue(
  key: string,
  value: FieldValue,
  secrets: readonly string[],
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = Array.isArray(value) ? value.join(",") : String(value);
  const most = key === "stack" ? STACK_VALUE_MAX : FIELD_VALUE_MAX;
  // Scrubbed before it is cut and quoted: a key the cut went through was too short for the rules, and stayed.
  const looked = most + PAST_THE_CUT;
  const clean = scrubText(text.slice(0, looked), secrets);
  const short = truncate(clean, most, Math.max(text.length - looked, 0));
  // A value with spaces, quotes or line breaks is JSON-quoted (which escapes the line breaks), so
  // one event is always one line.
  return /^[\w./:@+,-]+$/.test(short) ? short : JSON.stringify(short);
}

/** Nothing ever wakes a wait on it: a pause for a process that ends, where no timer runs any more. */
const pause = new Int32Array(new SharedArrayBuffer(4));
/** The loggers with lines that are not in their file yet: the process writes them as it ends. */
const unwritten = new Set<FileLogger>();
process.on("exit", () => {
  for (const logger of unwritten) logger.finish();
});

/**
 * Lines are written beside the server's one thread, those said meanwhile together: a line written on it waited 0.6 s for
 * a disk another program was filling, and every chat with it (2026-12-24).
 */
class FileLogger implements Logger {
  readonly path: string;
  readonly #previous: string;
  readonly #halfMax: number;
  readonly #now: () => Date;
  readonly #secrets: string[] = [];
  /** What the file holds; the lines being written now; those said since. */
  #bytes = 0;
  #going = "";
  #waiting = "";
  #writing: Promise<void> = Promise.resolve();

  constructor(options: LoggerOptions) {
    mkdirSync(options.dir, { recursive: true, mode: 0o700 });
    this.path = logPath(options.dir);
    this.#previous = `${this.path}.1`;
    this.#halfMax = Math.floor((options.maxBytes ?? DEFAULT_MAX_LOG_BYTES) / 2);
    this.#now = options.now ?? (() => new Date());
    this.#bytes = existsSync(this.path) ? statSync(this.path).size : 0;
    if (this.#bytes < this.#halfMax) return;
    try {
      renameSync(this.path, this.#previous);
      this.#bytes = 0;
      chmodSync(this.#previous, 0o600);
    } catch {
      // Keep appending to the current file if the rename is refused.
    }
  }

  info(event: string, fields?: LogFields): void {
    this.#write("INFO", event, fields);
  }

  warn(event: string, fields?: LogFields): void {
    this.#write("WARN", event, fields);
  }

  error(event: string, fields?: LogFields): void {
    this.#write("ERROR", event, fields);
  }

  addSecret(value: string): void {
    if (value.length >= 6) this.#secrets.push(value);
  }

  flush(): Promise<void> {
    return this.#writing;
  }

  /** As the process ends: what is not in the file yet, now. Lines on their way get a moment, or they stood there twice. */
  finish(): void {
    try {
      const due = this.#bytes + Buffer.byteLength(this.#going);
      const landed = () => existsSync(this.path) && statSync(this.path).size >= due;
      for (let i = 0; i < 20 && !landed(); i++) Atomics.wait(pause, 0, 0, 5);
      appendFileSync(this.path, `${landed() ? "" : this.#going}${this.#waiting}`, { mode: 0o600 });
    } catch {
      // The process ends all the same.
    }
  }

  #write(level: Level, event: string, fields: LogFields | undefined): void {
    const parts = [this.#now().toISOString(), level.padEnd(5), event];
    for (const [key, value] of Object.entries(fields ?? {})) {
      const formatted = formatValue(key, value, this.#secrets);
      if (formatted !== undefined) parts.push(`${key}=${formatted}`);
    }
    this.#waiting += `${scrubText(parts.join(" "), this.#secrets)}\n`;
    if (unwritten.has(this)) return;
    unwritten.add(this);
    this.#writing = this.#drain();
  }

  async #drain(): Promise<void> {
    while (this.#waiting !== "") {
      // As many lines as the file still takes: a burst keeps to the limit too.
      const room = this.#halfMax - this.#bytes;
      const end = this.#waiting.length > room ? this.#waiting.indexOf("\n", room) + 1 : undefined;
      this.#going = this.#waiting.slice(0, end);
      this.#waiting = end === undefined ? "" : this.#waiting.slice(end);
      try {
        await appendFile(this.path, this.#going, { mode: 0o600 });
        this.#bytes += Buffer.byteLength(this.#going);
        this.#going = "";
        if (this.#bytes >= this.#halfMax) {
          await rename(this.path, this.#previous);
          this.#bytes = 0;
          await chmod(this.#previous, 0o600);
        }
      } catch {
        // A log that can't be written, or moved aside, must never take the app down with it.
        this.#going = "";
      }
    }
    unwritten.delete(this);
  }
}

export function createLogger(options: LoggerOptions): Logger {
  return new FileLogger(options);
}

/** For tests and embeddings that don't log: every call is a no-op. */
export function createNullLogger(): Logger {
  return {
    path: "",
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    addSecret: () => undefined,
    flush: () => Promise.resolve(),
  };
}
