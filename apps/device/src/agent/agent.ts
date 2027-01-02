/**
 * `omp-app-device` (#20): the person's agent on a machine. It enrolls the machine with a server, turns access on (the
 * guard asks the person's password), keeps the access link open while on, relays sessions between the link and the
 * guard, and signs what the guard reports into records for the server. The guard owns the deadline: when it says off,
 * the agent closes the link. Once the person added a phone that may allow jobs, a link without any session stays open
 * while access is off, as the phone reaches the guard through it.
 *
 * Files: `<data>/machine.json` (server, id, alias), `<data>/identity.pem` (the identity key, owner-only), `<data>/seq`
 * (the last record number). A local control socket `<runtime>/agent.sock` (owner-only) serves the desktop app and the
 * CLI: `status`, `on`, `off`, `watch`.
 */

import { createPrivateKey, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AccessAskShown,
  AccessEnrolled,
  type AccessJob,
  type AccessPhone,
  type AccessPhoneAsk,
  type AccessRecord,
  type AccessState,
  accessRecordSigningText,
  DEVICE_ACCESS_PATHS,
  phoneCode,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { encode } from "uqr";
import { z } from "zod";
import { named } from "../guard/job";
import { lengthText, oneLine } from "../guard/words";
import { type ChatGrant, ChatGrants, type ChatRequest, chatName } from "./chat-grants";
import {
  GUARD_WAIT_MS,
  guardOpen,
  guardRequest,
  guardWatch,
  PASSWORD_WAIT_MS,
  SERVER_NAME,
} from "./guard-client";
import { MachineLink } from "./link";
import { openDesktopApp, type Popup, type ShowPopup, showPopup } from "./popup";
import { readReach } from "./reach";
import { tellTerminals } from "./terminals";

/** `leave`'s answer for a computer linked to no server: nothing to tell. `omp-app-device remove` says so. */
export const NOT_LINKED = "this computer was not linked to a server";

/** Why the server refused to link this computer, in words the person can act on. */
export function refusalWords(reason: "code" | "alias-taken" | "too-many", alias: string): string {
  switch (reason) {
    case "code":
      return "the server did not accept the one-time code (it was already used, or it expired); try again";
    case "alias-taken":
      return `the server already lists a computer named ${alias}; remove it in that server's Agent access panel, then try again`;
    case "too-many":
      return "the server has reached its limit of linked computers; remove one in its Agent access panel, then try again";
  }
}

const Machine = z.strictObject({
  serverOrigin: z.string().url(),
  machineId: z.string(),
  alias: z.string(),
});
type Machine = z.infer<typeof Machine>;

const GuardStateBody = z.object({
  on: z.boolean(),
  until: z.string().nullable(),
  sessions: z.number(),
  hostKey: z.string(),
  reviewPending: z.boolean(),
  changed: z.array(z.string()),
  removed: z.array(z.string()).default([]),
  sudoUntil: z.string().nullable(),
  /** Agents' folder requests waiting for the person, and the shared folders (PLAN §7d); a guard before them has none. */
  asks: z
    .array(
      z.object({
        id: z.string(),
        path: z.string(),
        write: z.boolean(),
        why: z.string(),
        server: z.string().nullable(),
        /** The session that asked: its chat names the request. */
        stream: z.number().optional(),
      }),
    )
    .default([]),
  shared: z
    .array(
      z.object({
        path: z.string(),
        place: z.string(),
        write: z.boolean(),
        server: z.string().nullable(),
        grantedAt: z.string(),
        /** The chat whose request it was; null when the person shared it themselves; absent on older records. */
        chat: z.string().nullable().optional(),
      }),
    )
    .default([]),
  /** The jobs that run; a guard before jobs has no such list, and cannot be asked for one. */
  jobs: z
    .array(
      z.object({
        thread: z.string(),
        chat: z.string(),
        startedAt: z.string(),
        until: z.string(),
        folders: z.array(z.object({ path: z.string(), at: z.string(), write: z.boolean() })),
        sudoUntil: z.string().nullable(),
        /** The phone that allowed it; null when it was the password. */
        phone: z.string().nullable().default(null),
      }),
    )
    .nullable()
    .default(null),
  /** The phones that may allow jobs; a guard before them has no such list, and takes none. */
  phones: z
    .array(z.object({ id: z.string(), name: z.string(), addedAt: z.string() }))
    .nullable()
    .default(null),
});

/** What the guard answers a phone. */
const PhoneAnswer = z.object({
  problem: z.string().nullable(),
  number: z.string().optional(),
  state: GuardStateBody,
});

/** A phone that may allow jobs, as the window shows it. */
export interface KnownPhone extends AccessPhone {
  /** ISO time. */
  readonly addedAt: string;
}

/** The code for one more phone, as the window draws it: each row of its squares as 0 and 1, and until when it holds. */
export interface PhoneCode {
  readonly rows: readonly string[];
  readonly until: string;
}

/** A job that runs, as the window shows it. */
export interface RunningJob extends AccessJob {
  readonly chat: string;
  readonly startedAt: string;
  /** The phone that allowed it; null when it was the password. */
  readonly phone: string | null;
}

/** What a chat is given with one password. */
export interface JobAsk {
  readonly threadId: string;
  /** The chat's name, as the window shows it. */
  readonly chat: string;
  readonly minutes: number;
  readonly folders: readonly { readonly path: string; readonly write: boolean }[];
  readonly sudoMinutes: number | null;
  /** The person reviewed what the last access left. */
  readonly reviewed?: boolean | undefined;
}

/** A time of day as this computer's language writes it, without seconds. */
const clock = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** How long a chat's next request shows no notification. */
const QUIET_MS = 600_000;
/** The most notifications of this agent's own that are open at a time, and that it shows within `QUIET_MS`. */
const POPUPS_OPEN = 5;
const POPUPS_IN_QUIET_MS = 10;
/** Characters of a chat's name in them. */
const NAME_SHOWN = 60;

/** What a request asks for and why, in the words of the window's notification. */
const wishText = ({
  minutes,
  folders,
  sudoMinutes,
  why,
}: Pick<AccessAskShown, "minutes" | "folders" | "sudoMinutes" | "why">): string =>
  `${[
    lengthText(minutes),
    ...folders.map(({ path }) => `the folder ${oneLine(path)}`),
    ...(sudoMinutes === null ? [] : ["administrator rights (sudo)"]),
  ].join(", ")}. Reason: ${oneLine(why)}`;

/** Agents' folder requests waiting for the person (each named by the chat that asked), and the folders shared. */
export interface Folders {
  readonly asks: readonly (z.infer<typeof GuardStateBody>["asks"][number] & {
    readonly chat?: string;
  })[];
  readonly shared: z.infer<typeof GuardStateBody>["shared"];
}

/** The person's answer to an agent's folder request, as the guard tells it (the request's stream, for its chat). */
const FolderAnswer = z.object({
  type: z.literal("folder-answer"),
  stream: z.number().int().min(1),
  path: z.string().max(4_096),
  answer: z.enum(["allowed", "denied", "no answer", "refused"]),
  at: z.string().max(4_096).optional(),
  write: z.boolean().optional(),
  reason: z.string().optional(),
});

/** What the wrapper told the guard, as the guard passes it on. */
const WrapperEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("start"),
    stream: z.number(),
    run: z.string(),
    kind: z.enum(["command", "shell", "sftp"]),
    command: z.string(),
    folder: z.string(),
    startedAt: z.string(),
  }),
  z.object({ type: z.literal("output"), stream: z.number(), run: z.string(), bytes: z.string() }),
  z.object({
    type: z.literal("end"),
    stream: z.number(),
    run: z.string(),
    exitCode: z.number().nullable(),
    endedAt: z.string(),
  }),
]);
type WrapperEvent = z.infer<typeof WrapperEvent>;

export interface AgentOptions {
  readonly dataDir: string;
  readonly runtimeDir: string;
  /** The guard's control socket. */
  readonly guardSocket: string;
  /** A test's WebSocket in place of Bun's. */
  readonly socket?: (url: string) => WebSocket;
  readonly log?: (line: string) => void;
  /** Tells the person's open terminals when a session starts (a machine without a desktop); on by default. */
  readonly tellTerminals?: (text: string) => Promise<unknown>;
  /** What this computer can reach (`readReach`), replaced in tests. */
  readonly readReach?: () => Promise<string[]>;
  /** Shows a request's notification while no window watches (`popup.ts`), replaced in tests. */
  readonly showPopup?: ShowPopup;
  /** Starts the desktop app when such a notification is clicked, replaced in tests. */
  readonly openApp?: () => void;
}

/** What the agent tells its watchers (the desktop window, `omp-app-device watch`). */
export type AgentEvent =
  | { readonly type: "state"; readonly state: AccessState; readonly linked: boolean }
  /** What a session ran or showed, and the chat the session is for (when the server named it). */
  | { readonly type: "wrapper"; readonly event: WrapperEvent; readonly chat?: string }
  /**
   * Something the person should hear about: sudo allowed, a folder or chat request, the summary when access turns off.
   * `request` marks a chat's or folder's request: the desktop window shows its own lasting notification for each
   * request (it reads them from the `chats` and `folders` events), so it does not show this one too.
   */
  | { readonly type: "notice"; readonly text: string; readonly kind?: "request" }
  | { readonly type: "folders"; readonly folders: Folders }
  | { readonly type: "chats"; readonly chats: Chats }
  | { readonly type: "jobs"; readonly jobs: readonly RunningJob[] }
  | { readonly type: "phones"; readonly phones: readonly KnownPhone[] };

/** Chats asking to reach this computer, and the chats allowed to (PLAN §7f), for the linked server. */
export interface Chats {
  readonly requests: readonly ChatRequest[];
  readonly granted: readonly ChatGrant[];
}

/** What happened while access was on, for the summary at off. */
interface Tally {
  runs: number;
  shells: number;
  sudo: boolean;
}

/**
 * The summary when access turns off: how much ran, whether sudo was allowed, what the off removed from the agent
 * account, and, after a sudo grant, that the person looks before the next turn-on.
 */
export function summaryText(
  tally: Tally,
  removed: readonly string[],
  reviewPending: boolean,
): string {
  const sessions = `${tally.runs} session${tally.runs === 1 ? "" : "s"}${tally.shells > 0 ? ` (${tally.shells} interactive)` : ""}`;
  let text = `Agent access is off. Agents had ${sessions}, ${tally.sudo ? "with" : "without"} sudo.`;
  if (removed.length > 0) {
    const named = removed.slice(0, 5).join(", ") + (removed.length > 5 ? " and more" : "");
    text += ` Removed what the agent account left that could run later: ${named}.`;
  }
  if (reviewPending)
    text +=
      " Commands run as root were not checked. Review this computer before you allow access again.";
  return text;
}

export class Agent {
  readonly #options: AgentOptions;
  #machine: Machine | null = null;
  #identity: KeyObject | null = null;
  #state: AccessState = { on: false };
  /** The guard holds the next turn-on until what changed during the last access is looked at. */
  #review: { pending: boolean; changed: readonly string[] } = { pending: false, changed: [] };
  #sessionKey: string | null = null;
  #link: MachineLink | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #retryMs = 1_000;
  #seq = 0;
  /** Records started and not ended, by the wrapper's run. */
  readonly #running = new Map<string, Omit<AccessRecord, "signature">>();
  readonly #watchers = new Set<(event: AgentEvent) => void>();
  #stopWatch: (() => void) | null = null;
  /** Counted from the guard's on to its off; null while off. */
  #tally: Tally | null = null;
  /** The sudo grant already told about. */
  #sudoTold: string | null = null;
  /** What this computer can reach, read when access turned on; empty while off. */
  #reach: readonly string[] = [];
  #folders: Folders = { asks: [], shared: [] };
  /** The running jobs as the guard last said; null while its version knows none. */
  #jobs: readonly RunningJob[] | null = null;
  /** The phones that may allow jobs, as the guard last said; null while its version takes none. */
  #phones: readonly KnownPhone[] | null = null;
  /** Runs while a code for one more phone is shown: that phone adds itself over the link. */
  #codeShown: ReturnType<typeof setTimeout> | null = null;
  /** Folder requests already told about. */
  #asksTold = new Set<string>();
  /** The chat each session stream was opened for, by stream (the last 500): what a session runs or asks is named by it. */
  readonly #sessionChats = new Map<number, string>();
  /**
   * The requests this agent shows itself while no window watches, by request (`chat:<thread>`, `folder:<id>`,
   * `job:<id>`).
   */
  readonly #popups = new Map<string, Popup>();
  /** When it last showed a chat's request for a job. */
  readonly #rung = new Map<string, number>();
  /** The chats allowed to reach this computer (`chat-grants.json`). */
  #chats: ChatGrants | null = null;

  private constructor(options: AgentOptions) {
    this.#options = options;
  }

  static async open(options: AgentOptions): Promise<Agent> {
    const agent = new Agent(options);
    await mkdir(options.dataDir, { recursive: true, mode: 0o700 });
    await mkdir(options.runtimeDir, { recursive: true, mode: 0o700 });
    const machine = await readFile(join(options.dataDir, "machine.json"), "utf8").catch(() => null);
    if (machine !== null) agent.#machine = Machine.parse(JSON.parse(machine));
    const identity = await readFile(join(options.dataDir, "identity.pem"), "utf8").catch(
      () => null,
    );
    if (identity !== null) agent.#identity = createPrivateKey(identity);
    agent.#seq =
      Number((await readFile(join(options.dataDir, "seq"), "utf8").catch(() => "0")).trim()) || 0;
    agent.#chats = await ChatGrants.open(join(options.dataDir, "chat-grants.json"));
    return agent;
  }

  get machine(): Machine | null {
    return this.#machine;
  }

  get state(): AccessState {
    return this.#state;
  }

  get linked(): boolean {
    return this.#link?.authenticated ?? false;
  }

  /** Watches the guard: its state (the deadline turns access off there) and what the wrapper reports. */
  async start(): Promise<void> {
    this.#stopped = false;
    this.#stopWatch = await guardWatch(
      this.#options.guardSocket,
      (event) => this.#fromGuard(event),
      () => this.#guardGone(),
    );
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    if (this.#codeShown !== null) clearTimeout(this.#codeShown);
    this.#codeShown = null;
    this.#stopWatch?.();
    this.#closeLink();
  }

  #stopped = false;

  /**
   * Enrolls this machine with a server, given a one-time pairing code made there and the alias the agents will use.
   * The agent then talks to that server only, until it is enrolled again (only while access is off). Returns why not,
   * or null.
   */
  async enroll(
    serverOrigin: string,
    code: string,
    alias: string,
    fetcher: typeof fetch = fetch,
  ): Promise<string | null> {
    let url: URL;
    try {
      url = new URL(serverOrigin);
    } catch {
      return "the server's address must start with https://";
    }
    // Each turn-on's session key goes over this link: never in clear, but to this computer itself (tests).
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
      return "the server's address must start with https://";
    const origin = url.origin;
    const guard = await guardRequest(this.#options.guardSocket, { op: "state" });
    if (!guard.ok) return guard.reason;
    const guardState = GuardStateBody.parse(guard.body);
    // A turn-on's session key goes to the server the link opens to: it must stay the one it was turned on for.
    if (guardState.on || this.#state.on) return "turn agent access off first";
    const hostKeyPath = guardState.hostKey;
    const hostKey = (await readFile(`${hostKeyPath}.pub`, "utf8"))
      .trim()
      .split(" ")
      .slice(0, 2)
      .join(" ");
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const identityKey = publicKey.export({ format: "jwk" }).x ?? "";
    let enrolled: z.infer<typeof AccessEnrolled>;
    try {
      const answer = await fetcher(`${origin}${DEVICE_ACCESS_PATHS.enroll}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, alias, identityKey, hostKey }),
        signal: AbortSignal.timeout(20_000),
      });
      enrolled = AccessEnrolled.parse(await answer.json());
    } catch (error) {
      return `the server did not answer as ${brand.name} does (${error instanceof Error ? error.message : String(error)})`;
    }
    if (enrolled.status !== "enrolled") return refusalWords(enrolled.reason, alias);
    // Access may have been turned on while the server answered: this enrollment then does not replace the machine.
    const after = await guardRequest(this.#options.guardSocket, { op: "state" });
    if (!after.ok || GuardStateBody.parse(after.body).on || this.#state.on || this.#turningOn > 0)
      return "turn agent access off first";
    await writeFile(
      join(this.#options.dataDir, "identity.pem"),
      privateKey.export({ format: "pem", type: "pkcs8" }),
      { mode: 0o600 },
    );
    const machine: Machine = { serverOrigin: origin, machineId: enrolled.machineId, alias };
    await writeFile(
      join(this.#options.dataDir, "machine.json"),
      `${JSON.stringify(machine, null, 2)}\n`,
      { mode: 0o600 },
    );
    this.#machine = machine;
    this.#identity = privateKey;
    return null;
  }

  /**
   * Turns access on for `minutes`: a key for this turn-on only, then the guard, which asks the person's password for
   * the process `callerPid` (the desktop window or the terminal asking). Returns why not, or null.
   */
  async on(callerPid: number, minutes: number, reviewed?: boolean): Promise<string | null> {
    if (this.#machine === null || this.#identity === null) return "this machine is not enrolled";
    this.#turningOn += 1;
    try {
      return await this.#askOn({ op: "on", pid: callerPid, minutes, reviewed });
    } finally {
      this.#turningOn -= 1;
    }
  }

  /**
   * Gives a chat a whole job with one password: access for a time, its folders and maybe sudo, turned on when it is off.
   * The guard checks it, asks (`callerPid`) and does it, all or nothing. Returns why not, or null.
   */
  async job(callerPid: number, asked: JobAsk): Promise<string | null> {
    if (this.#machine === null || this.#identity === null) return "this machine is not enrolled";
    if (this.#jobs === null)
      return "this computer's guard is an earlier version. Install the update and try again";
    this.#turningOn += 1;
    try {
      return await this.#askOn({
        op: "job",
        pid: callerPid,
        thread: asked.threadId,
        chat: chatName(asked.chat),
        minutes: asked.minutes,
        folders: asked.folders,
        sudoMinutes: asked.sudoMinutes,
        reviewed: asked.reviewed,
        others: this.chats.granted
          .filter((each) => each.threadId !== asked.threadId)
          .map((each) => each.chat),
      });
    } finally {
      this.#turningOn -= 1;
    }
  }

  /** The phones that may allow jobs; null while the guard's version takes none. */
  get phones(): readonly KnownPhone[] | null {
    return this.#phones;
  }

  /**
   * A code for one more phone (`callerPid` asks the person's password), for a window of this computer's own to show:
   * whoever reads it first can add their phone, so it goes to no page of a server. Returns why not as a text.
   */
  async showPhoneCode(callerPid: number): Promise<PhoneCode | string> {
    const machine = this.#machine;
    if (machine === null) return "this computer is not linked to a server";
    if (this.#phones === null)
      return "this computer's guard is an earlier version. Install the update and try again";
    const answer = await guardRequest(
      this.#options.guardSocket,
      { op: "show-code", pid: callerPid, ...this.#server() },
      PASSWORD_WAIT_MS,
    );
    if (!answer.ok) return answer.reason;
    const { secret, until } = z
      .object({ secret: z.string(), until: z.string() })
      .parse(answer.body);
    if (this.#codeShown !== null) clearTimeout(this.#codeShown);
    this.#codeShown = setTimeout(
      () => {
        this.#codeShown = null;
        if (!this.#keepsLink) this.#closeLink();
      },
      Math.max(0, Date.parse(until) - Date.now()),
    );
    this.#connect();
    const { machineId, alias } = machine;
    const { data } = encode(phoneCode({ machineId, name: alias, secret }), { ecc: "M", border: 2 });
    return { rows: data.map((row) => row.map((dark) => (dark ? "1" : "0")).join("")), until };
  }

  /** The guard takes no more allowances from this phone (no password: it only takes away). */
  async removePhone(phone: string): Promise<string | null> {
    return (await this.#phoneAsks({ op: "remove", phone })).problem;
  }

  /** What a phone asks of the guard. An allowance turns access on when it is off, as a password does. */
  async #phoneAsks(
    ask: AccessPhoneAsk,
  ): Promise<{ readonly problem: string | null; readonly number?: string }> {
    if (this.#phones === null)
      return { problem: "its agent access is an earlier version. Install the update there" };
    if (ask.op !== "allow") {
      const answer = await guardRequest(this.#options.guardSocket, { op: "phone", ask });
      if (!answer.ok) return { problem: answer.reason };
      const { problem, number } = PhoneAnswer.parse(answer.body);
      return { problem, ...(number === undefined ? {} : { number }) };
    }
    this.#turningOn += 1;
    try {
      return { problem: await this.#askOn({ op: "phone", ask }) };
    } finally {
      this.#turningOn -= 1;
    }
  }

  /** Ends a chat's job: everything it had goes (no password: it only takes away). Returns why not, or null. */
  async endJob(threadId: string): Promise<string | null> {
    const answer = await guardRequest(this.#options.guardSocket, {
      op: "end-job",
      thread: threadId,
    });
    return answer.ok ? null : answer.reason;
  }

  /** Asks the guard for something that turns access on, or keeps it on, and follows it: the state, and the link. */
  async #askOn(request: object): Promise<string | null> {
    const key = this.#sessionKey === null ? await newSessionKey(this.#options.runtimeDir) : null;
    const publicKey = key?.publicKey ?? this.#publicOfSession;
    if (publicKey === null) return "no session key";
    const answer = await guardRequest(
      this.#options.guardSocket,
      { ...request, publicKey, ...this.#server() },
      PASSWORD_WAIT_MS,
    );
    if (!answer.ok) return answer.reason;
    const byPhone = PhoneAnswer.safeParse(answer.body);
    if (byPhone.success && byPhone.data.problem !== null) return byPhone.data.problem;
    if (key !== null) {
      this.#sessionKey = key.privateKey;
      this.#publicOfSession = key.publicKey;
    }
    const guard = byPhone.success ? byPhone.data.state : GuardStateBody.parse(answer.body);
    this.#takeJobs(guard.jobs);
    this.#setState({
      on: true,
      until: guard.until ?? new Date().toISOString(),
      sessions: guard.sessions,
      sudoUntil: guard.sudoUntil,
    });
    this.#connect();
    return null;
  }

  #publicOfSession: string | null = null;
  /** Whether the guard was asked for access and has not answered: an off ends that too. */
  get turningOn(): boolean {
    return this.#turningOn > 0;
  }

  /** Turn-ons waiting for the guard (the person's password): the guard says on before they finish. */
  #turningOn = 0;
  /** An off was asked of the guard and it has not said off yet. */
  #stopping = false;

  /**
   * Turns access off. The link goes first, so no new session can start even while the guard is slow to answer (a
   * session may flood it); then the guard ends every session. Its own deadline still holds if it never answers.
   */
  async off(): Promise<void> {
    this.#stopping = true;
    this.#wentOff();
    const answer = await guardRequest(this.#options.guardSocket, { op: "off" }, GUARD_WAIT_MS);
    // (A guard with nothing to end says nothing of it.)
    if (answer.ok) this.#stopping = false;
    else
      this.#notice(
        `Agent access may still be on at this computer (${answer.reason}). No new session can start, and access ends at its deadline.`,
      );
  }

  /** What changed during the last access, if anything holds the next turn-on. */
  get review(): { readonly pending: boolean; readonly changed: readonly string[] } {
    return this.#review;
  }

  /** Agents' folder requests waiting for the person, and the shared folders, as the guard last said. */
  get folders(): Folders {
    return this.#folders;
  }

  /** The jobs that run now; null while the guard's version knows none (then a chat is allowed step by step). */
  get jobs(): readonly RunningJob[] | null {
    return this.#jobs;
  }

  /** The guard's jobs: watchers hear a change, and the sessions of a chat whose job ended are over. */
  #takeJobs(said: z.infer<typeof GuardStateBody>["jobs"]): void {
    const jobs =
      said === null ? null : said.map(({ thread, ...job }) => ({ threadId: thread, ...job }));
    const before = this.#jobs;
    if (JSON.stringify(jobs) === JSON.stringify(before)) return;
    this.#jobs = jobs;
    for (const { threadId } of jobs ?? []) this.#rung.delete(threadId);
    const given = new Set((jobs ?? []).map(({ threadId }) => `allowed:${threadId}`));
    this.#closePopups("allowed:", given);
    for (const { threadId } of before ?? [])
      if (!this.#mayReach(threadId)) this.#link?.endChat(threadId);
    this.#tell({ type: "jobs", jobs: jobs ?? [] });
    // Whoever sits at this computer hears what was allowed on a phone: no dialog said it here.
    for (const { threadId, chat, until, phone, folders } of jobs ?? []) {
      const was = before?.find((each) => each.threadId === threadId);
      if (phone === null) continue;
      if (was?.until === until && JSON.stringify(was.folders) === JSON.stringify(folders)) continue;
      const key = `allowed:${threadId}`;
      this.#popups.get(key)?.close();
      this.#popups.delete(key);
      this.#notice(
        `${phone} allowed the chat ${named(chat, NAME_SHOWN)}${this.#onServer()} to use this computer until ${clock(until)}.`,
      );
      this.#popup(
        key,
        `${oneLine(phone)} allowed access to this computer`,
        `${named(chat, NAME_SHOWN)} can use it until ${clock(until)}. Select to open Agent access.`,
      );
    }
  }

  /** The guard's phones: watchers and the server hear a change, and the link stays open while there is one. */
  #takePhones(phones: z.infer<typeof GuardStateBody>["phones"]): void {
    if (JSON.stringify(phones) === JSON.stringify(this.#phones)) return;
    this.#phones = phones;
    this.#tell({ type: "phones", phones: phones ?? [] });
    this.#link?.sendState();
    if (this.#keepsLink) this.#connect();
    else this.#closeLink();
  }

  /** The link is open while access is on, for a phone that may turn it on, and for one that is being added. */
  get #keepsLink(): boolean {
    return this.#state.on || (this.#phones?.length ?? 0) > 0 || this.#codeShown !== null;
  }

  /** Whether a chat may open sessions: allowed until removed, or for a job that runs. */
  #mayReach(threadId: string | null): boolean {
    return (
      this.#jobOf(threadId) !== undefined ||
      (this.#chats?.allowed(this.#machine?.serverOrigin ?? "", threadId) ?? false)
    );
  }

  #jobOf(threadId: string | null): RunningJob | undefined {
    return this.#jobs?.find((job) => job.threadId === threadId);
  }

  /** Chats asking to reach this computer, and the chats allowed to, for the server it is linked to. */
  get chats(): Chats {
    const server = this.#machine?.serverOrigin ?? "";
    return {
      requests: (this.#chats?.requests ?? []).filter((each) => each.server === server),
      granted: this.#chats?.of(server) ?? [],
    };
  }

  /** Allows a chat that asked (`callerPid` asks the person's password); its streams may open from now on. */
  async allowChat(callerPid: number, threadId: string): Promise<string | null> {
    const request = this.chats.requests.find((each) => each.threadId === threadId);
    if (request === undefined || this.#chats === null) return "that chat is no longer asking";
    const answer = await guardRequest(
      this.#options.guardSocket,
      { op: "grant-chat", pid: callerPid, chat: request.chat, ...this.#server() },
      PASSWORD_WAIT_MS,
    );
    if (!answer.ok) return answer.reason;
    if ((await this.#chats.allow(threadId, new Date())) === null)
      return "that chat is no longer asking";
    this.#chatsChanged();
    return null;
  }

  /**
   * Gives a chat the person picked access without its asking (`callerPid` asks the person's password, in the same
   * dialog as allowing a request); `chat` is its name as the list shows it.
   */
  async addChat(callerPid: number, threadId: string, chat: string): Promise<string | null> {
    const server = this.#machine?.serverOrigin;
    if (server === undefined || this.#chats === null)
      return "this computer is not linked to a server";
    if (this.#chats.allowed(server, threadId)) return "that chat already has access";
    const name = chatName(chat);
    const answer = await guardRequest(
      this.#options.guardSocket,
      { op: "grant-chat", pid: callerPid, chat: name, ...this.#server() },
      PASSWORD_WAIT_MS,
    );
    if (!answer.ok) return answer.reason;
    await this.#chats.grant(server, threadId, name, new Date());
    this.#chatsChanged();
    return null;
  }

  /** Turns a chat's request down (no password: it grants nothing); the chat hears it through the server. */
  denyChat(threadId: string): string | null {
    if (this.#chats === null || !this.#chats.deny(threadId, new Date()))
      return "that chat is no longer asking";
    this.#link?.sendAnswer({ type: "chat-denied", threadId });
    this.#chatsChanged();
    return null;
  }

  /** Takes a chat's access away (no password); its open sessions end. */
  async removeChat(threadId: string): Promise<string | null> {
    if (this.#chats === null || !(await this.#chats.remove(threadId)))
      return "that chat has no access";
    this.#link?.endChat(threadId);
    this.#chatsChanged();
    return null;
  }

  /**
   * A chat without a grant tried to reach this computer: the person is asked, once while it waits. One they denied within
   * the hour hears so again, and they do not; they can still give it access themselves.
   */
  #chatAsked(threadId: string, chat: string): void {
    const server = this.#machine?.serverOrigin;
    if (server === undefined || this.#chats === null) return;
    const answer = this.#chats.ask(server, threadId, chat, new Date());
    if (answer === "denied") this.#link?.sendAnswer({ type: "chat-denied", threadId });
    if (answer !== "new") return;
    const asked = this.#chats.requests.find((each) => each.threadId === threadId);
    const name = named(asked?.chat ?? chat, NAME_SHOWN);
    this.#notice(
      `The chat ${name} on ${new URL(server).host} requests access to this computer. Allow or deny it in Agent access.`,
      "request",
    );
    this.#popup(
      `chat:${threadId}`,
      "A chat requests access to this computer",
      `${name} on ${new URL(server).host}. Select to open Agent access. Allow asks for your password.`,
    );
    this.#chatsChanged();
  }

  /** Watchers hear the chats; the server hears the grants (it enforces them too). */
  #chatsChanged(): void {
    this.#tell({ type: "chats", chats: this.chats });
    this.#link?.sendState();
    this.#closePopups("chat:", new Set(this.chats.requests.map((each) => `chat:${each.threadId}`)));
  }

  /**
   * A request's notification shown by this agent itself, while no window watches (the desktop app is closed): a window
   * shows its own for every request it hears of, so the agent shows one only when none would. A server may ask for as
   * many as it likes: only so many are shown. Returns whether this one is.
   */
  #popup(key: string, summary: string, body: string): boolean {
    if (this.#watchers.size > 0 || this.#popups.has(key)) return false;
    const now = Date.now();
    this.#popupsShown = this.#popupsShown.filter((at) => now - at < QUIET_MS);
    if (this.#popups.size >= POPUPS_OPEN || this.#popupsShown.length >= POPUPS_IN_QUIET_MS)
      return false;
    this.#popupsShown.push(now);
    const show = this.#options.showPopup ?? showPopup;
    const openApp = this.#options.openApp ?? openDesktopApp;
    this.#popups.set(key, show(summary, body, openApp));
    return true;
  }
  /** When the last of them were shown. */
  #popupsShown: number[] = [];

  /**
   * The chats' requests that wait on the server. A chat that asks again is quiet for ten minutes, as in the window
   * (`may_ring` in `apps/desktop/src-tauri/src/access.rs`), unless it was allowed what it asked for before.
   */
  #takeAsks(asks: readonly AccessAskShown[]): void {
    this.#closePopups("job:", new Set(asks.map(({ id }) => `job:${id}`)));
    if (this.#watchers.size > 0) return;
    const now = Date.now();
    for (const [threadId, at] of this.#rung) if (now - at >= QUIET_MS) this.#rung.delete(threadId);
    for (const { id, threadId, chat, ...wish } of asks) {
      if (this.#rung.has(threadId)) continue;
      const name = named(chatName(chat), NAME_SHOWN);
      if (this.#popup(`job:${id}`, `${name} requests access to this computer`, wishText(wish)))
        this.#rung.set(threadId, now);
    }
  }

  /** Takes away this agent's notifications of one kind (`prefix`) whose requests no longer wait; "" is every kind. */
  #closePopups(prefix: string, waiting: ReadonlySet<string>): void {
    for (const [key, popup] of this.#popups)
      if (key.startsWith(prefix) && !waiting.has(key)) {
        popup.close();
        this.#popups.delete(key);
      }
  }

  /**
   * The linked server's host, for the guard to name in its password dialog: from this agent's own record of the link,
   * never from whoever asks. Left out when it is not in the letters the guard takes (the dialog then names the app alone),
   * so an unusual host name never makes the guard refuse the request.
   */
  #server(): { server?: string } {
    if (this.#machine === null) return {};
    try {
      const host = new URL(this.#machine.serverOrigin).host;
      return host.length <= 260 && SERVER_NAME.test(host) ? { server: host } : {};
    } catch {
      return {};
    }
  }

  /** " on <server host>", for naming a chat in a line for the person; empty when the server is not known. */
  #onServer(): string {
    const { server } = this.#server();
    return server === undefined ? "" : ` on ${server}`;
  }

  /** `minutes` more while on (`callerPid` asks the password). */
  async extend(callerPid: number, minutes: number): Promise<string | null> {
    const answer = await guardRequest(
      this.#options.guardSocket,
      { op: "extend", pid: callerPid, minutes, ...this.#server() },
      PASSWORD_WAIT_MS,
    );
    return answer.ok ? null : answer.reason;
  }

  /**
   * This machine is being removed: the server it is linked to forgets it (a `leave` on the link, which only this
   * machine's key can authenticate; a short link of its own when access is off, as no link is kept then), and this
   * computer's record of the link goes. Returns why the server could not be told (the record goes anyway), or null.
   */
  async leave(): Promise<string | null> {
    const machine = this.#machine;
    const identity = this.#identity;
    if (machine === null || identity === null) return NOT_LINKED;
    const told = await new Promise<string | null>((resolve) => {
      let done = false;
      const finish = (why: string | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        link.close();
        resolve(why);
      };
      const timer = setTimeout(() => finish("the server did not answer within 10 s"), 10_000);
      const link: MachineLink = new MachineLink({
        serverOrigin: machine.serverOrigin,
        machineId: machine.machineId,
        sign: (text) => sign(null, Buffer.from(text, "utf8"), identity).toString("base64url"),
        state: () => ({ state: { on: false }, reviewPending: this.#review.pending }),
        openStream: async () => "this machine is being removed",
        onOff: () => undefined,
        // The server ends the link with "removed" (4410) once it forgot the machine.
        onClosed: (code, reason) =>
          finish(code === 4410 ? null : `the link closed before the server forgot it (${reason})`),
        onAuthenticated: () => {
          if (!link.sendLeave()) finish("the link could not carry the request");
        },
        ...(this.#options.socket === undefined ? {} : { socket: this.#options.socket }),
      });
    });
    // Off first: a link kept while on would go on talking to a server that no longer knows this machine.
    if (this.#state.on) await this.off();
    await guardRequest(this.#options.guardSocket, { op: "forget-phones" });
    this.#closeLink();
    await rm(join(this.#options.dataDir, "machine.json"), { force: true });
    await rm(join(this.#options.dataDir, "identity.pem"), { force: true });
    // Removing agent access forgets which chats were allowed.
    await this.#chats?.clear();
    this.#machine = null;
    this.#identity = null;
    return told;
  }

  /** Sudo for the agent account for `minutes` while access is on (`callerPid` asks the password). */
  async sudo(callerPid: number, minutes: number): Promise<string | null> {
    const answer = await guardRequest(
      this.#options.guardSocket,
      { op: "sudo", pid: callerPid, minutes, ...this.#server() },
      PASSWORD_WAIT_MS,
    );
    return answer.ok ? null : answer.reason;
  }

  /** The person looked at what changed (`callerPid` asks the password, as for turning on). */
  async acknowledge(callerPid: number): Promise<string | null> {
    const answer = await guardRequest(
      this.#options.guardSocket,
      { op: "acknowledge", pid: callerPid, ...this.#server() },
      PASSWORD_WAIT_MS,
    );
    return answer.ok ? null : answer.reason;
  }

  /**
   * Allows an agent's folder request (`callerPid` asks the password), to read it or also to change it; the dialog and the
   * shared folder name the chat that asked.
   */
  async allowFolder(callerPid: number, id: string, write: boolean): Promise<string | null> {
    const chat = this.#folders.asks.find((ask) => ask.id === id)?.chat;
    const answer = await guardRequest(
      this.#options.guardSocket,
      {
        op: "allow-folder",
        pid: callerPid,
        id,
        write,
        ...(chat === undefined ? {} : { chat }),
        ...this.#server(),
      },
      PASSWORD_WAIT_MS,
    );
    return answer.ok ? null : answer.reason;
  }

  /**
   * Shares a folder the person picked, without an agent's asking (`callerPid` asks the password, in the same dialog as
   * allowing a request): to read it, or also to change it.
   */
  async shareFolder(callerPid: number, path: string, write: boolean): Promise<string | null> {
    const answer = await guardRequest(
      this.#options.guardSocket,
      { op: "share-folder", pid: callerPid, path, write, ...this.#server() },
      PASSWORD_WAIT_MS,
    );
    return answer.ok ? null : answer.reason;
  }

  async denyFolder(id: string): Promise<string | null> {
    const answer = await guardRequest(this.#options.guardSocket, { op: "deny-folder", id });
    return answer.ok ? null : answer.reason;
  }

  /** Stops sharing a folder; unmounted at once. */
  async removeFolder(path: string): Promise<string | null> {
    const answer = await guardRequest(this.#options.guardSocket, { op: "remove-folder", path });
    return answer.ok ? null : answer.reason;
  }

  /** Hears every state change and what each session shows; returns what stops it. */
  watch(listener: (event: AgentEvent) => void): () => void {
    this.#watchers.add(listener);
    listener({ type: "state", state: this.#state, linked: this.linked });
    // A window shows the requests now: this agent's own notifications of them go.
    this.#closePopups("", new Set());
    return () => this.#watchers.delete(listener);
  }

  #tell(event: AgentEvent): void {
    for (const watcher of this.#watchers) watcher(event);
  }

  /** `inTerminal`: what a terminal is told beside it. */
  #notice(text: string, kind?: "request", inTerminal = ""): void {
    this.#tell(kind === undefined ? { type: "notice", text } : { type: "notice", text, kind });
    const tell = this.#options.tellTerminals ?? tellTerminals;
    void tell(`${text}${inTerminal}`);
  }

  /** The guard's requests and shared folders: watchers hear of a change, and the person of each new request. */
  #takeFolders(folders: Folders): void {
    if (JSON.stringify(folders) === JSON.stringify(this.#folders)) return;
    const shared = JSON.stringify(this.#folders.shared);
    this.#folders = folders;
    this.#tell({ type: "folders", folders });
    if (JSON.stringify(folders.shared) !== shared) this.#link?.sendState();
    for (const ask of folders.asks) {
      if (this.#asksTold.has(ask.id)) continue;
      this.#asksTold.add(ask.id);
      const how = ask.write ? "read and change" : "read";
      const who =
        ask.chat === undefined
          ? "An agent"
          : `The chat ${named(ask.chat, NAME_SHOWN)}${this.#onServer()}`;
      const why = ask.why === "" ? "" : `: ${ask.why}`;
      this.#notice(
        `${who} asks to ${how} ${ask.path}${why}. Allow or deny it in Agent access.`,
        "request",
      );
      this.#popup(
        `folder:${ask.id}`,
        `${ask.chat === undefined ? "An agent" : "A chat"} asks to ${how} a folder`,
        `${ask.chat === undefined ? "" : `\u201c${ask.chat}\u201d asks for `}${ask.path}${why}. Select to open Agent access. Allow asks for your password.`,
      );
    }
    const waiting = new Set(folders.asks.map((ask) => ask.id));
    for (const id of this.#asksTold) if (!waiting.has(id)) this.#asksTold.delete(id);
    this.#closePopups("folder:", new Set([...waiting].map((id) => `folder:${id}`)));
  }

  #setState(state: AccessState): void {
    this.#state = state;
    this.#link?.sendState();
    this.#tell({ type: "state", state, linked: this.linked });
  }

  #wentOff(): void {
    this.#sessionKey = null;
    this.#publicOfSession = null;
    // Every session ended with access: a run still open (its wrapper killed with it) ends here, before the link goes.
    this.#endRuns([...this.#running.keys()]);
    this.#reach = [];
    this.#setState({ on: false });
    this.#closeLink();
    // A new one, which carries no session, for a phone that may allow the next job.
    this.#connect();
  }

  #closeLink(): void {
    if (this.#retry !== null) clearTimeout(this.#retry);
    this.#retry = null;
    const link = this.#link;
    this.#link = null;
    link?.close();
    // Without the link nothing here hears that one of the server's requests was answered.
    this.#closePopups("job:", new Set());
  }

  /** Opens the link where it is kept (`#keepsLink`); a dropped one is opened again, waiting longer each time. */
  #connect(): void {
    const machine = this.#machine;
    const identity = this.#identity;
    if (this.#stopped || machine === null || identity === null || this.#link !== null) return;
    if (!this.#keepsLink) return;
    if (this.#retry !== null) clearTimeout(this.#retry);
    this.#retry = null;
    const link: MachineLink = new MachineLink({
      serverOrigin: machine.serverOrigin,
      machineId: machine.machineId,
      sign: (text) => sign(null, Buffer.from(text, "utf8"), identity).toString("base64url"),
      state: () => ({
        state: this.#state,
        reviewPending: this.#review.pending,
        ...(this.#state.on && this.#sessionKey !== null ? { sessionKey: this.#sessionKey } : {}),
        reach: this.#reach,
      }),
      openStream: (stream, threadId, handlers) =>
        guardOpen(this.#options.guardSocket, stream, this.#onlyByJob(threadId), {
          ...handlers,
          close: (reason) => {
            handlers.close(reason);
            // A run whose wrapper was killed with its session (cut off, Turn off) never says it ended: once its own
            // late end has had time to arrive, it ends here, without an exit code. Only the runs open now: a later
            // session may get the same stream number.
            const open = [...this.#running].filter(([, started]) => started.stream === stream);
            setTimeout(() => this.#endRuns(open.map(([run]) => run)), 2_000);
          },
        }),
      // Only the chats the person allowed may open sessions (PLAN §7f); the server checks the same list.
      grants: () => (this.#chats?.of(machine.serverOrigin) ?? []).map((grant) => grant.threadId),
      jobs: () =>
        this.#jobs?.map(({ threadId, until, sudoUntil, folders }) => ({
          threadId,
          until,
          sudoUntil,
          folders: folders.map(({ path, at, write }) => ({ path, at, write })),
        })) ?? null,
      phones: () => this.#phones,
      shared: () => this.#folders.shared,
      onPhone: (ask) => this.#phoneAsks(ask),
      onEndJob: (threadId) => void this.endJob(threadId),
      allowed: (threadId) => this.#mayReach(threadId),
      onAsk: (threadId, chat) => this.#chatAsked(threadId, chat),
      onAsks: (asks) => this.#takeAsks(asks),
      onOpen: (stream, threadId, chat) => {
        this.#sessionChats.delete(stream);
        // "A chat" is what a server sends for a chat it has no name for: nothing to name the session by.
        const name = threadId === null || chat === undefined ? "A chat" : chatName(chat);
        if (name === "A chat") return;
        this.#sessionChats.set(stream, name);
        if (this.#sessionChats.size > 500)
          this.#sessionChats.delete(this.#sessionChats.keys().next().value as number);
      },
      onOff: () => void this.off(),
      onClosed: (code, reason) => {
        if (this.#link !== link) return;
        this.#link = null;
        this.#options.log?.(`link closed: ${code} ${reason}`);
        this.#tell({ type: "state", state: this.#state, linked: false });
        if (!this.#keepsLink) return;
        this.#retry = setTimeout(() => {
          this.#retry = null;
          this.#connect();
        }, this.#retryMs);
        this.#retryMs = Math.min(this.#retryMs * 2, 30_000);
      },
      onAuthenticated: () => {
        this.#retryMs = 1_000;
        // Records made while no link was up (it dropped, or access went off before they ended), oldest first.
        const waiting = this.#unsent.splice(0);
        for (const [at, record] of waiting.entries()) {
          if (!link.sendRecord(record)) {
            this.#unsent.unshift(...waiting.slice(at));
            break;
          }
        }
      },
      ...(this.#options.socket === undefined ? {} : { socket: this.#options.socket }),
    });
    this.#link = link;
  }

  /** The chat, when its job alone lets it in: its sessions then end with the job. */
  #onlyByJob(threadId: string | null): string | undefined {
    const lasting = this.#chats?.allowed(this.#machine?.serverOrigin ?? "", threadId) ?? false;
    return lasting ? undefined : this.#jobOf(threadId)?.threadId;
  }

  #fromGuard(raw: unknown): void {
    const message = raw as { type?: string; state?: unknown; event?: unknown };
    if (message.type === "state") {
      const state = GuardStateBody.safeParse(message.state);
      if (!state.success) return;
      const review = { pending: state.data.reviewPending, changed: state.data.changed };
      const reviewChanged = review.pending !== this.#review.pending;
      this.#review = review;
      this.#takeFolders({
        asks: state.data.asks.map((ask) => {
          const chat = ask.stream === undefined ? undefined : this.#sessionChats.get(ask.stream);
          return chat === undefined ? ask : { ...ask, chat };
        }),
        shared: state.data.shared,
      });
      this.#takeJobs(state.data.jobs);
      this.#takePhones(state.data.phones);
      if (!state.data.on) this.#stopping = false;
      // On at the guard, but neither on here nor being turned on or off here: this agent restarted while access was on.
      // Nothing here shows or controls that access any more, so it goes off.
      if (state.data.on && !this.#state.on && this.#turningOn === 0 && !this.#stopping) {
        this.#stopping = true;
        this.#notice(
          "Agent access was still on when the agent on this computer started again. It is off now. Turn it on again if agents still need it.",
        );
        void guardRequest(this.#options.guardSocket, { op: "off" });
        return;
      }
      if (state.data.on) {
        if (this.#tally === null) {
          this.#tally = { runs: 0, shells: 0, sudo: false };
          // What access opens, for the app's panel: read once per turn-on.
          void (this.#options.readReach ?? readReach)().then((reach) => {
            if (this.#tally === null) return;
            this.#reach = reach;
            this.#link?.sendState();
          });
        }
        const sudoUntil = state.data.sudoUntil;
        if (sudoUntil !== null && sudoUntil !== this.#sudoTold) {
          this.#sudoTold = sudoUntil;
          this.#tally.sudo = true;
          this.#notice(
            `Agents can run commands as administrator (sudo) on this computer until ${clock(sudoUntil)}.`,
          );
        }
      } else if (this.#tally !== null) {
        // The guard's off state carries what changed: one summary per access.
        this.#notice(
          summaryText(this.#tally, state.data.removed, state.data.reviewPending),
          undefined,
          state.data.reviewPending ? " Then run omp-app-device acknowledge." : "",
        );
        this.#tally = null;
        this.#sudoTold = null;
      }
      // The guard turned off (its deadline, or a stop): the agent follows.
      if (!state.data.on && this.#state.on) this.#wentOff();
      else if (this.#state.on && state.data.on) {
        // The guard's own state is the truth: its deadline, its sessions, its sudo grant.
        this.#setState({
          on: true,
          until: state.data.until ?? this.#state.until,
          sessions: state.data.sessions,
          sudoUntil: state.data.sudoUntil,
        });
      } else if (reviewChanged) this.#setState(this.#state);
      return;
    }
    if (message.type === "folder-answer") {
      // The person answered a folder request: the chat whose session asked hears it through the server.
      const answered = FolderAnswer.safeParse(message);
      if (!answered.success) return;
      const { stream, path, answer, at, write, reason } = answered.data;
      this.#link?.sendAnswer({
        type: "folder-answer",
        stream,
        path,
        // Allowed but not mounted counts as not shared, with its reason.
        answer: answer === "refused" ? "no answer" : answer,
        ...(at === undefined ? {} : { at }),
        ...(write === undefined ? {} : { write }),
        ...(reason === undefined ? {} : { reason: reason.slice(0, 300) }),
      });
      return;
    }
    if (message.type !== "wrapper") return;
    const parsed = WrapperEvent.safeParse(message.event);
    if (!parsed.success) return;
    const event = parsed.data;
    const chat = this.#sessionChats.get(event.stream);
    this.#tell(chat === undefined ? { type: "wrapper", event } : { type: "wrapper", event, chat });
    if (event.type === "start") {
      this.#startRecord(event);
      if (this.#tally !== null) {
        this.#tally.runs += 1;
        if (event.kind === "shell") this.#tally.shells += 1;
      }
      const tell = this.#options.tellTerminals ?? tellTerminals;
      void tell(
        `${brand.name} agent session on this computer${chat === undefined ? "" : ` (chat \u201c${chat}\u201d)`}: ${event.command.slice(0, 200)} (omp-app-device watch shows it)`,
      );
    }
    if (event.type === "end") this.#endRecord(event);
  }

  #guardGone(): void {
    // Without the guard nothing on this machine can be reached: off.
    if (this.#tally !== null) {
      this.#notice(summaryText(this.#tally, [], false));
      this.#tally = null;
      this.#sudoTold = null;
    }
    if (this.#state.on) this.#wentOff();
    // The guard restarted, or dropped this watch: watch it again (an access it still holds then goes off).
    if (!this.#stopped) setTimeout(() => void this.#watchAgain(), 2_000);
  }

  async #watchAgain(): Promise<void> {
    if (this.#stopped) return;
    try {
      await this.start();
    } catch {
      setTimeout(() => void this.#watchAgain(), 2_000);
    }
  }

  #startRecord(event: Extract<WrapperEvent, { type: "start" }>): void {
    const machine = this.#machine;
    if (machine === null) return;
    this.#seq += 1;
    void writeFile(join(this.#options.dataDir, "seq"), `${this.#seq}\n`, { mode: 0o600 });
    const record: Omit<AccessRecord, "signature"> = {
      machineId: machine.machineId,
      seq: this.#seq,
      stream: event.stream,
      kind: event.kind,
      command: event.command,
      folder: event.folder,
      startedAt: event.startedAt,
      endedAt: null,
      exitCode: null,
      sudo: this.#state.on && this.#state.sudoUntil !== null,
    };
    this.#running.set(event.run, record);
    this.#sendRecord(record);
  }

  #endRecord(event: Extract<WrapperEvent, { type: "end" }>): void {
    const started = this.#running.get(event.run);
    if (started === undefined) return;
    this.#running.delete(event.run);
    this.#sendRecord({ ...started, endedAt: event.endedAt, exitCode: event.exitCode });
  }

  /** Ends these runs if still open, as ended now with no exit code. */
  #endRuns(runs: readonly string[]): void {
    for (const run of runs) {
      const started = this.#running.get(run);
      if (started === undefined) continue;
      this.#running.delete(run);
      this.#sendRecord({ ...started, endedAt: new Date().toISOString(), exitCode: null });
    }
  }

  #sendRecord(record: Omit<AccessRecord, "signature">): void {
    const identity = this.#identity;
    if (identity === null) return;
    const signature = sign(
      null,
      Buffer.from(accessRecordSigningText(record), "utf8"),
      identity,
    ).toString("base64url");
    const signed = { ...record, signature };
    if (this.#link?.sendRecord(signed) === true) return;
    // No link now: kept until the next one, the oldest dropped past 500 (the machine's own log keeps them all).
    this.#unsent.push(signed);
    if (this.#unsent.length > 500) this.#unsent.shift();
  }

  /** Signed records waiting for a link, oldest first. */
  readonly #unsent: AccessRecord[] = [];
}

/** A key pair for one turn-on, made by `ssh-keygen` in an owner-only folder that is removed at once. */
async function newSessionKey(
  runtimeDir: string,
): Promise<{ publicKey: string; privateKey: string }> {
  const folder = await mkdtemp(join(runtimeDir, "key-"));
  try {
    await chmod(folder, 0o700);
    const path = join(folder, "key");
    const made = await Bun.spawn(
      ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "", "-f", path],
      {
        stdout: "ignore",
        stderr: "ignore",
      },
    ).exited;
    if (made !== 0) throw new Error("ssh-keygen failed");
    return {
      publicKey: (await readFile(`${path}.pub`, "utf8")).trim().split(" ").slice(0, 2).join(" "),
      privateKey: await readFile(path, "utf8"),
    };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
