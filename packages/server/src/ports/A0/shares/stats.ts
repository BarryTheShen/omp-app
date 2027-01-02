import { mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { Logger } from "../../../logging/logger";
import { stopProcessTree } from "../../../process/process-tree";

/** How long omp's stats page may take to start listening: its first start builds its page. */
export const STATS_START_MS = 120_000;

/** How long the server waits for omp's live stream to answer once, which starts omp's watcher. */
const LIVE_MS = 10_000;

/** The line `omp stats` prints once its page listens, `Dashboard available at: http://127.0.0.1:43123`: its port. */
const READY = /Dashboard available at:\s*https?:\/\/[^\s/:]+:(\d+)/;

/** What omp opens an address with: on a Mac, and on Linux. */
const OPENERS = ["open", "xdg-open"];

export interface OmpStatsOptions {
  /** How the server starts omp (`omp`, or the bundled one). */
  readonly command: readonly string[];
  readonly env: Record<string, string>;
  /** A folder of its own, for what stands in for the system's openers. */
  readonly folder: string;
  readonly logger?: Logger;
  readonly startMs?: number;
}

/**
 * omp's statistics page (#2836 D6): `omp stats` on a port of the system's choosing at 127.0.0.1, started when first asked
 * (the app's own launch asks a little after it starts, `earlyStats`) and kept while the server runs, so the shares can
 * open it on the paired devices. omp opens the page in the browser of the computer it runs on once it listens, which put a
 * tab in front of whoever sits there at each start of the server: in its PATH the system's openers do nothing.
 */
export class OmpStats {
  readonly #options: OmpStatsOptions;
  #child: Bun.Subprocess<"ignore", "pipe", "ignore"> | null = null;
  #port: number | null = null;
  #starting: Promise<number> | null = null;

  constructor(options: OmpStatsOptions) {
    this.#options = options;
  }

  /** The page's port, once it listens; started first if it does not run. */
  start(): Promise<number> {
    if (this.#port !== null && this.#child !== null && this.#child.exitCode === null)
      return Promise.resolve(this.#port);
    this.#starting ??= this.#spawn().finally(() => {
      this.#starting = null;
    });
    return this.#starting;
  }

  /** Stops the page with its process group. */
  stop(): void {
    const child = this.#child;
    this.#child = null;
    this.#port = null;
    if (child === null || child.exitCode !== null) return;
    stopProcessTree(child, "SIGTERM");
  }

  async #spawn(): Promise<number> {
    this.stop();
    const { env, folder } = this.#options;
    mkdirSync(folder, { recursive: true });
    for (const opener of OPENERS)
      writeFileSync(join(folder, opener), "#!/bin/sh\n", { mode: 0o755 });
    const child = Bun.spawn(
      [...this.#options.command, "stats", "--port", "0", "--host", "127.0.0.1"],
      {
        env: {
          ...env,
          PATH: [folder, ...(env.PATH === undefined ? [] : [env.PATH])].join(delimiter),
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        // Its own process group, so that its own children stop with it.
        detached: true,
      },
    );
    this.#child = child;
    const port = await this.#ready(child);
    if (port === null) {
      this.stop();
      throw new Error("Could not start omp's statistics page.");
    }
    this.#port = port;
    this.#options.logger?.info("stats.started", { port, pid: child.pid });
    void this.#live(port);
    void child.exited.then((code) => {
      if (this.#child !== child) return;
      this.#child = null;
      this.#port = null;
      this.#options.logger?.info("stats.ended", { code });
    });
    return port;
  }

  /**
   * Opens omp's live stream (`/api/events`) once and closes it after its first answer. Opening it starts omp's watcher,
   * which runs as long as the page does: omp then reads a chat again shortly after each write, and all of them every few
   * minutes, so its numbers are current when the app asks instead of read while the app waits.
   */
  async #live(port: number): Promise<void> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), LIVE_MS);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/events`, {
        signal: stop.signal,
        redirect: "error",
      });
      await response.body?.getReader().read();
    } catch {
      // A page that cannot be watched is still read when asked.
    } finally {
      clearTimeout(timer);
      stop.abort();
    }
  }

  /**
   * Reads omp's output until it names the page's address; null when it ends or takes too long first. The output is read
   * on to its end after that and dropped, so omp's later lines never meet a closed pipe (EPIPE would stop it).
   */
  async #ready(child: Bun.Subprocess<"ignore", "pipe", "ignore">): Promise<number | null> {
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let found: (port: number | null) => void = () => undefined;
    const ready = new Promise<number | null>((resolve) => {
      found = resolve;
    });
    void (async () => {
      let named = false;
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (done) break;
        if (named) continue;
        text += decoder.decode(value, { stream: true });
        const port = Number(READY.exec(text)?.[1] ?? Number.NaN);
        if (Number.isNaN(port)) continue;
        named = true;
        text = "";
        found(Number.isInteger(port) && port > 0 && port < 65_536 ? port : null);
      }
      found(null);
    })();
    const timer = setTimeout(() => found(null), this.#options.startMs ?? STATS_START_MS);
    try {
      return await ready;
    } finally {
      clearTimeout(timer);
    }
  }
}
