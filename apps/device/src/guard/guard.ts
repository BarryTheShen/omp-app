/**
 * `omp-app-device-guard` (#20): the root-owned part of agent access on a machine. It owns what a session of the agent
 * account must not be able to undo:
 * - **the switch's deadline:** access turns off at its end time even if the person's agent stops;
 * - **the sessions:** each stream gets its own `sshd -i` as the agent account, all in one systemd slice that `off`
 *   stops, so nothing a session started survives;
 * - **the key:** the turn-on's public key is the only one sshd accepts, removed at off;
 * - **who allows:** the person's password, or a job without sudo signed by a phone they added with it (`phones.ts`);
 * - **the records:** the wrapper reports each command to the guard, which keeps the log and tells the agent.
 *
 * Two sockets in its run folder: `control.sock` (the person's agent only: owner-only) and `records.sock` (the wrapper,
 * as the agent account). Lines of JSON, then, for `open`, the session's raw bytes.
 */

import { chmod, chown, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, posix, relative } from "node:path";
import { AccessPhoneAsk, type PhoneAllowance } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { z } from "zod";
import { SERVER_NAME } from "../agent/guard-client";
import type { AgentAccount } from "./account";
import { SteadyClock } from "./clock";
import { checkFolder, sharedAt } from "./folders";
import {
  covers,
  folderConflict,
  type HeldFolder,
  JOB_FOLDERS_MAX,
  type Job,
  type JobPlan,
  jobText,
  named,
  outermost,
  reviewedText,
  SUDO_WAS_ALLOWED,
  within,
} from "./job";
import { peerPid } from "./peer";
import { changedSince, type Snapshot, snapshot } from "./persistence";
import { type ListedPhone, Phones, phoneText, REMOVED } from "./phones";
import type { FolderMounter, SharedFolder, SharedFolders } from "./shared";
import { authorizedKeyLine, sessionConfig } from "./sshd-config";
import type { SudoGrants } from "./sudo";
import { lengthText, oneLine } from "./words";

/** How a session's sshd is started, and how every session is ended. */
export interface SessionLauncher {
  /** Starts `sshd -i -f <config>`; its stdin and stdout carry the session. */
  start(configPath: string): {
    readonly stdin: { write(bytes: Uint8Array): number | Promise<number>; end(): void };
    readonly stdout: ReadableStream<Uint8Array>;
    readonly exited: Promise<number>;
    kill(): void;
    /** Whether this process is one of the session's. */
    holds(pid: number): boolean;
  };
  /** Ends every session and whatever they started (the slice). */
  stopAll(): Promise<void>;
  /** Ends every process in the sessions that runs as root (what a sudo grant started); returns how many it ended. */
  endRoot(): Promise<number>;
}

/** What the password is asked for: each its own polkit action (`dev.ompapp.device.<action>`), with its own message. */
export type GuardAction =
  | "turn-on"
  | "extend"
  | "sudo"
  | "acknowledge"
  | "share-folder"
  | "grant-chat"
  | "job"
  | "phone";

/**
 * Asks the person, on the machine, for their password for `action`; true once given. `message` is what the dialog
 * says, written by the guard from what it will grant (the length after its limits), never from what was asked for.
 */
export type Verify = (pid: number, action: GuardAction, message: string) => Promise<boolean>;

export interface GuardOptions {
  readonly runDir: string;
  readonly account: string;
  readonly hostKey: string;
  readonly wrapper: string;
  readonly sftpServer: string;
  readonly sshdSession?: string;
  readonly sshdAuth?: string;
  readonly launcher: SessionLauncher;
  readonly verify: Verify;
  /** The longest access may last at once. */
  readonly maxOnMs: number;
  /** Where each record line is appended (the log the agent account cannot write). */
  readonly log: (line: string) => void;
  /** Where what must survive a reboot is kept (a review pending). */
  readonly stateDir: string;
  /** The agent account's startup and persistence paths (`persistencePaths`). */
  readonly watchPaths: readonly string[];
  /** The agent account: checked before a turn-on, reset at the guard's start, at turn-on and at off. */
  readonly agentAccount: AgentAccount;
  /** Passwordless sudo for the agent account while a grant lasts (`SudoersFile`). */
  readonly sudo: SudoGrants;
  /** The longest a sudo grant lasts. */
  readonly maxSudoMs?: number;
  /**
   * Takes logind's delay lock on sleep while access is on, so the computer waits (up to logind's
   * `InhibitDelayMaxSec`, 5 s by default) for off to finish before it sleeps; returns what releases it. Watching
   * PrepareForSleep without one is racy (systemd's inhibitor-lock documentation): on a 26.04 VM the kernel suspended
   * 25 ms after the "going to sleep" signal, before the off was written.
   */
  readonly holdSleep?: () => () => void;
  readonly now?: () => number;
  /** Folders of the person's that agents may ask for (PLAN §7d); without it, every request is refused. */
  readonly folders?: FolderSharing;
  /** Whether the person is signed in here with the screen unlocked; without it, no phone allows anything. */
  readonly unlocked?: () => Promise<boolean>;
}

export interface FolderSharing {
  readonly shared: SharedFolders;
  readonly mounter: FolderMounter;
  /** The person whose folders are shared. */
  readonly person: { readonly home: string; readonly uid: number };
  /** Where shared folders are mounted: the guard's own, never in the agent account's home (`sharedAt`). */
  readonly root: string;
  /** How long a request waits for the person: 10 minutes. */
  readonly askMs?: number;
}

/**
 * The server the person's agent is linked to, as its host (and port), named in each password dialog so the person sees
 * whose agents will get the access. From the person's own agent (its record of the link), never from a page; only a
 * host's letters, so nothing else can be written into the dialog.
 */
const ServerName = z.string().max(260).regex(SERVER_NAME);
/** A chat's id, as its server gives it. */
const ThreadId = z.string().min(1).max(200);
/** The person says that they reviewed what the last access left: their password confirms it with what it allows. */
const Reviewed = z.boolean().optional();
/** An agent's folder request, as the asking session names it. */
const AskId = z.string().regex(/^[0-9a-f]{16}$/);

/**
 * The longest access may last at once, in minutes: 8 hours, picked at turn-on with the password, as any length is; two
 * hours is the default.
 */
export const LONGEST_ON_MINUTES = 480;

const Control = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("on"),
    /** The agent's process: the password dialog is asked for it. */
    pid: z.number().int().positive(),
    minutes: z.number().int().min(1).max(LONGEST_ON_MINUTES),
    publicKey: z.string().max(200),
    server: ServerName.optional(),
    reviewed: Reviewed,
  }),
  z.strictObject({ op: z.literal("off") }),
  z.strictObject({ op: z.literal("state") }),
  z.strictObject({
    op: z.literal("open"),
    stream: z.number().int().min(1),
    /** The chat, when only its job lets it in: the session ends with that job. */
    job: ThreadId.optional(),
  }),
  z.strictObject({ op: z.literal("watch") }),
  /** The person looked at what changed during the last access (on the machine, with their password). */
  z.strictObject({
    op: z.literal("acknowledge"),
    pid: z.number().int().positive(),
    server: ServerName.optional(),
  }),
  /** More time while on (the person's password again). */
  z.strictObject({
    op: z.literal("extend"),
    pid: z.number().int().positive(),
    minutes: z.number().int().min(1).max(LONGEST_ON_MINUTES),
    server: ServerName.optional(),
  }),
  /** Sudo for the agent account while access is on, for `minutes` (the person's password again). */
  z.strictObject({
    op: z.literal("sudo"),
    pid: z.number().int().positive(),
    minutes: z.number().int().min(1).max(30),
    server: ServerName.optional(),
  }),
  /** The person allows an agent's folder request (their password), to read it or also to change it. */
  z.strictObject({
    op: z.literal("allow-folder"),
    pid: z.number().int().positive(),
    id: AskId,
    write: z.boolean(),
    server: ServerName.optional(),
    /** The chat that asked, as the person's agent knows it from its session: named in the dialog and the shared list. */
    chat: z.string().max(120).optional(),
  }),
  z.strictObject({ op: z.literal("deny-folder"), id: AskId }),
  /** Stops sharing a folder: no password, it only takes away. */
  z.strictObject({ op: z.literal("remove-folder"), path: z.string().startsWith("/").max(4_096) }),
  /** The person shares a folder themselves, without an agent's asking (their password), `~/…` or a full path. */
  z.strictObject({
    op: z.literal("share-folder"),
    pid: z.number().int().positive(),
    path: z.string().min(1).max(4_096),
    write: z.boolean(),
    server: ServerName.optional(),
  }),
  /** The person's password for allowing one chat to reach this computer (PLAN §7f); the grant is kept by their agent. */
  z.strictObject({
    op: z.literal("grant-chat"),
    pid: z.number().int().positive(),
    chat: z.string().max(120),
    server: ServerName.optional(),
  }),
  /**
   * A whole job with one password: a chat, its time, its folders and maybe sudo, access turned on when it is off. For a
   * chat whose job runs already, what is asked comes on top of it.
   */
  z.strictObject({
    op: z.literal("job"),
    pid: z.number().int().positive(),
    publicKey: z.string().max(200),
    server: ServerName.optional(),
    thread: ThreadId,
    chat: z.string().max(120),
    minutes: z.number().int().min(1).max(LONGEST_ON_MINUTES),
    // More than a job may have, so that too many are refused with the reason.
    folders: z
      .array(z.strictObject({ path: z.string().min(1).max(4_096), write: z.boolean() }))
      .max(50),
    sudoMinutes: z.number().int().min(1).max(30).nullable(),
    reviewed: Reviewed,
    /** The chats the person's agent lets in whenever access is on: named in the dialog. */
    others: z.array(z.string().max(120)).max(500),
  }),
  /** Ends a chat's job: no password, it only takes away. */
  z.strictObject({ op: z.literal("end-job"), thread: ThreadId }),
  /** A code for one more phone that may allow jobs (the person's password): answered with its secret. */
  z.strictObject({
    op: z.literal("show-code"),
    pid: z.number().int().positive(),
    server: ServerName.optional(),
  }),
  /** The computer leaves its server (no password: it only takes away). */
  z.strictObject({ op: z.literal("forget-phones") }),
  /** What a phone asks, as the server passed it on. `publicKey` and `server`: for a job, which may turn access on. */
  z.strictObject({
    op: z.literal("phone"),
    ask: AccessPhoneAsk,
    publicKey: z.string().max(200).optional(),
    server: ServerName.optional(),
  }),
]);
/** What a job is asked with. */
export type JobRequest = Omit<Extract<z.infer<typeof Control>, { op: "job" }>, "op">;
/** What a phone asks with. */
export type PhoneRequest = Omit<Extract<z.infer<typeof Control>, { op: "phone" }>, "op">;
/** A job's parts, whoever allows it. */
type JobParts = Omit<JobRequest, "pid">;

/** What a grant is answered with when access went off while it was asked or done. */
const TURNED_OFF = "agent access was turned off meanwhile";

/** How often an end that is near is looked for: a timer alone neither counts sleep nor hears of a clock set back. */
const LOOK_EVERY_MS = 30_000;

/** The turn-on's public key as sshd reads it, or null when it is none. */
function keyLine(publicKey: string): string | null {
  try {
    return authorizedKeyLine(publicKey);
  } catch {
    return null;
  }
}

/** Who gets the access, as a password dialog says it: the server's agents when the agent named it. */
const whose = (server: string | undefined): string =>
  server === undefined ? `Agents in ${brand.name}` : `Agents of the ${brand.name} server ${server}`;

/** What the password dialog says when a folder is shared, whoever asked for it. */
const shareText = (server: string | undefined, path: string, write: boolean): string =>
  `${whose(server)} will be able to ${write ? "read and change" : "read"} the files in ${path} whenever agent access is on, until you remove it from Shared folders.`;

/** A folder's place below the person's home as its name says it, without looking where it leads. */
const placeNamed = (path: string, home: string): string =>
  posix.normalize(path.startsWith("~/") ? path.slice(2) : relative(home, path)).replace(/\/$/, "");

/** What the wrapper says about a session. */
const WrapperEvent = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("start"),
    stream: z.number().int().min(1),
    run: z.string().regex(/^[0-9a-f]{16}$/),
    kind: z.enum(["command", "shell", "sftp"]),
    command: z.string().max(4_000),
    folder: z.string().max(1_000),
    startedAt: z.string(),
  }),
  z.strictObject({
    type: z.literal("output"),
    stream: z.number().int().min(1),
    run: z.string().regex(/^[0-9a-f]{16}$/),
    /** What the terminal showed, base64; never what was typed. */
    bytes: z.string().max(90_000),
  }),
  z.strictObject({
    type: z.literal("end"),
    stream: z.number().int().min(1),
    run: z.string().regex(/^[0-9a-f]{16}$/),
    exitCode: z.number().int().nullable(),
    endedAt: z.string(),
  }),
  /** An agent asks for a folder of the person's (`omp-app-device ask-folder`), answered on the same connection. */
  z.strictObject({
    type: z.literal("ask-folder"),
    stream: z.number().int().min(1),
    request: AskId,
    path: z.string().max(4_096),
    write: z.boolean(),
    why: z.string().max(300),
  }),
]);
export type WrapperEvent = z.infer<typeof WrapperEvent>;

export interface GuardState {
  readonly on: boolean;
  readonly until: string | null;
  readonly sessions: number;
  readonly hostKey: string;
  /** Why the next turn-on waits until the person acknowledges (a sudo grant was used): access stays off till then. */
  readonly reviewPending: boolean;
  readonly changed: readonly string[];
  /** What the last off removed from the agent account (startup files, jobs). */
  readonly removed: readonly string[];
  /** When the agent account's sudo grant ends; null without one. */
  readonly sudoUntil: string | null;
  /** Agents' folder requests waiting for the person. */
  readonly asks: readonly FolderAsk[];
  /** The folders shared with agents, mounted while on. */
  readonly shared: readonly SharedFolder[];
  /** The jobs that run now. A guard without this field has no `job`. */
  readonly jobs: readonly JobState[];
  /** The phones that may allow jobs. A guard without this field takes none. */
  readonly phones: readonly ListedPhone[];
}

/** A running job, as the person and its chat are told of it. */
export interface JobState {
  readonly thread: string;
  readonly chat: string;
  readonly server: string | null;
  readonly startedAt: string;
  readonly until: string;
  /** Each folder's real path, and where the chat reaches it. */
  readonly folders: readonly {
    readonly path: string;
    readonly at: string;
    readonly write: boolean;
  }[];
  readonly sudoUntil: string | null;
  /** The phone that allowed it last; null when it was the password. */
  readonly phone: string | null;
}

/** An agent's request for a folder, as the person is shown it. */
export interface FolderAsk {
  readonly id: string;
  /** The folder's real path. */
  readonly path: string;
  /** Whether the agent asked to change files too. */
  readonly write: boolean;
  /** Why, as the agent said it (one line). */
  readonly why: string;
  /** The session that asked: the person's agent names the request by that session's chat. */
  readonly stream: number;
  /** The server whose agents have access now. */
  readonly server: string | null;
}

export class Guard {
  readonly #options: GuardOptions;
  /** When access ends: the later of `#byHand` and the last job's end; null while off. */
  #until: number | null = null;
  /** Until when the person turned access on themselves; null when only jobs keep it on. */
  #byHand: number | null = null;
  /** The running jobs by chat, in memory only: they end with the guard. */
  readonly #jobs = new Map<string, Job>();
  /** Runs out at the next end: a job's, or the access's. */
  #deadline: ReturnType<typeof setTimeout> | null = null;
  readonly #sessions = new Set<{ kill(): void }>();
  /** Streams with a session now, and how many runs each has started (one connection to the records socket per run). */
  readonly #openStreams = new Map<
    number,
    {
      runs: number;
      readonly session: ReturnType<SessionLauncher["start"]>;
      /** The chat whose job let it in, and ends it. */
      readonly job: string | undefined;
    }
  >();
  /** Runs started in the current minute, all streams together: below the server's record limit. */
  #runsThisMinute = { minute: 0, count: 0 };
  readonly #watchers = new Set<(line: string) => void>();
  #stop: (() => void)[] = [];
  /** The persistence paths' fingerprints when access turned on. */
  #snapshot: Snapshot | null = null;
  /** What changed during the last access, until acknowledged (kept in the state folder). */
  #review: string[] = [];
  /** What the last off removed from the agent account. */
  #removed: string[] = [];
  /** Sudo was allowed during this access: what ran as root cannot be checked. */
  #sudoGranted = false;
  /** When sudo ends: the later of `#sudoByHand` and the jobs' own. */
  #sudoUntil: number | null = null;
  #sudoByHand: number | null = null;
  #sudoTimer: ReturnType<typeof setTimeout> | null = null;
  /** Counts offs: a grant asked during one access never outlives it, even when its password comes late. */
  #offs = 0;
  /** The offs under way: what gives access waits for them, as they may leave a review. */
  #ending: Promise<unknown> = Promise.resolve();
  /** Grants under way, from their first look on. */
  #giving = 0;
  readonly #clock = new SteadyClock();
  /** Releases logind's delay lock on sleep, held while on (`holdSleep`). */
  #sleepRelease: (() => void) | null = null;
  /** The server named at the last turn-on: whose agents ask for folders. */
  #server: string | undefined;
  /** Folder requests waiting for the person, each answered on its own connection. */
  readonly #asks = new Map<
    string,
    FolderAsk & { readonly place: string; readonly reply: (answer: object) => void }
  >();
  /** The shared folders, as `folders.shared` keeps them. */
  #shared: readonly SharedFolder[] = [];
  /** What is mounted now, by where, and why a folder is not. */
  readonly #mounts = new Map<string, HeldFolder>();
  readonly #notMounted = new Map<string, string>();
  /** Mounting and unmounting, one after another. */
  #mounting: Promise<void> = Promise.resolve();
  /** What follows a password for turning on and for jobs, one after another. */
  #granting: Promise<unknown> = Promise.resolve();
  #access: { readonly agentGid: number } | undefined;
  readonly #phones: Phones;

  constructor(options: GuardOptions) {
    this.#options = options;
    this.#phones = new Phones(join(options.stateDir, "phones.json"), options.now);
  }

  get controlSocket(): string {
    return join(this.#options.runDir, "control.sock");
  }

  get recordsSocket(): string {
    return join(this.#options.runDir, "records.sock");
  }

  /**
   * Starts the guard: off first (whatever a crash or a reboot left on), then its sockets. As root, `access` names who
   * may reach them: the control socket the person's account only, the records socket the agent account's group only
   * (the wrapper reports through it). Without it (tests, run as one account), both are the running account's only.
   */
  async start(access?: {
    readonly person: { readonly uid: number; readonly gid: number };
    readonly agentGid: number;
  }): Promise<void> {
    await mkdir(this.#options.runDir, { recursive: true, mode: 0o755 });
    this.#access = access;
    if (this.#options.folders !== undefined)
      this.#shared = await this.#options.folders.shared.list();
    await this.#phones.load();
    // Also unmounts what a crash left mounted.
    await this.off();
    // A review left pending by the last access (also across a reboot) still holds the next turn-on.
    const kept = await readFile(this.#reviewFile, "utf8").catch(() => null);
    if (kept !== null) {
      let changed: string[] = ["(the review file could not be read)"];
      try {
        const parsed = z.object({ changed: z.array(z.string()) }).safeParse(JSON.parse(kept));
        if (parsed.success && parsed.data.changed.length > 0) changed = parsed.data.changed;
      } catch {
        // A damaged file still holds the next turn-on.
      }
      this.#review = changed;
    }
    this.#stop.push(
      await this.#listen(this.controlSocket, (line, socket) => this.#control(line, socket)),
    );
    this.#stop.push(
      await this.#listen(
        this.recordsSocket,
        (line, socket) => this.#record(line, socket),
        RECORDS_LIMITS,
      ),
    );
    await chmod(this.controlSocket, 0o600);
    await chmod(this.recordsSocket, access === undefined ? 0o600 : 0o660);
    if (access !== undefined) {
      await chown(this.controlSocket, access.person.uid, access.person.gid);
      await chown(this.recordsSocket, 0, access.agentGid);
    }
  }

  async stop(): Promise<void> {
    await this.off();
    for (const stop of this.#stop) stop();
    this.#stop = [];
  }

  state(): GuardState {
    return {
      on: this.#until !== null,
      until: this.#until === null ? null : new Date(this.#until).toISOString(),
      sessions: this.#sessions.size,
      hostKey: this.#options.hostKey,
      reviewPending: this.#review.length > 0,
      changed: this.#review,
      removed: this.#removed,
      sudoUntil: this.#sudoUntil === null ? null : new Date(this.#sudoUntil).toISOString(),
      asks: [...this.#asks.values()].map(({ id, path, write, why, server, stream }) => ({
        id,
        path,
        write,
        why,
        server,
        stream,
      })),
      shared: this.#shared,
      jobs: [...this.#jobs.values()].map((job) => ({
        thread: job.thread,
        chat: job.chat,
        server: job.server,
        startedAt: new Date(job.startedAt).toISOString(),
        until: new Date(job.until).toISOString(),
        folders: job.folders.map(({ path, place, write }) => ({
          path,
          at: sharedAt(place, this.#options.folders?.root ?? ""),
          write,
        })),
        sudoUntil: job.sudoUntil === null ? null : new Date(job.sudoUntil).toISOString(),
        phone: job.phone,
      })),
      phones: this.#phones.list(),
    };
  }

  #now(): number {
    return this.#options.now?.() ?? this.#clock.now();
  }

  /** Whether an off has something to end: access that is on, or that is being given. */
  get live(): boolean {
    return this.#until !== null || this.#giving > 0;
  }

  /** Does what gives access: an off that comes meanwhile ends it. */
  async #whileGiving<T>(body: () => Promise<T>): Promise<T> {
    this.#giving += 1;
    try {
      await this.#ending;
      // Nothing that was given still runs: the clock may have been set since.
      if (this.#until === null && this.#giving === 1) this.#clock.follow();
      return await body();
    } finally {
      this.#giving -= 1;
    }
  }

  /** Runs `body` after the one before it: two grants never do their parts at the same time. */
  #alone<T>(body: () => Promise<T>): Promise<T> {
    const done = this.#granting.then(body);
    this.#granting = done.catch(() => undefined);
    return done;
  }

  /**
   * Why nothing may be turned on before the person looked at the last access, or null. `reviewed`: they say they did, and
   * the password they give for this confirms it (`#confirmReview`).
   */
  #reviewProblem(reviewed = false): string | null {
    return this.#review.length === 0 || reviewed
      ? null
      : `the changes made during the last session must be reviewed first (${this.#review.join("; ")}): review the computer, then run omp-app-device acknowledge, or confirm the review in the desktop app's Agent access panel`;
  }

  /** The person gave their password to a dialog that said they reviewed the last access: nothing is held back any more. */
  async #confirmReview(): Promise<void> {
    if (this.#review.length === 0) return;
    this.#options.log(JSON.stringify({ type: "reviewed", changed: this.#review }));
    this.#review = [];
    await rm(this.#reviewFile, { force: true });
  }

  /** Turns access on for `minutes` with this key, once the person gave their password. */
  on(
    pid: number,
    minutes: number,
    publicKey: string,
    server?: string,
    reviewed?: boolean,
  ): Promise<string | null> {
    return this.#whileGiving(() => this.#on(pid, minutes, publicKey, server, reviewed));
  }

  async #on(
    pid: number,
    minutes: number,
    publicKey: string,
    server: string | undefined,
    reviewed: boolean | undefined,
  ): Promise<string | null> {
    const line = keyLine(publicKey);
    if (line === null) return "not an Ed25519 public key";
    const held = this.#reviewProblem(reviewed);
    if (held !== null) return held;
    const review = this.#review;
    const granted = Math.min(minutes, Math.floor(this.#options.maxOnMs / 60_000));
    const asked = await this.#options.verify(
      pid,
      "turn-on",
      `${review.length === 0 ? "" : `By continuing, ${reviewedText(review)}\n`}${whose(server)} will be able to run commands on this computer, as its agent account, for ${lengthText(granted)}. Every command is displayed and logged.`,
    );
    if (!asked) return "the password was not given";
    return this.#alone(async () => {
      await this.#ending;
      const access = this.#offs;
      const problem = await this.#options.agentAccount.problem();
      if (problem !== null) return problem;
      if (this.#offs !== access) return TURNED_OFF;
      // An off with a review may have come while the password was asked.
      if (this.#review !== review)
        return "the changes made during the last session must be reviewed first";
      await this.#confirmReview();
      const refused = await this.#begin(line, server, access);
      if (refused !== null) return refused;
      this.#byHand = this.#now() + Math.min(minutes * 60_000, this.#options.maxOnMs);
      this.#settle();
      this.#logOn();
      this.#tell({ type: "state", state: this.state() });
      return null;
    });
  }

  /**
   * Makes the computer ready for sessions with this key: the account reset and its startup files noted when access was
   * off, the shared folders mounted. Nothing can open a session before `#settle` says until when. `access` is `#offs`
   * as it was when this turn-on began: an off since then ends it. Returns why not, or null.
   */
  async #begin(line: string, server: string | undefined, access: number): Promise<string | null> {
    if (this.#until === null) {
      // Whatever the account kept since the last access goes before this one starts.
      await this.#options.agentAccount.reset();
      this.#snapshot = await snapshot(this.#options.watchPaths);
    }
    if (this.#offs !== access) return TURNED_OFF;
    await writeFile(this.#path("authorized_keys"), line, { mode: 0o644 });
    this.#server = server;
    // Before access starts: no session of the agent account runs while the guard mounts.
    if (this.#until === null) await this.#remount(true);
    if (this.#offs !== access) {
      await rm(this.#path("authorized_keys"), { force: true });
      return TURNED_OFF;
    }
    this.#sleepRelease ??= this.#options.holdSleep?.() ?? null;
    return null;
  }

  /** Until when access is on, from the person's own time and the jobs', and the timer for the next end. */
  #settle(): void {
    const ends = [...this.#jobs.values()].map((job) => job.until);
    if (this.#byHand !== null) ends.push(this.#byHand);
    this.#until = ends.length === 0 ? null : Math.max(...ends);
    if (this.#deadline !== null) clearTimeout(this.#deadline);
    this.#deadline = null;
    if (this.#until === null) return;
    const next = Math.min(this.#until, ...[...this.#jobs.values()].map((job) => job.until));
    const wait = Math.min(LOOK_EVERY_MS, Math.max(0, next - this.#now()));
    this.#deadline = setTimeout(() => void this.#atAnEnd(), wait);
  }

  async #atAnEnd(): Promise<void> {
    const now = this.#now();
    if (this.#until !== null && now >= this.#until) return this.off();
    for (const job of [...this.#jobs.values()]) if (now >= job.until) await this.endJob(job.thread);
    this.#settle();
  }

  #logOn(): void {
    if (this.#until !== null)
      this.#options.log(JSON.stringify({ type: "on", until: new Date(this.#until).toISOString() }));
  }

  /**
   * Gives a chat a whole job with one password: every part is checked first, the dialog lists every part, and after the
   * password everything is checked again and must be as the dialog said. Then all of it is done, or nothing. Returns why
   * not, or null.
   */
  async job(request: JobRequest): Promise<string | null> {
    const agreed = async (plan: JobPlan, now: number) =>
      (await this.#options.verify(request.pid, "job", jobText(plan, now)))
        ? null
        : "the password was not given";
    return this.#whileGiving(() => this.#give(request, null, { agreed }));
  }

  /**
   * A job the person allows on a phone they added, in place of the password: what the phone signed is checked first, then
   * everything that a job with the password is checked for. A phone shows less than the dialog here, so it allows less:
   * nothing while the screen is locked, nothing while sudo is allowed (all chats work as one account, so this one could
   * use it too), no folder that leads elsewhere than its name says, and nothing beyond what was signed: what the chat has
   * already and what it could use through others is part of it.
   */
  async phoneJob(
    {
      phone,
      number,
      threadId,
      chat,
      minutes,
      folders,
      shared,
      signature,
    }: PhoneAllowance & { readonly signature: string },
    publicKey: string,
    server?: string,
  ): Promise<string | null> {
    const allowed = this.#phones.allowed(
      { phone, number, threadId, chat, minutes, folders, shared },
      signature,
    );
    if ("problem" in allowed) return allowed.problem;
    const locked = async () =>
      (await this.#options.unlocked?.()) === true
        ? null
        : "its screen is locked, or nobody is signed in there. Unlock it and try again";
    const asked: JobParts = {
      publicKey,
      ...(server === undefined ? {} : { server }),
      thread: threadId,
      chat,
      minutes,
      folders: [...folders],
      sudoMinutes: null,
      others: [],
    };
    return this.#whileGiving(
      async () =>
        (await locked()) ??
        (await this.#give(asked, allowed.name, {
          agreed: async ({ sudoUntil, sudoAlready, already }) =>
            sudoUntil !== null || sudoAlready !== null
              ? "sudo is allowed there now, and every chat with access can use it. Allow this request at the computer"
              : already.every((each) => within(shared, each))
                ? null
                : "other folders are shared with agents there now. Check the request and try again",
          still: async () => (this.#phones.has(phone) ? locked() : REMOVED),
        })),
    );
  }

  /** What a phone asked, as the server passed it on: why not, or null; and the number it asked for. */
  async phone({
    ask,
    publicKey,
    server,
  }: PhoneRequest): Promise<{ readonly problem: string | null; readonly number?: string }> {
    switch (ask.op) {
      case "add": {
        const { phone: id, name, key, proof } = ask;
        const came = await this.#phones.add({ id, name, key }, proof);
        if (came === "added") this.#phonesChanged("phone-added", name);
        return { problem: typeof came === "string" ? null : came.problem };
      }
      case "number": {
        const number = this.#phones.number(ask.phone);
        return number === null ? { problem: REMOVED } : { problem: null, number };
      }
      case "remove":
        return { problem: await this.#removePhone(ask.phone) };
      case "allow": {
        const problem = await this.phoneJob(ask, publicKey ?? "", server);
        if (problem !== null)
          this.#options.log(
            JSON.stringify({ type: "phone-refused", thread: ask.threadId, reason: problem }),
          );
        return { problem };
      }
    }
  }

  async #removePhone(phone: string): Promise<string | null> {
    const name = this.#phones.list().find(({ id }) => id === phone)?.name;
    try {
      if (await this.#phones.remove(phone)) this.#phonesChanged("phone-removed", name);
      return null;
    } catch {
      this.#phonesChanged("phone-removed", name);
      return "it can allow nothing now, but this could not be saved, so it is there again when the computer restarts. Check the free disk space there and remove it again";
    }
  }

  /** The computer leaves its server: the phones were added for that one, and none may allow anything any more. */
  async forgetPhones(): Promise<void> {
    for (const { id } of this.#phones.list()) await this.#removePhone(id);
  }

  /** A code for one more phone, once the person gave their password: its secret, and until when it can be scanned. */
  async showCode(
    pid: number,
    server?: string,
  ): Promise<{ readonly secret: string; readonly until: string } | { readonly problem: string }> {
    if (!(await this.#options.verify(pid, "phone", phoneText(whose(server)))))
      return { problem: "the password was not given" };
    const { secret, until } = this.#phones.show();
    return { secret, until: new Date(until).toISOString() };
  }

  #phonesChanged(type: "phone-added" | "phone-removed", name: string | undefined): void {
    this.#options.log(JSON.stringify({ type, name }));
    this.#tell({ type: "state", state: this.state() });
  }

  /** Does a job that the person agreed to. `phone`: the phone it is allowed on, null for the password. */
  async #give(
    request: JobParts,
    phone: string | null,
    {
      agreed,
      still = async () => null,
    }: {
      /** Why all of this is not agreed to, or null. */
      readonly agreed: (plan: JobPlan, now: number) => Promise<string | null>;
      /** The same, asked once more when all is done, before access starts. */
      readonly still?: () => Promise<string | null>;
    },
  ): Promise<string | null> {
    const line = keyLine(request.publicKey);
    if (line === null) return "not an Ed25519 public key";
    const now = this.#now();
    const until = now + Math.min(request.minutes * 60_000, this.#options.maxOnMs);
    const ends = {
      until,
      sudoUntil:
        request.sudoMinutes === null
          ? null
          : Math.min(now + Math.min(request.sudoMinutes * 60_000, this.#longestSudo), until),
    };
    await this.#ending;
    const access = this.#offs;
    const review = this.#review;
    const plan = await this.#plan(request, ends, phone !== null);
    if ("problem" in plan) return plan.problem;
    const refused = await agreed(plan, now);
    if (refused !== null) return refused;
    return this.#alone(async () => {
      if (this.#offs !== access) return TURNED_OFF;
      const again = await this.#plan(request, ends, phone !== null);
      if ("problem" in again) return again.problem;
      if (this.#offs !== access) return TURNED_OFF;
      if (JSON.stringify(again) !== JSON.stringify(plan) || this.#review !== review)
        return "something changed on this computer while the password was asked. Try again";
      await this.#confirmReview();
      return this.#startJob(again, request.sudoMinutes !== null, line, access, phone, still);
    });
  }

  /**
   * A job's parts as the guard would do them, each checked; or the first thing that stands against it. `onPhone`: what
   * is allowed there is seen by its name alone, so a folder whose name leads to another one is refused; and it is all
   * that the person was shown, so what the chat has already must be among it.
   */
  async #plan(
    request: JobParts,
    ends: { readonly until: number; readonly sudoUntil: number | null },
    onPhone: boolean,
  ): Promise<JobPlan | { readonly problem: string }> {
    const review = this.#reviewProblem(request.reviewed);
    if (review !== null)
      return {
        problem: onPhone
          ? "sudo was allowed there last time, and the computer must be reviewed first. Open Agent access on it"
          : review,
      };
    const now = this.#now();
    if (now >= Math.min(ends.until, ends.sudoUntil ?? ends.until))
      return { problem: "the time asked for ran out while the password was asked. Try again" };
    const account = await this.#options.agentAccount.problem();
    if (account !== null) return { problem: account };
    const running = this.#jobs.get(request.thread);
    const sharing = this.#options.folders;
    if (sharing === undefined && request.folders.length > 0)
      return { problem: "this computer does not share folders" };
    const checked: HeldFolder[] = [];
    if (sharing !== undefined)
      for (const { path, write } of [...(running?.folders ?? []), ...request.folders]) {
        const check = await checkFolder(path, sharing.person, write);
        if ("problem" in check) return check;
        // What the dialog cannot show as it is, it does not ask for.
        if (oneLine(check.place) !== check.place)
          return {
            problem: `${oneLine(path)} has characters in its name that cannot be displayed`,
          };
        if (onPhone && /\/\.{0,2}(?:\/|$)/.test(path))
          return { problem: `${oneLine(path)} is not the folder's plain name` };
        if (onPhone && check.path !== path && check.place !== placeNamed(path, sharing.person.home))
          return {
            problem: `${oneLine(path)} leads to ~/${check.place}. Allow this request at the computer`,
          };
        checked.push({ ...check, write });
      }
    const signed = checked.slice(running?.folders.length ?? 0);
    if (
      onPhone &&
      running !== undefined &&
      (running.until > ends.until || !running.folders.every((each) => within(signed, each)))
    )
      return {
        problem:
          "this chat already has access there, for longer or with other folders. Check the request and try again",
      };
    const others = [...this.#jobs.values()].filter((job) => job.thread !== request.thread);
    const conflict = folderConflict(checked, [
      ...this.#shared,
      ...others.flatMap((job) => job.folders),
    ]);
    if (conflict !== null) return { problem: conflict };
    const folders = outermost(checked);
    if (folders.length > JOB_FOLDERS_MAX)
      return {
        problem: `at most ${JOB_FOLDERS_MAX} folders can be allowed for one chat at a time`,
      };
    const sudo = [ends.sudoUntil, running?.sudoUntil ?? null].filter((each) => each !== null);
    return {
      thread: request.thread,
      chat: oneLine(request.chat).trim() || "A chat",
      server: request.server ?? null,
      until: Math.max(ends.until, running?.until ?? 0),
      folders,
      sudoUntil: sudo.length === 0 ? null : Math.max(...sudo),
      turnsOn: this.#until === null,
      others: [...new Set([...others.map((job) => job.chat), ...request.others])],
      already: outermost([...this.#shared, ...others.flatMap((job) => job.folders)])
        .filter(({ path }) => !folders.some((each) => covers(each.path, path)))
        .map(({ path, write }) => ({ path, write })),
      sudoAlready: this.#sudoEnd(others),
      reviewed: this.#review,
    };
  }

  /** Does everything `plan` says; when a part fails, nothing of it stays. Returns why not, or null. */
  async #startJob(
    plan: JobPlan,
    sudo: boolean,
    line: string,
    access: number,
    phone: string | null,
    still: () => Promise<string | null>,
  ): Promise<string | null> {
    const before = this.#jobs.get(plan.thread);
    const {
      turnsOn,
      others: _,
      already: _already,
      sudoAlready: _sudo,
      reviewed: _reviewed,
      ...parts
    } = plan;
    const job: Job = { ...parts, startedAt: before?.startedAt ?? this.#now(), phone };
    this.#jobs.set(job.thread, job);
    /** An off, or an end of this very job, came in between: it took everything away already. */
    const ended = () => this.#offs !== access || this.#jobs.get(job.thread) !== job;
    const problem = await (async () => {
      const refused = await this.#begin(line, plan.server ?? undefined, access);
      if (refused !== null) return refused;
      if (!turnsOn) await this.#remount(true);
      if (ended()) return TURNED_OFF;
      for (const folder of job.folders) {
        const why = this.#whyNotMounted(folder.path);
        if (why !== null) return `~/${folder.place} could not be shared: ${why}`;
      }
      if (sudo) return this.#allowSudo(ended);
      const late = await still();
      return ended() ? TURNED_OFF : late;
    })();
    if (problem !== null) {
      if (ended()) {
        if (this.#jobs.get(job.thread) === job) this.#jobs.delete(job.thread);
        return problem;
      }
      if (before === undefined) this.#jobs.delete(job.thread);
      else this.#jobs.set(job.thread, before);
      if (turnsOn) await this.off();
      else {
        // The ends are the old ones again: one that passed meanwhile ends what it holds now.
        this.#settle();
        await this.#settleSudo();
        await this.#remount(true);
      }
      return problem;
    }
    this.#settle();
    await this.#settleSudo();
    if (turnsOn) this.#logOn();
    this.#options.log(
      JSON.stringify({
        type: "job",
        ...this.state().jobs.find((each) => each.thread === job.thread),
      }),
    );
    this.#tell({ type: "state", state: this.state() });
    return null;
  }

  /**
   * Ends a chat's job: its sessions, its sudo and its folders go, but for what another job or a lasting grant still
   * holds. Access goes off with the last job, unless the person turned it on themselves. Returns why not, or null.
   */
  async endJob(thread: string): Promise<string | null> {
    const job = this.#jobs.get(thread);
    if (job === undefined) return "that chat has no access to end";
    this.#jobs.delete(thread);
    this.#options.log(JSON.stringify({ type: "job-ended", thread, chat: job.chat }));
    for (const open of this.#openStreams.values()) if (open.job === thread) open.session.kill();
    if (this.#byHand !== null && this.#byHand <= this.#now()) this.#byHand = null;
    if (this.#byHand === null && this.#jobs.size === 0) {
      await this.off();
      return null;
    }
    this.#settle();
    await this.#settleSudo();
    await this.#remount(true);
    this.#tell({ type: "state", state: this.state() });
    return null;
  }

  /**
   * `minutes` more while on, once the person gave their password again; never more than the longest turn-on from now.
   * Returns why not, or null.
   */
  async extend(pid: number, minutes: number, server?: string): Promise<string | null> {
    if (this.#until === null) return "agent access is off";
    const access = this.#offs;
    const longest = Math.floor(this.#options.maxOnMs / 60_000);
    const asked = await this.#options.verify(
      pid,
      "extend",
      `${whose(server)} will keep their access to this computer for an additional ${lengthText(Math.min(minutes, longest))}, up to ${lengthText(longest)} from now.`,
    );
    if (!asked) return "the password was not given";
    // It may have turned off while the password was asked, and another access may be on.
    if (this.#until === null || this.#offs !== access) return "agent access is off";
    const now = this.#now();
    const until = Math.min(this.#until + minutes * 60_000, now + this.#options.maxOnMs);
    this.#byHand = until;
    this.#settle();
    this.#options.log(JSON.stringify({ type: "extended", until: new Date(until).toISOString() }));
    this.#tell({ type: "state", state: this.state() });
    return null;
  }

  /**
   * Off: the key and any sudo grant go first, then every session and every process of the agent account ends (also one
   * outside the slice), then what it left that could start something later is removed.
   */
  off(): Promise<void> {
    const done = this.#turnOff();
    this.#ending = Promise.allSettled([this.#ending, done]);
    return done;
  }

  async #turnOff(): Promise<void> {
    const wasOn = this.#until !== null;
    this.#until = null;
    this.#byHand = null;
    this.#jobs.clear();
    this.#offs += 1;
    if (this.#deadline !== null) clearTimeout(this.#deadline);
    this.#deadline = null;
    await rm(this.#path("authorized_keys"), { force: true });
    // The off state is told once, below, with what changed: the agent's summary comes from it.
    await this.#endSudo(false);
    for (const session of this.#sessions) session.kill();
    this.#sessions.clear();
    await this.#options.launcher.stopAll();
    this.#endAsks("agent access turned off");
    await this.#remount(false);
    const changed = wasOn && this.#snapshot !== null ? await changedSince(this.#snapshot) : [];
    this.#snapshot = null;
    // At the guard's start too: whatever a crash or a reboot left.
    const removed = await this.#options.agentAccount.reset();
    if (wasOn) {
      this.#removed = removed;
      if (this.#sudoGranted) {
        // As root a session could change anything, beyond what the reset reaches: the person looks first.
        this.#review = [SUDO_WAS_ALLOWED, ...changed];
        await this.#keepReview(this.#review);
      }
      this.#sudoGranted = false;
      this.#options.log(
        JSON.stringify({
          type: "off",
          at: new Date(this.#now()).toISOString(),
          changed,
          removed,
        }),
      );
      this.#tell({ type: "state", state: this.state() });
    }
    // Last: off is done, so the computer may sleep now.
    this.#sleepRelease?.();
    this.#sleepRelease = null;
  }

  /**
   * Passwordless sudo for the agent account for `minutes`, while access is on and never past its end, once the person
   * gave their password again. Returns why not, or null.
   */
  async sudo(pid: number, minutes: number, server?: string): Promise<string | null> {
    if (this.#until === null) return "agent access is off";
    const access = this.#offs;
    const longestSudo = Math.floor(this.#longestSudo / 60_000);
    const leftOn = Math.max(1, Math.floor((this.#until - this.#now()) / 60_000));
    const asked = await this.#options.verify(
      pid,
      "sudo",
      `${whose(server)} will be able to run commands as root (administrator) on this computer, without a password, for ${lengthText(Math.min(minutes, longestSudo, leftOn))}, never past the end of access. Commands run as root are not checked afterwards.`,
    );
    if (!asked) return "the password was not given";
    // It may have turned off while the password was asked.
    if (this.#until === null || this.#offs !== access) return "agent access is off";
    const until = Math.min(
      this.#now() + Math.min(minutes * 60_000, this.#longestSudo),
      this.#until,
    );
    const refused = await this.#allowSudo(() => this.#offs !== access);
    if (refused !== null) return refused;
    this.#sudoByHand = until;
    await this.#settleSudo();
    this.#tell({ type: "state", state: this.state() });
    return null;
  }

  get #longestSudo(): number {
    return this.#options.maxSudoMs ?? 30 * 60_000;
  }

  /**
   * Writes the sudo rule; `ended`: what it is for ended meanwhile, so the rule goes again unless someone else holds one.
   * Returns why not, or null.
   */
  async #allowSudo(ended: () => boolean): Promise<string | null> {
    // Before the rule: a crash or a power cut during the grant leaves the review that an off would have left.
    await this.#keepReview([SUDO_WAS_ALLOWED]);
    const refused = await this.#options.sudo.grant(this.#options.account);
    if (refused !== null) {
      await this.#dropReview();
      return refused;
    }
    if (ended()) {
      if (this.#sudoEnd() === null) await this.#options.sudo.revoke();
      await this.#dropReview();
      return TURNED_OFF;
    }
    this.#sudoGranted = true;
    return null;
  }

  /** When the last sudo grant ends, the person's own or a job's; null without one. */
  #sudoEnd(jobs: Iterable<Job> = this.#jobs.values()): number | null {
    const ends = [this.#sudoByHand, ...[...jobs].map((job) => job.sudoUntil)];
    const last = Math.max(...ends.map((each) => each ?? 0));
    return last > this.#now() ? last : null;
  }

  /** Sudo until the last grant's end, and its timer; over when no grant is left. */
  async #settleSudo(tell = false): Promise<void> {
    const until = this.#sudoEnd();
    for (const job of this.#jobs.values())
      if (job.sudoUntil !== null && job.sudoUntil <= this.#now()) job.sudoUntil = null;
    if (until === null) {
      if (this.#sudoUntil !== null) await this.#endSudo(tell);
      return;
    }
    if (until !== this.#sudoUntil)
      this.#options.log(JSON.stringify({ type: "sudo", until: new Date(until).toISOString() }));
    this.#sudoUntil = until;
    if (this.#sudoTimer !== null) clearTimeout(this.#sudoTimer);
    // Looked at again then: a longer grant may just be on its way, and its rule must not stay without an end.
    const wait = Math.min(LOOK_EVERY_MS, until - this.#now());
    this.#sudoTimer = setTimeout(() => void this.#settleSudo(true), wait);
  }

  async #endSudo(tell = true): Promise<void> {
    if (this.#sudoTimer !== null) clearTimeout(this.#sudoTimer);
    this.#sudoTimer = null;
    const had = this.#sudoUntil !== null;
    this.#sudoUntil = null;
    this.#sudoByHand = null;
    for (const job of this.#jobs.values()) job.sudoUntil = null;
    await this.#options.sudo.revoke();
    if (had) {
      // What ran as root under the grant ends with it, not at off.
      const rootEnded = await this.#options.launcher.endRoot();
      this.#options.log(JSON.stringify({ type: "sudo-ended", rootEnded }));
      if (tell) this.#tell({ type: "state", state: this.state() });
    }
  }

  /** The person looked at what changed (with their password): the next turn-on may go ahead. */
  async acknowledge(pid: number, server?: string): Promise<string | null> {
    const review = this.#review;
    if (review.length === 0) return null;
    const asked = await this.#options.verify(
      pid,
      "acknowledge",
      `By continuing, ${reviewedText(review)} ${whose(server)} may then be given access again.`,
    );
    if (!asked) return "the password was not given";
    if (this.#review !== review) return "there are other changes to review now. Try again";
    await this.#confirmReview();
    this.#tell({ type: "state", state: this.state() });
    return null;
  }

  /**
   * An agent's request for a folder of the person's, on a session's own records connection. Refused at once when the
   * folder may not be shared (`checkFolder`), when access is off, or when three requests already wait; answered at once
   * when a shared folder covers it already. Else the agent hears "asked" at once and does not wait: the request stays
   * for the person (`allowFolder`, `denyFolder`) up to 10 minutes, and their answer goes out as a `folder-answer` event
   * with the request's stream, which the person's agent passes on so the chat hears it as a notice. A folder inside a
   * shared one that does not cover it is refused, so mount points never nest: each stays a folder of the guard's own.
   */
  #ask(
    event: Extract<WrapperEvent, { type: "ask-folder" }>,
    socket: Bun.Socket<ConnectionData>,
  ): void {
    if (socket.data.run !== null || this.#asks.has(event.request)) {
      socket.end();
      return;
    }
    // Bound, so the records socket does not close it before the person answers; its run is no wrapper's.
    socket.data.run = { stream: event.stream, run: `ask-${event.request}` };
    const id = event.request;
    let gone = false;
    socket.data.closed = () => {
      gone = true;
      if (this.#asks.delete(id)) this.#tell({ type: "state", state: this.state() });
    };
    const answer = (reply: object) => socket.end(`${JSON.stringify(reply)}\n`);
    const folders = this.#options.folders;
    if (folders === undefined) {
      answer({ answer: "refused", reason: "this computer does not share folders" });
      return;
    }
    void (async () => {
      const check = await checkFolder(event.path, folders.person, event.write);
      if (gone) return;
      if ("problem" in check) return answer({ answer: "refused", reason: check.problem });
      const covering = this.#held().find((each) => covers(each.path, check.path));
      if (covering !== undefined) {
        const at = `${sharedAt(covering.place, folders.root)}${check.path.slice(covering.path.length)}`;
        if (covering.write || !event.write)
          return answer({ answer: "allowed", at, write: covering.write });
        if (covering.path !== check.path)
          return answer({
            answer: "refused",
            reason: `${check.path} is inside ${covering.path}, which is shared read only (at ${at}). To change files, ask for ${covering.path} itself`,
          });
      }
      if (this.#until === null) return answer({ answer: "refused", reason: "agent access is off" });
      if (this.#asks.size >= 3)
        return answer({
          answer: "refused",
          reason: "three requests are already waiting for the person: ask again once they answer",
        });
      const timer = setTimeout(
        () =>
          this.#answer(id, {
            answer: "no answer",
            reason: "the person did not answer within 10 minutes",
          }),
        folders.askMs ?? 600_000,
      );
      this.#asks.set(id, {
        id,
        path: check.path,
        place: check.place,
        write: event.write,
        why: oneLine(event.why).trim(),
        server: this.#server ?? null,
        stream: event.stream,
        reply: (reply) => {
          clearTimeout(timer);
          this.#tell({ type: "folder-answer", stream: event.stream, path: check.path, ...reply });
        },
      });
      this.#options.log(
        JSON.stringify({
          type: "folder-request",
          stream: event.stream,
          path: check.path,
          write: event.write,
        }),
      );
      this.#tell({ type: "state", state: this.state() });
      // The request no longer depends on its connection: the agent goes on, and hears the answer in its chat.
      socket.data.closed = null;
      answer({ answer: "asked" });
    })();
  }

  /** Answers a waiting request on its connection, and takes it off the list. */
  #answer(id: string, reply: object): void {
    const ask = this.#asks.get(id);
    if (ask === undefined) return;
    this.#asks.delete(id);
    ask.reply(reply);
    this.#tell({ type: "state", state: this.state() });
  }

  #endAsks(reason: string): void {
    for (const id of [...this.#asks.keys()]) this.#answer(id, { answer: "no answer", reason });
  }

  /**
   * The person allows a waiting request, with their password: the folder is shared from now on, to read it, or also to
   * change it when `write` and the agent asked for that; mounted at once while on. Shared folders inside it give way to
   * it. Returns why not, or null.
   */
  async allowFolder(
    pid: number,
    id: string,
    write: boolean,
    server?: string,
    chat?: string,
  ): Promise<string | null> {
    const folders = this.#options.folders;
    const ask = this.#asks.get(id);
    if (folders === undefined || ask === undefined) return "that request is no longer waiting";
    const writes = write && ask.write;
    const wanted = { path: ask.path, place: ask.place, write: writes };
    const conflict = this.#jobConflict(wanted);
    if (conflict !== null) return conflict;
    const asker = chat === undefined ? null : oneLine(chat).trim().slice(0, 120) || null;
    const given = await this.#options.verify(
      pid,
      "share-folder",
      `${asker === null ? "" : `The chat "${asker}" asked for this folder. `}${shareText(server, ask.path, writes)}`,
    );
    if (!given) return "the password was not given";
    if (!this.#asks.has(id)) return "that request is no longer waiting";
    // A job may have come while the password was asked.
    const late = this.#jobConflict(wanted);
    if (late !== null) return late;
    const problem = await this.#share(
      { path: ask.path, place: ask.place },
      writes,
      ask.server,
      asker ?? undefined,
    );
    this.#answer(
      id,
      problem === null
        ? { answer: "allowed", at: sharedAt(ask.place, folders.root), write: writes }
        : {
            answer: "refused",
            reason: `the person allowed it, but it could not be mounted: ${problem}`,
          },
    );
    return null;
  }

  /**
   * The person shares a folder themselves, without an agent's asking, with their password: checked as an agent's
   * request is (`checkFolder`), then shared and mounted as an allowed request is. Returns why not, or null.
   */
  async shareFolder(
    pid: number,
    asked: string,
    write: boolean,
    server?: string,
  ): Promise<string | null> {
    const folders = this.#options.folders;
    if (folders === undefined) return "this computer does not share folders";
    const check = await checkFolder(asked, folders.person, write);
    if ("problem" in check) return check.problem;
    const covering = this.#shared.find((each) => covers(each.path, check.path));
    if (covering !== undefined && (covering.write || !write))
      return covering.path === check.path
        ? `${check.path} is already shared`
        : `${check.path} is already shared as part of ${covering.path}`;
    if (covering !== undefined && covering.path !== check.path)
      return `${check.path} is inside ${covering.path}, which is shared read only. Share ${covering.path} itself with changes allowed`;
    const conflict = this.#jobConflict({ ...check, write });
    if (conflict !== null) return conflict;
    const given = await this.#options.verify(
      pid,
      "share-folder",
      shareText(server, check.path, write),
    );
    if (!given) return "the password was not given";
    const late = this.#jobConflict({ ...check, write });
    if (late !== null) return late;
    const problem = await this.#share(check, write, this.#server ?? null, null);
    return problem === null ? null : `It is shared, but it could not be mounted now: ${problem}`;
  }

  /** Why a folder cannot be shared beside a running job's folders, with the chat's name; or null. */
  #jobConflict(folder: HeldFolder): string | null {
    for (const job of this.#jobs.values()) {
      const conflict = folderConflict([folder], job.folders);
      if (conflict !== null)
        return `${conflict}. The chat ${named(job.chat, 60)} has access to it now`;
    }
    return null;
  }

  /**
   * Shares a folder from now on, the shared folders inside it giving way to it, and mounts it at once while on: null,
   * or why it could not be mounted.
   */
  async #share(
    checked: { readonly path: string; readonly place: string },
    write: boolean,
    server: string | null,
    /** The chat that asked; null when the person shared it themselves; undefined when not known. */
    chat: string | null | undefined,
  ): Promise<string | null> {
    const folders = this.#options.folders;
    if (folders === undefined) return "this computer does not share folders";
    for (const inner of this.#shared.filter((each) => each.path.startsWith(`${checked.path}/`)))
      await this.#unshare(inner);
    const folder: SharedFolder = {
      path: checked.path,
      place: checked.place,
      write,
      server,
      grantedAt: new Date(this.#now()).toISOString(),
      ...(chat === undefined ? {} : { chat }),
    };
    await folders.shared.add(folder);
    this.#shared = await folders.shared.list();
    this.#options.log(JSON.stringify({ type: "folder-shared", path: folder.path, write }));
    if (this.#until !== null) await this.#remount(true);
    const problem = this.#until === null ? null : this.#whyNotMounted(folder.path);
    this.#tell({ type: "state", state: this.state() });
    return problem;
  }

  /** The person turns a waiting request down (no password: it grants nothing). Returns why not, or null. */
  denyFolder(id: string): string | null {
    if (!this.#asks.has(id)) return "that request is no longer waiting";
    this.#options.log(JSON.stringify({ type: "folder-denied", path: this.#asks.get(id)?.path }));
    this.#answer(id, { answer: "denied" });
    return null;
  }

  /**
   * Asks the person's password for allowing the chat `chat` to reach this computer; the dialog's words are the guard's,
   * with the chat's name as one plain line. Returns why not, or null.
   */
  async grantChat(pid: number, chat: string, server?: string): Promise<string | null> {
    const name = oneLine(chat).trim().slice(0, 120) || "A chat";
    const where =
      server === undefined ? `in ${brand.name}` : `on the ${brand.name} server ${server}`;
    const given = await this.#options.verify(
      pid,
      "grant-chat",
      `The chat "${name}" ${where} will be able to run commands on this computer, as its agent account, whenever agent access is on, until you remove it from Chats with access.`,
    );
    return given ? null : "the password was not given";
  }

  /**
   * Stops sharing a folder, unmounting it at once, from who stands in it too (no password: it only takes away). Returns
   * why not, or null.
   */
  async removeFolder(path: string): Promise<string | null> {
    const folder = this.#shared.find((each) => each.path === path);
    if (folder === undefined) return "that folder is not shared";
    await this.#unshare(folder);
    if (this.#until !== null) await this.#remount(true);
    this.#tell({ type: "state", state: this.state() });
    return null;
  }

  async #unshare(folder: SharedFolder): Promise<void> {
    const folders = this.#options.folders;
    if (folders === undefined) return;
    await folders.shared.remove(folder.path);
    this.#shared = await folders.shared.list();
    this.#options.log(JSON.stringify({ type: "folder-removed", path: folder.path }));
  }

  /** The folders agents may use now: the shared ones and the jobs' own. */
  #held(): HeldFolder[] {
    return outermost([...this.#shared, ...[...this.#jobs.values()].flatMap((job) => job.folders)]);
  }

  /** Brings the mounts in line with the folders agents may use now (none while `on` is false, or after an off since). */
  #remount(on: boolean): Promise<void> {
    const access = this.#offs;
    const done = this.#mounting.then(() => this.#bringMounts(on && this.#offs === access));
    this.#mounting = done.catch(() => undefined);
    return done;
  }

  async #bringMounts(on: boolean): Promise<void> {
    const folders = this.#options.folders;
    if (folders === undefined) return;
    const wanted = new Map(
      (on ? this.#held() : []).map((each) => [sharedAt(each.place, folders.root), each] as const),
    );
    this.#notMounted.clear();
    // What a crash left is mounted too, and not known here: it goes.
    for (const at of await folders.mounter.mounted(folders.root)) {
      const is = this.#mounts.get(at);
      const want = wanted.get(at);
      if (is !== undefined && want?.path === is.path && want.write === is.write) {
        wanted.delete(at);
        continue;
      }
      // Whoever stands in it goes too, unless the same may be done there through another mount.
      const kept =
        is !== undefined &&
        [...wanted.values()].some(
          (each) => covers(each.path, is.path) && (each.write || !is.write),
        );
      await folders.mounter.unmount(at, on && !kept);
      this.#mounts.delete(at);
    }
    for (const [at, folder] of wanted) {
      const problem = await this.#mount(folder, at);
      if (problem === null) this.#mounts.set(at, folder);
      else this.#notMounted.set(folder.path, problem);
    }
  }

  /** Why a folder is not reached, by its own mount or by that of the folder it lies in; null when it is. */
  #whyNotMounted(path: string): string | null {
    for (const [outer, problem] of this.#notMounted) if (covers(outer, path)) return problem;
    return null;
  }

  /** Mounts a folder at `at`, checked again first (it may lead elsewhere since): null, or why not. */
  async #mount(folder: HeldFolder, at: string): Promise<string | null> {
    const folders = this.#options.folders;
    if (folders === undefined) return "this computer does not share folders";
    const check = await checkFolder(folder.path, folders.person, folder.write);
    const problem =
      "problem" in check
        ? check.problem
        : check.path !== folder.path
          ? `${folder.path} now leads to ${check.path}`
          : await (async () => {
              // The guard's folder for mounts: root's; the agent account's group may enter it.
              await mkdir(folders.root, { recursive: true, mode: 0o750 });
              await chmod(folders.root, 0o750);
              if (this.#access !== undefined) await chown(folders.root, 0, this.#access.agentGid);
              return folders.mounter.mount(folder.path, at, folder.write);
            })();
    this.#options.log(
      JSON.stringify(
        problem === null
          ? { type: "folder-mounted", path: folder.path }
          : { type: "folder-not-mounted", path: folder.path, problem },
      ),
    );
    return problem;
  }

  async #keepReview(changed: readonly string[]): Promise<void> {
    await mkdir(this.#options.stateDir, { recursive: true, mode: 0o700 });
    await writeFile(this.#reviewFile, `${JSON.stringify({ changed })}\n`, { mode: 0o600 });
  }

  /** Takes back the review a sudo grant wrote ahead, unless there is one: sudo was allowed, or an off left it. */
  async #dropReview(): Promise<void> {
    if (!this.#sudoGranted && this.#review.length === 0)
      await rm(this.#reviewFile, { force: true });
  }

  get #reviewFile(): string {
    return join(this.#options.stateDir, "review.json");
  }

  #path(name: string): string {
    return join(this.#options.runDir, name);
  }

  #tell(event: unknown): void {
    const line = JSON.stringify(event);
    for (const watcher of this.#watchers) watcher(line);
  }

  /** One control line; `open` turns the connection into the session's byte stream. */
  async #control(line: string, socket: Bun.Socket<ConnectionData>): Promise<void> {
    let request: z.infer<typeof Control>;
    try {
      request = Control.parse(JSON.parse(line));
    } catch {
      socket.end("error not a request\n");
      return;
    }
    switch (request.op) {
      case "on": {
        const refused = await this.on(
          request.pid,
          request.minutes,
          request.publicKey,
          request.server,
          request.reviewed,
        );
        socket.end(
          refused === null ? `ok ${JSON.stringify(this.state())}\n` : `error ${refused}\n`,
        );
        return;
      }
      case "off":
        if (this.live) await this.off();
        socket.end("ok\n");
        return;
      case "state":
        socket.end(`ok ${JSON.stringify(this.state())}\n`);
        return;
      case "watch": {
        // Every line whole, in order: what the socket cannot take now waits for its drain. A watcher this far behind
        // is dropped (the agent watches again).
        const backlog: Buffer[] = [];
        let waiting = 0;
        const flush = () => {
          while (backlog.length > 0) {
            const head = backlog[0] as Buffer;
            const written = Math.max(0, socket.write(head));
            waiting -= written;
            if (written < head.length) {
              backlog[0] = head.subarray(written);
              socket.data.drained = flush;
              return;
            }
            backlog.shift();
          }
        };
        const send = (each: string) => {
          const bytes = Buffer.from(`${each}\n`);
          if (waiting + bytes.length > WATCH_BACKLOG_MAX) {
            this.#watchers.delete(send);
            socket.end();
            return;
          }
          backlog.push(bytes);
          waiting += bytes.length;
          if (backlog.length === 1) flush();
        };
        this.#watchers.add(send);
        socket.data.closed = () => this.#watchers.delete(send);
        send(JSON.stringify({ type: "state", state: this.state() }));
        return;
      }
      case "open":
        await this.#open(request.stream, request.job, socket);
        return;
      case "acknowledge": {
        const refused = await this.acknowledge(request.pid, request.server);
        socket.end(
          refused === null ? `ok ${JSON.stringify(this.state())}\n` : `error ${refused}\n`,
        );
        return;
      }
      case "extend": {
        const refused = await this.extend(request.pid, request.minutes, request.server);
        socket.end(
          refused === null ? `ok ${JSON.stringify(this.state())}\n` : `error ${refused}\n`,
        );
        return;
      }
      case "sudo": {
        const refused = await this.sudo(request.pid, request.minutes, request.server);
        socket.end(
          refused === null ? `ok ${JSON.stringify(this.state())}\n` : `error ${refused}\n`,
        );
        return;
      }
      case "allow-folder": {
        const refused = await this.allowFolder(
          request.pid,
          request.id,
          request.write,
          request.server,
          request.chat,
        );
        socket.end(
          refused === null ? `ok ${JSON.stringify(this.state())}\n` : `error ${refused}\n`,
        );
        return;
      }
      case "deny-folder": {
        const refused = this.denyFolder(request.id);
        socket.end(
          refused === null ? `ok ${JSON.stringify(this.state())}\n` : `error ${refused}\n`,
        );
        return;
      }
      case "remove-folder": {
        const refused = await this.removeFolder(request.path);
        socket.end(
          refused === null ? `ok ${JSON.stringify(this.state())}\n` : `error ${refused}\n`,
        );
        return;
      }
      case "share-folder": {
        const refused = await this.shareFolder(
          request.pid,
          request.path,
          request.write,
          request.server,
        );
        socket.end(
          refused === null ? `ok ${JSON.stringify(this.state())}\n` : `error ${refused}\n`,
        );
        return;
      }
      case "grant-chat": {
        const refused = await this.grantChat(request.pid, request.chat, request.server);
        socket.end(refused === null ? "ok {}\n" : `error ${refused}\n`);
        return;
      }
      case "job": {
        const { op: _, ...asked } = request;
        const refused = await this.job(asked);
        socket.end(
          refused === null ? `ok ${JSON.stringify(this.state())}\n` : `error ${refused}\n`,
        );
        return;
      }
      case "end-job": {
        const refused = await this.endJob(request.thread);
        socket.end(
          refused === null ? `ok ${JSON.stringify(this.state())}\n` : `error ${refused}\n`,
        );
        return;
      }
      case "show-code": {
        const shown = await this.showCode(request.pid, request.server);
        socket.end(
          "problem" in shown ? `error ${shown.problem}\n` : `ok ${JSON.stringify(shown)}\n`,
        );
        return;
      }
      case "forget-phones":
        await this.forgetPhones();
        socket.end("ok\n");
        return;
      case "phone": {
        const { op: _, ...asked } = request;
        const answer = await this.phone(asked);
        socket.end(`ok ${JSON.stringify({ ...answer, state: this.state() })}\n`);
        return;
      }
    }
  }

  async #open(
    stream: number,
    job: string | undefined,
    socket: Bun.Socket<ConnectionData>,
  ): Promise<void> {
    if (this.#until === null) {
      socket.end("error agent access is off\n");
      return;
    }
    // A timer does not count the time the computer slept: the deadline is checked against the clock too.
    if (this.#now() >= this.#until) {
      void this.off();
      socket.end("error agent access is off\n");
      return;
    }
    /** Its job ended, by its time or otherwise: as the clock says too, after a sleep. */
    const jobOver = () =>
      job !== undefined && this.#now() >= (this.#jobs.get(job)?.until ?? Number.NEGATIVE_INFINITY);
    if (jobOver()) {
      socket.end("error this chat's access to this computer has ended\n");
      return;
    }
    const changed = this.#snapshot === null ? [] : await changedSince(this.#snapshot);
    if (changed.length > 0) {
      socket.end(`error a startup file changed during this access: ${changed.join(", ")}\n`);
      return;
    }
    const configPath = this.#path(`sshd-${stream}.conf`);
    await writeFile(
      configPath,
      sessionConfig({
        account: this.#options.account,
        hostKey: this.#options.hostKey,
        authorizedKeys: this.#path("authorized_keys"),
        wrapper: this.#options.wrapper,
        sftpServer: this.#options.sftpServer,
        stream,
        recordsSocket: this.recordsSocket,
        logFile: this.#path(`sshd-${stream}.log`),
        ...(this.#options.sshdSession === undefined
          ? {}
          : { sshdSession: this.#options.sshdSession }),
        ...(this.#options.sshdAuth === undefined ? {} : { sshdAuth: this.#options.sshdAuth }),
      }),
      { mode: 0o644 },
    );
    // Off may have come during the awaits above: no session starts after it.
    if (this.#until === null || this.#now() >= this.#until) {
      await rm(configPath, { force: true });
      socket.end("error agent access is off\n");
      return;
    }
    if (jobOver()) {
      await rm(configPath, { force: true });
      socket.end("error this chat's access to this computer has ended\n");
      return;
    }
    const session = this.#options.launcher.start(configPath);
    this.#sessions.add(session);
    this.#openStreams.set(stream, { runs: 0, session, job });
    socket.write("ok\n");
    // The open sessions are part of the state the person and the app see.
    this.#tell({ type: "state", state: this.state() });
    // The connection's bytes are the session's: in to sshd, and sshd's out to the connection.
    socket.data.raw = (bytes) => session.stdin.write(bytes);
    socket.data.closed = () => session.kill();
    void (async () => {
      const reader = session.stdout.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        let rest = value;
        while (rest.length > 0) {
          const written = socket.write(rest);
          rest = rest.subarray(Math.max(0, written));
          if (rest.length > 0)
            await new Promise<void>((resolve) => (socket.data.drained = resolve));
        }
      }
    })().finally(() => socket.end());
    void session.exited.finally(() => {
      this.#sessions.delete(session);
      if (this.#openStreams.get(stream)?.session === session) this.#openStreams.delete(stream);
      void rm(configPath, { force: true });
      // An ended session while still on (at off, the off state says it).
      if (this.#until !== null) this.#tell({ type: "state", state: this.state() });
    });
  }

  /** The stream whose session the program at the other end of a records connection is in; null: in none. */
  #streamOf(socket: Bun.Socket<ConnectionData>): number | null {
    const pid = peerPid(socket);
    if (pid === null) return null;
    for (const [stream, { session }] of this.#openStreams) if (session.holds(pid)) return stream;
    return null;
  }

  /**
   * One wrapper run's events, from its own connection. The first `start` binds the connection to its run and stream;
   * only a stream with a session now may start a run, a stream at most 16, all streams at most 300 a minute (the server
   * takes 600 records a minute: a start and an end each); every later event must be that run's, and the end is its last.
   * A session runs as the same account as its wrapper, so it can still report its own runs falsely: this keeps it from
   * reporting for other streams, flooding the log or closing the computer's link.
   *
   * Which stream it is, the kernel says and not the line: the sessions of all chats run as one account and reach this one
   * socket, and one that named another chat's asked for folders, and was logged, in that chat's name.
   */
  #record(line: string, socket: Bun.Socket<ConnectionData>): void {
    let said: WrapperEvent;
    try {
      said = WrapperEvent.parse(JSON.parse(line));
    } catch {
      return;
    }
    const stream = socket.data.run?.stream ?? this.#streamOf(socket);
    if (stream === null) {
      socket.end();
      return;
    }
    const event = { ...said, stream };
    if (event.type === "ask-folder") {
      this.#ask(event, socket);
      return;
    }
    const bound = socket.data.run;
    if (event.type === "start") {
      const open = this.#openStreams.get(stream);
      const minute = Math.floor(this.#now() / 60_000);
      if (this.#runsThisMinute.minute !== minute) this.#runsThisMinute = { minute, count: 0 };
      if (
        bound !== null ||
        open === undefined ||
        open.runs >= 16 ||
        this.#runsThisMinute.count >= 300
      ) {
        socket.end();
        return;
      }
      open.runs += 1;
      this.#runsThisMinute.count += 1;
      socket.data.run = { stream, run: event.run };
      // The wrapper runs nothing until this: a refused start runs nothing.
      socket.write("ok\n");
    } else if (bound === null || bound.run !== event.run) {
      socket.end();
      return;
    }
    const held = (bytes: number) =>
      this.#tell({
        type: "wrapper",
        event: {
          type: "output",
          stream: event.stream,
          run: event.run,
          bytes: Buffer.from(
            `\r\n[agent access: ${bytes} bytes of this run's output not shown]\r\n`,
          ).toString("base64"),
        },
      });
    if (event.type === "output") {
      // Shown live, never kept: at most a burst of 1 MB and 256 KB a second a run, so one run cannot bury the others
      // (or the state) in the person's live view. What is held back is said, not shown.
      const shown = this.#shownOutput(socket.data, event.bytes.length);
      if (shown === null) return;
      if (shown > 0) held(shown);
      this.#tell({ type: "wrapper", event });
      return;
    }
    if (event.type === "end" && socket.data.output.held > 0) held(socket.data.output.held);
    // The log keeps what ran and how it ended.
    this.#options.log(JSON.stringify(event));
    this.#tell({ type: "wrapper", event });
    if (event.type === "end") socket.end();
  }

  /**
   * Whether this much output (base64 characters) may be shown now: null when it is held back, else how many bytes held
   * back before it are to be noted (0: none).
   */
  #shownOutput(data: ConnectionData, size: number): number | null {
    const now = this.#now();
    const bucket = data.output;
    if (bucket.at === 0) bucket.at = now;
    bucket.tokens = Math.min(
      OUTPUT_BURST,
      bucket.tokens + ((now - bucket.at) / 1000) * OUTPUT_PER_SECOND,
    );
    bucket.at = now;
    if (size > bucket.tokens) {
      bucket.held += Math.floor((size * 3) / 4);
      return null;
    }
    bucket.tokens -= size;
    const held = bucket.held;
    bucket.held = 0;
    return held;
  }

  /**
   * A line-oriented Unix socket: each line goes to `handle`, until a handler takes the connection's raw bytes. With
   * `limits` (the records socket, which sessions reach), at most `connections` at once, and each must bind to a run
   * within `bindMs`: a session cannot hold the guard's connections or memory.
   */
  async #listen(
    path: string,
    handle: (line: string, socket: Bun.Socket<ConnectionData>) => void | Promise<void>,
    limits?: { readonly connections: number; readonly bindMs: number },
  ): Promise<() => void> {
    await rm(path, { force: true });
    let open = 0;
    const listener = Bun.listen<ConnectionData>({
      unix: path,
      socket: {
        open(socket) {
          socket.data = {
            buffer: "",
            decoder: new TextDecoder(),
            raw: null,
            closed: null,
            drained: null,
            run: null,
            counted: false,
            output: { tokens: OUTPUT_BURST, at: 0, held: 0 },
          };
          if (limits === undefined) return;
          if (open >= limits.connections) {
            socket.end();
            return;
          }
          open += 1;
          socket.data.counted = true;
          setTimeout(() => {
            if (socket.data.run === null) socket.end();
          }, limits.bindMs);
        },
        data(socket, chunk) {
          if (socket.data.raw !== null) {
            void socket.data.raw(chunk);
            return;
          }
          socket.data.buffer += socket.data.decoder.decode(chunk, { stream: true });
          for (;;) {
            const newline = socket.data.buffer.indexOf("\n");
            if (newline === -1 || socket.data.raw !== null) break;
            const line = socket.data.buffer.slice(0, newline);
            socket.data.buffer = socket.data.buffer.slice(newline + 1);
            void handle(line, socket);
          }
          // One line longer than any event: not a wrapper's (a chunk may hold several whole lines at once).
          if (socket.data.raw === null && socket.data.buffer.length > 200_000) socket.end();
        },
        drain(socket) {
          // Cleared first: what it calls may wait for the next drain again.
          const drained = socket.data.drained;
          socket.data.drained = null;
          drained?.();
        },
        close(socket) {
          if (socket.data.counted) open -= 1;
          socket.data.closed?.();
        },
      },
    });
    return () => listener.stop(true);
  }
}

interface ConnectionData {
  buffer: string;
  /** The connection's text: a character split across two chunks is kept whole. */
  decoder: TextDecoder;
  raw: ((bytes: Uint8Array) => unknown) | null;
  closed: (() => void) | null;
  drained: (() => void) | null;
  /** The wrapper run this records connection reports (set by its `start`). */
  run: { readonly stream: number; readonly run: string } | null;
  /** Counted against the socket's connection limit. */
  counted: boolean;
  /** How much of the run's output may be shown now (base64 characters), and what was held back (bytes). */
  output: { tokens: number; at: number; held: number };
}

/** A run's output shown live: a burst of about 1 MB, then about 256 KB a second (base64 characters). */
const OUTPUT_BURST = Math.ceil((1_048_576 * 4) / 3);
const OUTPUT_PER_SECOND = Math.ceil((262_144 * 4) / 3);
/** Records connections at once (each wrapper run holds one), and how soon each must start its run. */
const RECORDS_LIMITS = { connections: 128, bindMs: 2_000 } as const;
/** A watcher (the person's agent) further behind than this is dropped; it watches again. */
const WATCH_BACKLOG_MAX = 8 * 1_048_576;
