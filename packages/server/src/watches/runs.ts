/**
 * The runs of the watches' programs. Where the user's systemd is, each is a transient service of its own: it goes on while
 * the server restarts, and writes down how it ended for the server that comes. Elsewhere it is a child of the server, which
 * ends with it.
 */

import { closeSync, openSync } from "node:fs";
import { mkdir, open, readFile, rm, stat, truncate } from "node:fs/promises";
import { join } from "node:path";
import { asSentence, firstLetters } from "@omp-app/contracts";
import { stopProcessTree } from "../process/process-tree";

/** What starting a watch's program takes. */
export interface WatchProgram {
  readonly name: string;
  readonly argv: readonly string[];
  readonly folder: string;
  readonly path: string;
}

/** How a run of a program ended. */
export interface RunEnd {
  readonly at: number;
  readonly well: boolean;
  /** How, in words: "exit code 3", "ended by the signal KILL". */
  readonly how: string;
  /** It came to an answer of its own, well or not: it was found, and nothing ended it. */
  readonly itself: boolean;
  /** Something other than the app asked it to stop, as the computer going off does: no end of its own. */
  readonly asked: boolean;
}

export interface Runs {
  /** Starts a program, its output anew; refuses with why. */
  start(program: WatchProgram): Promise<void>;
  /** The watches whose program runs now. */
  running(): Promise<ReadonlySet<string>>;
  /** How its last run ended; null when nobody knows. */
  ended(name: string): Promise<RunEnd | null>;
  stop(name: string): Promise<void>;
  /** The last lines its last run wrote. */
  says(name: string): Promise<string>;
  /** Lets go of what a program that runs wrote long ago. */
  trim(name: string): Promise<void>;
  /** Takes its files away. */
  forget(name: string): Promise<void>;
  /** The server ends. */
  close(): Promise<void>;
}

const LOG_MAX = 1024 * 1024;
const LOG_KEPT = 64 * 1024;
const SAID_LINES = 12;
const SAID_LINE_MAX = 300;
/** How long a program that is asked to stop has for it; then it is ended. */
const STOPS_WITHIN_MS = 5_000;
/** What `systemctl` ends with for a service that is not there. */
const NOT_THERE = 5;
/** What a shell ends with when a command in it could not be run, and what that says. */
const NOT_RUN: Readonly<Record<string, string>> = {
  "126": " (a command that cannot be run)",
  "127": " (a command that was not found)",
};
/** One file of a program's, its log too: one that writes without end is ended before the disk is full. */
const FILE_MAX = "5G";

const KINDS = ["log", "ended", "asked", "process"] as const;

/** The files of each watch's last run: what it wrote, how it ended, whether something else had it stop, its process. */
class RunFiles {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  of(name: string, kind: (typeof KINDS)[number]): string {
    return join(this.#folder, `${name}.${kind}`);
  }

  async clear(name: string): Promise<void> {
    await mkdir(this.#folder, { recursive: true, mode: 0o700 });
    await this.forget(name);
  }

  async forget(name: string): Promise<void> {
    for (const kind of KINDS) await rm(this.of(name, kind), { force: true });
  }

  /** systemd's three words of an end: `$SERVICE_RESULT $EXIT_CODE $EXIT_STATUS`. */
  async ended(name: string): Promise<RunEnd | null> {
    const file = this.of(name, "ended");
    const [said, at, asked] = await Promise.all([
      readFile(file, "utf8").catch(() => ""),
      stat(file).then(
        ({ mtimeMs }) => mtimeMs,
        () => null,
      ),
      stat(this.of(name, "asked")).then(
        () => true,
        () => false,
      ),
    ]);
    const [result = "", how = "", status = ""] = said.trim().split(" ");
    if (at === null || how === "") return null;
    return {
      at,
      well: result === "success" && how === "exited" && status === "0",
      how:
        result === "oom-kill"
          ? "it used too much memory"
          : how === "exited"
            ? `exit code ${status}${NOT_RUN[status] ?? ""}`
            : status === "XFSZ"
              ? `it wrote more than ${FILE_MAX} to one file`
              : `the signal ${status} stopped it`,
      itself: how === "exited" && NOT_RUN[status] === undefined,
      asked,
    };
  }

  async #tail(name: string, bytes: number): Promise<string> {
    const file = await open(this.of(name, "log")).catch(() => null);
    if (file === null) return "";
    try {
      const { size } = await file.stat();
      if (size === 0) return "";
      const { buffer, bytesRead } = await file.read({
        buffer: Buffer.alloc(Math.min(size, bytes)),
        position: Math.max(0, size - bytes),
      });
      return buffer.subarray(0, bytesRead).toString("utf8");
    } finally {
      await file.close();
    }
  }

  async says(name: string): Promise<string> {
    return (await this.#tail(name, LOG_KEPT))
      .trimEnd()
      .split("\n")
      .slice(-SAID_LINES)
      .map((line) =>
        line.length <= SAID_LINE_MAX ? line : `${firstLetters(line, SAID_LINE_MAX - 1)}…`,
      )
      .join("\n");
  }

  /** Its program goes on writing at the end, wherever that is then. */
  async trim(name: string): Promise<void> {
    const log = this.of(name, "log");
    const size = await stat(log).then(
      (found) => found.size,
      () => 0,
    );
    if (size <= LOG_MAX) return;
    const kept = await this.#tail(name, LOG_KEPT);
    await truncate(log, 0);
    const file = await open(log, "a");
    await file.appendFile(kept).finally(() => file.close());
  }
}

/** The program a command names, as a shell with this `PATH` finds it. */
export function programOf(argv: readonly string[], path: string, folder: string): string | null {
  return Bun.which(argv[0] ?? "", { PATH: path, cwd: folder });
}

const found = ({ argv, path, folder }: WatchProgram): readonly string[] => {
  const program = programOf(argv, path, folder);
  if (program === null) throw new Error(`There is no program ${argv[0]}.`);
  return [program, ...argv.slice(1)];
};

abstract class FiledRuns {
  protected readonly files: RunFiles;

  constructor(folder: string) {
    this.files = new RunFiles(folder);
  }

  ended(name: string): Promise<RunEnd | null> {
    return this.files.ended(name);
  }

  says(name: string): Promise<string> {
    return this.files.says(name);
  }

  trim(name: string): Promise<void> {
    return this.files.trim(name);
  }

  forget(name: string): Promise<void> {
    return this.files.forget(name);
  }
}

/** Runs a command of systemd's to its end; its answer and its complaint. */
async function ask(command: readonly string[], cwd?: string) {
  const asked = Bun.spawn([...command], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 20_000,
    ...(cwd === undefined ? {} : { cwd }),
  });
  const [said, complaint, code] = await Promise.all([
    asked.stdout.text(),
    asked.stderr.text(),
    asked.exited,
  ]);
  return { code, said, complaint: complaint.trim() };
}

/** A path as a quoted word of a systemd command line. */
const word = (path: string): string =>
  `"${path.replace(/[\\"]/g, "\\$&").replaceAll("$", "$$$$")}"`;

/** Each program as a transient service of the user's systemd; `folder`'s name marks the services as this server's. */
export class SystemdRuns extends FiledRuns implements Runs {
  readonly #prefix: string;

  constructor(folder: string) {
    super(folder);
    const id = new Bun.CryptoHasher("sha256").update(folder).digest("hex").slice(0, 8);
    this.#prefix = `omp-app-watch-${id}-`;
  }

  async start(program: WatchProgram): Promise<void> {
    const { name, folder, path } = program;
    const argv = found(program);
    await this.files.clear(name);
    const log = `append:${this.files.of(name, "log")}`;
    const { code, complaint } = await ask(
      [
        "systemd-run",
        "--user",
        "--collect",
        "--quiet",
        `--unit=${this.#prefix}${name}`,
        "--slice=app-ompwatches.slice",
        `--working-directory=${folder}`,
        `--setenv=PATH=${path}`,
        ...[
          `StandardOutput=${log}`,
          `StandardError=${log}`,
          // They look after things beside the chats: they give way to those, and one that leaks ends alone.
          "CPUWeight=50",
          "MemoryMax=15%",
          `LimitFSIZE=${FILE_MAX}`,
          `TimeoutStopSec=${STOPS_WITHIN_MS / 1_000}`,
          // systemd names the main process here only while it runs: when something asks the service to stop.
          `ExecStop=/bin/sh -c 'test -z "$$MAINPID" || : > "$$0"' ${word(this.files.of(name, "asked"))}`,
          `ExecStopPost=/bin/sh -c 'echo "$$SERVICE_RESULT $$EXIT_CODE $$EXIT_STATUS" > "$$0"' ${word(this.files.of(name, "ended"))}`,
        ].flatMap((property) => ["-p", property]),
        "--",
        ...argv.map((each) => each.replaceAll("$", "$$$$")),
      ],
      folder,
    );
    if (code !== 0) throw new Error(complaint || `systemd-run ended with ${code}`);
  }

  async running(): Promise<ReadonlySet<string>> {
    const units = ["systemctl", "--user", "list-units", "--plain", "--no-legend"];
    const { code, said, complaint } = await ask([...units, `${this.#prefix}*`]);
    // Not known is not "none": all of them would be started a second time.
    if (code !== 0)
      throw new Error(`systemd did not list the running watches. ${asSentence(complaint)}`);
    return new Set(
      said
        .split("\n")
        .map((line) => line.trim().split(/\s+/)[0] ?? "")
        .filter((unit) => unit.startsWith(this.#prefix))
        .map((unit) => unit.slice(this.#prefix.length).replace(/\.service$/, "")),
    );
  }

  async stop(name: string): Promise<void> {
    const unit = `${this.#prefix}${name}.service`;
    const { code, complaint } = await ask(["systemctl", "--user", "stop", unit]);
    // Taken off the list while it runs on, nobody would see it again.
    if (code !== 0 && code !== NOT_THERE)
      throw new Error(
        `systemd did not stop the watch. ${asSentence(complaint || `systemctl ended with ${code}`)}`,
      );
  }

  async close(): Promise<void> {}
}

/** What a program of the server's gets of its environment: what a program needs, nothing of the app's own. */
const GIVEN =
  /^(HOME|USER|LOGNAME|SHELL|LANG|LC_\w+|TZ|TMPDIR|TEMP|TMP|XDG_\w+|USERPROFILE|APPDATA|LOCALAPPDATA|SystemRoot|ComSpec|PATHEXT)$/;

/** When a process began, as `ps` says it; null: there is none, or no `ps`. */
async function bornAt(pid: number): Promise<number | null> {
  const command = ["env", "LC_ALL=C", "ps", "-o", "lstart=", "-p", String(pid)];
  const seen = await ask(command).catch(() => null);
  const at = Date.parse(seen?.said.trim() ?? "");
  return Number.isNaN(at) ? null : at;
}

/** Whether a process is the one that was noted; `ps` may say the same start a second apart. */
const isNoted = async ({ pid, born }: { readonly pid: number; readonly born: number }) =>
  Math.abs(((await bornAt(pid)) ?? 0) - born) <= 2_000;

/** Each program as a child of the server. */
export class ChildRuns extends FiledRuns implements Runs {
  readonly #children = new Map<string, Bun.Subprocess>();
  readonly #env: Readonly<Record<string, string | undefined>>;

  constructor(folder: string, env: Readonly<Record<string, string | undefined>>) {
    super(folder);
    this.#env = env;
  }

  async start(program: WatchProgram): Promise<void> {
    const { name, folder, path } = program;
    const argv = found(program);
    await this.#endLeft(name);
    await this.files.clear(name);
    const given = Object.entries(this.#env).filter(([key]) => GIVEN.test(key));
    const log = openSync(this.files.of(name, "log"), "a", 0o600);
    try {
      const child = Bun.spawn([...argv], {
        cwd: folder,
        env: { ...Object.fromEntries(given), PATH: path },
        stdin: "ignore",
        stdout: log,
        stderr: log,
        // A group of its own, to end what it started with it.
        detached: true,
      });
      this.#children.set(name, child);
      const born = await bornAt(child.pid);
      if (born !== null)
        await Bun.write(this.files.of(name, "process"), JSON.stringify({ pid: child.pid, born }));
      void child.exited.then(async () => {
        // Stopped by the app, or as the server ends: no end of its own.
        if (this.#children.get(name) !== child) return;
        const { exitCode, signalCode } = child;
        const how =
          signalCode === null
            ? `${exitCode === 0 ? "success" : "exit-code"} exited ${exitCode}`
            : `signal killed ${signalCode.replace(/^SIG/, "")}`;
        await Bun.write(this.files.of(name, "ended"), how).finally(() =>
          this.#children.delete(name),
        );
      });
    } finally {
      closeSync(log);
    }
  }

  async running(): Promise<ReadonlySet<string>> {
    return new Set(this.#children.keys());
  }

  /** Ends what runs on from a server that was killed: it took none of its programs with it. */
  async #endLeft(name: string): Promise<void> {
    const noted = await readFile(this.files.of(name, "process"), "utf8")
      .then((text) => JSON.parse(text) as { readonly pid: number; readonly born: number })
      .catch(() => null);
    if (noted === null || !(await isNoted(noted))) return;
    const left = { pid: noted.pid, exitCode: null };
    stopProcessTree(left, "SIGTERM");
    for (let waited = 0; waited < STOPS_WITHIN_MS && (await isNoted(noted)); waited += 100)
      await Bun.sleep(100);
    stopProcessTree(left, "SIGKILL");
  }

  async stop(name: string): Promise<void> {
    const child = this.#children.get(name);
    if (child === undefined) return this.#endLeft(name);
    this.#children.delete(name);
    stopProcessTree(child, "SIGTERM");
    const late = Bun.sleep(STOPS_WITHIN_MS).then(() => "late");
    if ((await Promise.race([child.exited, late])) !== "late") return;
    stopProcessTree(child, "SIGKILL");
    await child.exited;
  }

  async close(): Promise<void> {
    await Promise.all([...this.#children.keys()].map((name) => this.stop(name)));
  }
}
