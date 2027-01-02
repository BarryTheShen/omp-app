/**
 * omp-app updating itself (Settings → App → omp-app): looks for the newest release on GitHub, and installs one (a newer
 * release, or the one before for Go back) on the server's own computer. The package is downloaded into the app's data
 * folder and checked against the release's checksums, which the release's key signed (`RELEASE_KEY`); the install and the
 * restart run in a unit of their own outside the server's service (`systemd-run --user`), since restarting the service
 * ends every process in it. That needs the installed package running as the `omp-app` user service, and `sudo` without a
 * password; elsewhere the reason and the command to run instead. A release carries the omp it pins, so nothing installs
 * while omp's update job has an omp waiting to be switched to: that move goes only through the job's switch.
 *
 * Files in `<app data>/updates`: `v<version>/` (a downloaded package and the release's `SHA256SUMS`; this release's and
 * the one before are kept), `last.json` (`{ version: 1, from, to, at }`, written before an install: after it, the new
 * server shows it and Go back installs `from`), `failed.json` (`{ version: 1, to }`, written by the install unit when
 * apt fails) and `install-<version>.log` (that unit's output).
 */

import { spawn } from "node:child_process";
import { createHash, verify } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  APP_RELEASES,
  AppFailure,
  type AppUpdateProgress,
  type AppUpdates,
  AppVersion,
  asSentence,
  type GoesBackTo,
  isNewerRelease,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { z } from "zod";

const LATEST = "https://api.github.com/repos/BarryTheShen/omp-app/releases/latest";
/** A look for the newest release older than this is made again when Settings asks. */
const CHECK_EVERY_MS = 60 * 60_000;
const CHECK_TIMEOUT_MS = 15_000;
/** Settings waits this long for such a look, then shows what is known; the look goes on. */
const CHECK_WAIT_MS = 1_500;
/** What this computer can install is asked of it again after this long: each time takes a third of a second. */
const INSTALL_KEPT_MS = 5 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
/** The installed app's user service: the unit whose restart moves the server to the new release. */
const SERVICE = "omp-app.service";
/**
 * The public half of the key a release's checksums are signed with (Ed25519, DER in base64): whoever can change the files of
 * a release at GitHub does not have the other half, which only the release workflow's last job may use
 * (docs/releasing.md). The old desktop app holds the same one (`apps/desktop/src-tauri/src/update.rs`).
 */
export const RELEASE_KEY = "MCowBQYDK2VwAyEAr7iju7YdDspD6Xjic2s4JrEkNEUVsUF58jvv1C4lAYU=";

/**
 * The last release without pi. It is the first that knows what a chat of a harness it does not have is, and leaves it be
 * (`harness/newer-chat.ts`); to one from before it such a chat is nowhere. FILLED IN AT THE RELEASE OF PI, with the release
 * published just before that one. While it is null no older release at all is installed over chats on pi.
 */
export const RELEASE_BEFORE_PI: string | null = null;

export interface RunResult {
  readonly code: number;
  readonly output: string;
}

export interface AppUpdaterOptions {
  /** `<app data>/updates`. */
  readonly dir: string;
  /** The release this server runs. */
  readonly installed: string;
  /** omp's update job's status file (`<app data>/omp-update.json`); absent where no such job runs. */
  readonly ompStatus?: string;
  /** Whether a chat of another harness than omp is on this computer. */
  readonly othersChats?: () => Promise<boolean>;
  /** Another release than `RELEASE_BEFORE_PI`, in tests. */
  readonly beforePi?: string;
  /** Another key than `RELEASE_KEY`, in tests. */
  readonly releaseKey?: string;
  readonly fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /** Runs a command to its end (`dpkg-query`, `sudo -n true`, `systemd-run`), replaced in tests. */
  readonly run?: (command: string, args: readonly string[]) => Promise<RunResult>;
  /** How often an install under way is looked at; default 2 s. */
  readonly lookMs?: number;
  /** This process's control groups (`/proc/self/cgroup`), replaced in tests. */
  readonly cgroup?: () => Promise<string>;
  readonly now?: () => Date;
}

const Latest = z.object({ tag_name: z.string(), published_at: z.string().min(1) });
const LastFile = z.object({
  version: z.literal(1),
  from: AppVersion,
  to: AppVersion,
  at: z.string().min(1),
});
const FailedFile = z.object({ version: z.literal(1), to: AppVersion });
const OmpJob = z.object({
  pending: z.string().optional(),
  running: z.string().optional(),
  blocked: z.string().optional(),
});

type Job = NonNullable<AppUpdates["job"]>;
type Install = AppUpdates["install"];

const message = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

function runCommand(command: string, args: readonly string[]): Promise<RunResult> {
  return new Promise((done) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on("error", (failure) => done({ code: 127, output: failure.message }));
    child.on("close", (code) => done({ code: code ?? 1, output }));
  });
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** How an install's log ends; empty without one. */
const lastLines = async (log: string): Promise<string> =>
  (await readFile(log, "utf8").catch(() => "")).trim().split("\n").slice(-3).join(" ");

/**
 * How long an install waits for the package system's lock (held while the system or someone else installs): long enough
 * for the system's own updates, which hold it a few minutes. A lock held past it is named in Settings (`busyDetail`).
 */
export const LOCK_WAIT_S = 600;

/** The install unit's script: apt, then the service's restart; on a failure, the version it could not install. */
const INSTALL_SCRIPT = [
  `if sudo -n env DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=${LOCK_WAIT_S} install -y -q --allow-downgrades "$1" >"$2" 2>&1; then`,
  `  systemctl --user daemon-reload; systemctl --user restart ${SERVICE}`,
  "else",
  `  printf '{"version":1,"to":"%s"}\\n' "$4" >"$3"`,
  "fi",
].join("\n");

export class AppUpdater {
  readonly #options: AppUpdaterOptions;
  readonly #fetch: NonNullable<AppUpdaterOptions["fetch"]>;
  readonly #run: NonNullable<AppUpdaterOptions["run"]>;
  readonly #now: () => Date;
  #latest: AppUpdates["latest"] = null;
  #checkedAt: Date | null = null;
  #checkProblem: string | null = null;
  #checking: Promise<void> | null = null;
  #canInstall: { readonly at: number; readonly answer: Promise<Install> } | null = null;
  #job: Job | null = null;
  /** The package's bytes received so far by the update under way, and how many it has (null: the download did not say). */
  #received = 0;
  #total: number | null = null;
  #last: AppUpdates["last"] = null;
  readonly #ready: Promise<void>;

  constructor(options: AppUpdaterOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#run = options.run ?? runCommand;
    this.#now = options.now ?? (() => new Date());
    this.#ready = this.#readFiles();
  }

  /** What an earlier update left: the one that brought this release, or the one that failed to install. */
  async #readFiles(): Promise<void> {
    const { dir, installed } = this.#options;
    const last = LastFile.safeParse(await readJson(join(dir, "last.json")));
    if (last.success && last.data.to === installed) {
      this.#last = { from: last.data.from, to: last.data.to, at: last.data.at };
    }
    const failed = FailedFile.safeParse(await readJson(join(dir, "failed.json")));
    if (failed.success && failed.data.to !== installed) {
      const log = join(dir, `install-${failed.data.to}.log`);
      const tail = await lastLines(log);
      this.#job = {
        version: failed.data.to,
        step: "failed",
        at:
          (last.success && last.data.to === failed.data.to ? last.data.at : null) ??
          this.#now().toISOString(),
        detail:
          (await this.#busyDetail(tail)) ??
          `Could not install the package${tail === "" ? "" : `: ${tail}`} (${log}).`,
      };
    }
  }

  /**
   * Why an install found the package system busy, when that is why it failed: apt names the process holding the lock
   * ("It is held by process N (apt)"). Says what that process is and since when, as one that ran on for hours has hung
   * (a `sudo apt upgrade` whose terminal is gone, 2026-12-07) and blocks every install until it is ended. Null for any
   * other failure.
   */
  async #busyDetail(tail: string): Promise<string | null> {
    if (!tail.includes("lock")) return null;
    const pid = /held by process (\d+)/.exec(tail)?.[1];
    const waited = `Another installation blocked the package system for the ${LOCK_WAIT_S / 60} minutes that the update waited`;
    if (pid === undefined) return `${waited}. Select Update again when it is finished.`;
    const seen = await this.#run("ps", ["-o", "lstart=,args=", "-p", pid]);
    const line = seen.output.trim();
    if (seen.code !== 0 || line === "") {
      return `${waited} (process ${pid}). It has ended, so select Update again.`;
    }
    // `lstart` is 24 characters ("Sun Dec  6 17:39:00 2026"); the command follows.
    const since = line.slice(0, 24).replace(/\s+/g, " ").trim();
    const command = line.slice(24).trim();
    return `${waited}. The command is \`${command}\` (process ${pid}), running since ${since}. If it no longer responds, end it with \`sudo kill ${pid}\`, then select Update again.`;
  }

  /**
   * The updates as Settings shows them. The newest release is looked for when that is asked, and an hour after the last
   * look; an hourly look that takes long is not waited for (it held Settings for up to 15 s).
   */
  async read(options: { readonly check?: boolean } = {}): Promise<AppUpdates> {
    await this.#ready;
    const stale =
      this.#checkedAt === null ||
      this.#now().getTime() - this.#checkedAt.getTime() >= CHECK_EVERY_MS;
    if (options.check === true) await this.#check();
    else if (stale) await Promise.race([this.#check(), Bun.sleep(CHECK_WAIT_MS)]);
    return await this.#snapshot();
  }

  /**
   * Where Go back goes, when not to what ran here before the last update: with a chat on pi on this computer never to a
   * release from before `RELEASE_BEFORE_PI`, which would not find that chat. An update can pass that release by.
   */
  async goesBackTo(): Promise<GoesBackTo | null> {
    await this.#ready;
    const from = this.#last?.from;
    const oldest = await this.#oldest();
    if (from === undefined || oldest === null || !isNewerRelease(oldest, from)) return null;
    return {
      to: oldest,
      why: `Going back stops at ${brand.name} ${oldest}: ${from}, which ran here before the update, does not know the chats on pi and would lose sight of them.`,
    };
  }

  /** The oldest release that may be installed; null: any. */
  async #oldest(): Promise<string | null> {
    const { othersChats, installed, beforePi = RELEASE_BEFORE_PI } = this.#options;
    if ((await othersChats?.()) !== true) return null;
    return beforePi ?? installed;
  }

  /** The last update, whose `from` Go back installs; null where there is nothing it may go back to. */
  async #lastUpdate(): Promise<AppUpdates["last"]> {
    const instead = await this.goesBackTo();
    if (this.#last === null || instead?.to === this.#options.installed) return null;
    return instead === null ? this.#last : { ...this.#last, from: instead.to };
  }

  async #snapshot(): Promise<AppUpdates> {
    return {
      installed: this.#options.installed,
      latest: this.#latest,
      checkedAt: this.#checkedAt?.toISOString() ?? null,
      ...(this.#checkProblem === null ? {} : { checkProblem: this.#checkProblem }),
      install: await this.#install(),
      job: this.#job,
      last: await this.#lastUpdate(),
    };
  }

  /** How far the update this server started has gone, for a progress bar; null when it started none. */
  progress(): AppUpdateProgress | null {
    if (this.#job === null) return null;
    return {
      version: this.#job.version,
      step: this.#job.step,
      received: this.#received,
      total: this.#total,
    };
  }

  /** One look at a time; a second asker waits for the one under way. */
  #check(): Promise<void> {
    this.#checking ??= (async () => {
      try {
        const answer = await this.#fetch(LATEST, {
          headers: { accept: "application/vnd.github+json", "user-agent": "omp-app" },
          signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        });
        if (!answer.ok) throw new Error(`GitHub returned ${answer.status}`);
        const release = Latest.parse(await answer.json());
        const version = AppVersion.safeParse(release.tag_name.replace(/^v/, ""));
        if (!version.success)
          throw new Error(`The latest release has an unexpected name, ${release.tag_name}`);
        // The command for doing it by hand names the release.
        if (this.#latest?.version !== version.data) this.#canInstall = null;
        this.#latest = { version: version.data, at: release.published_at };
        this.#checkProblem = null;
      } catch (failure) {
        this.#checkProblem = `Could not check for the latest version. ${asSentence(message(failure))}`;
      } finally {
        this.#checkedAt = this.#now();
        this.#checking = null;
      }
    })();
    return this.#checking;
  }

  #install(): Promise<Install> {
    const at = this.#now().getTime();
    if (this.#canInstall === null || at - this.#canInstall.at >= INSTALL_KEPT_MS)
      this.#canInstall = { at, answer: this.#askInstall() };
    return this.#canInstall.answer;
  }

  /** Whether this server can install a release itself; when not, why, and what to run instead. */
  async #askInstall(): Promise<Install> {
    const { installed } = this.#options;
    const byHand = (version: string): string =>
      `wget ${APP_RELEASES}/download/v${version}/omp-app_${version}_amd64.deb && sudo apt install ./omp-app_${version}_amd64.deb && systemctl --user restart ${SERVICE}`;
    const command = this.#latest === null ? {} : { command: byHand(this.#latest.version) };
    // A server run from its source says "dev" or its package's "0.0.0".
    if (installed === "0.0.0" || !AppVersion.safeParse(installed).success) {
      return {
        possible: false,
        reason: "This server is a development build and cannot update itself.",
      };
    }
    const cgroup = await (
      this.#options.cgroup ?? (() => readFile("/proc/self/cgroup", "utf8"))
    )().catch(() => "");
    if (!cgroup.includes(`/${SERVICE}`)) {
      return {
        possible: false,
        reason:
          "This server does not run as the omp-app service, so it cannot restart to install an update.",
        ...command,
      };
    }
    // biome-ignore lint/suspicious/noTemplateCurlyInString: dpkg-query's own format, not a template
    const dpkg = await this.#run("dpkg-query", ["-W", "-f=${Version}", "omp-app"]);
    if (dpkg.code !== 0 || dpkg.output.trim() !== installed) {
      return {
        possible: false,
        reason: "This server was not installed from the omp-app package.",
        ...command,
      };
    }
    if (this.#options.ompStatus !== undefined) {
      const job = OmpJob.safeParse(await readJson(this.#options.ompStatus));
      const held = job.success
        ? (job.data.running ?? job.data.pending ?? job.data.blocked)
        : undefined;
      if (held !== undefined) {
        return {
          possible: false,
          reason: `An omp update is running or waiting (${held}). ${brand.name} can be updated afterwards, because each release includes its own omp version.`,
        };
      }
    }
    if ((await this.#run("sudo", ["-n", "true"])).code !== 0) {
      return {
        possible: false,
        reason: "Updates require sudo without a password for this account on the server.",
        ...command,
      };
    }
    return { possible: true };
  }

  /** Starts installing `version`: returns once the download began; the server restarts when it is installed. */
  async update(version: string): Promise<AppUpdates> {
    await this.#ready;
    if (this.#job !== null && this.#job.step !== "failed") {
      throw new AppFailure({
        code: "conflict",
        message: `${brand.name} ${this.#job.version} is already being installed.`,
        retryable: false,
      });
    }
    if (version === this.#options.installed) {
      throw new AppFailure({
        code: "invalid_args",
        message: `This server already runs ${brand.name} ${version}.`,
        retryable: false,
      });
    }
    // Noted before the look at what this computer can install, which takes a moment: a second press meanwhile (on another
    // device) installed twice and restarted the server twice.
    const failedBefore = this.#job;
    this.#job = { version, step: "downloading", at: this.#now().toISOString() };
    this.#received = 0;
    this.#total = null;
    this.#canInstall = null;
    const oldest = await this.#oldest();
    if (oldest !== null && isNewerRelease(oldest, version)) {
      this.#job = failedBefore;
      throw new AppFailure({
        code: "conflict",
        message: `${brand.name} ${version} does not know the chats on pi that are on this computer, and would lose sight of them. ${oldest} is the oldest that can be installed.`,
        retryable: false,
      });
    }
    const install = await this.#install();
    if (!install.possible) {
      this.#job = failedBefore;
      throw new AppFailure({ code: "permission", message: install.reason, retryable: false });
    }
    void this.#installRelease(version).catch((failure: unknown) => {
      this.#job = {
        version,
        step: "failed",
        at: this.#now().toISOString(),
        detail: message(failure),
      };
    });
    return await this.#snapshot();
  }

  async #download(url: string): Promise<Buffer> {
    const answer = await this.#fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!answer.ok) throw new Error(`${url} returned ${answer.status}`);
    return Buffer.from(await answer.arrayBuffer());
  }

  /** The package, counted as it arrives (`progress`). */
  async #downloadCounted(url: string): Promise<Buffer> {
    const answer = await this.#fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!answer.ok) throw new Error(`${url} returned ${answer.status}`);
    const length = Number(answer.headers.get("content-length"));
    this.#total = Number.isInteger(length) && length > 0 ? length : null;
    if (answer.body === null) return Buffer.alloc(0);
    const chunks: Uint8Array[] = [];
    for await (const chunk of answer.body) {
      chunks.push(chunk);
      this.#received += chunk.byteLength;
    }
    return Buffer.concat(chunks);
  }

  /** What a release's `SHA256SUMS` says, once the signature beside it shows that the release's key made it. */
  async #checksums(version: string): Promise<string> {
    const url = `${APP_RELEASES}/download/v${version}/SHA256SUMS`;
    const sums = await this.#download(url);
    const answer = await this.#fetch(`${url}.sig`, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!answer.ok && answer.status !== 404)
      throw new Error(`${url}.sig returned ${answer.status}`);
    const signature = Buffer.from(answer.ok ? await answer.arrayBuffer() : new ArrayBuffer(0));
    const key = Buffer.from(this.#options.releaseKey ?? RELEASE_KEY, "base64");
    if (!verify(null, sums, { key, format: "der", type: "spki" }, signature)) {
      throw new Error(
        `Release ${version} is not signed with ${brand.name}'s key, so it was not installed. Older releases without a signature can only be installed manually.`,
      );
    }
    return sums.toString("utf8");
  }

  /** Downloads a release's package to `path`, once its checksum is the one the release's signed list gives. */
  async #fetchPackage(version: string, name: string, path: string): Promise<void> {
    const expected = (await this.#checksums(version))
      .split("\n")
      .map((line) => line.trim().split(/\s+\*?/))
      .find((fields) => fields[1] === name)?.[0];
    if (expected === undefined) throw new Error(`Release ${version} has no checksum for ${name}.`);
    const deb = await this.#downloadCounted(`${APP_RELEASES}/download/v${version}/${name}`);
    const actual = createHash("sha256").update(deb).digest("hex");
    if (actual !== expected.toLowerCase()) {
      throw new Error(
        `The downloaded file ${name} does not match the release's checksum, so it was not installed.`,
      );
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, deb);
  }

  async #installRelease(version: string): Promise<void> {
    const { dir, installed } = this.#options;
    const name = `omp-app_${version}_amd64.deb`;
    const path = join(dir, `v${version}`, name);
    // Go back installs the package this computer ran before, kept and checked when it was downloaded: the release may be
    // one from before releases were signed.
    const kept = version === this.#last?.from && existsSync(path);
    if (!kept) await this.#fetchPackage(version, name, path);
    // Only this release's package and the running one's folder stay (the running one is the next Go back).
    for (const entry of await readdir(dir).catch(() => [])) {
      if (/^v\d+\.\d+\.\d+$/.test(entry) && entry !== `v${version}` && entry !== `v${installed}`) {
        await rm(join(dir, entry), { recursive: true, force: true });
      }
    }
    await rm(join(dir, "failed.json"), { force: true });
    await writeFile(
      join(dir, "last.json"),
      `${JSON.stringify({ version: 1, from: installed, to: version, at: this.#now().toISOString() })}\n`,
    );
    this.#job = { version, step: "installing", at: this.#now().toISOString() };
    const unit = `omp-app-update-${version.replaceAll(".", "-")}-${this.#now().getTime()}`;
    const started = await this.#run("systemd-run", [
      "--user",
      `--unit=${unit}`,
      "--collect",
      "sh",
      "-c",
      INSTALL_SCRIPT,
      "omp-app-update",
      path,
      join(dir, `install-${version}.log`),
      join(dir, "failed.json"),
      version,
    ]);
    if (started.code !== 0)
      throw new Error(`Could not start the installation. ${asSentence(started.output.trim())}`);
    // The unit installs and restarts the service: this process ends with it, unless the install failed.
    void this.#watchInstall(version, unit);
  }

  /**
   * Looks until the install's unit has ended, however long the package system made it wait. This server running on then
   * means that it failed: by `failed.json` when apt did, else with what its log ends in (the restart failed, or the unit
   * was ended). It used to look for four minutes, then showed "installing" for good and refused every update.
   */
  async #watchInstall(version: string, unit: string): Promise<void> {
    // One "not active" may be a moment's trouble with the service manager.
    for (let ended = 0; ended < 2; ) {
      await Bun.sleep(this.#options.lookMs ?? 2_000);
      const { code } = await this.#run("systemctl", ["--user", "is-active", `${unit}.service`]);
      ended = code === 0 ? 0 : ended + 1;
    }
    await this.#readFiles();
    if (this.#job?.step !== "installing") return;
    const log = join(this.#options.dir, `install-${version}.log`);
    const tail = await lastLines(log);
    this.#job = {
      version,
      step: "failed",
      at: this.#now().toISOString(),
      detail: `The installation ended, but the server did not restart${tail === "" ? "" : `: ${tail}`} (${log}).`,
    };
  }
}
