/**
 * Agent access to a machine (#20): while its switch is on, an enrolled machine keeps a link open to the server, and the
 * agents reach it with `ssh <alias>` through that link (`ProxyCommand omp-app device-ssh <alias>`). The machine opens
 * the link; the server can never turn access on. Turning on, extending it and granting sudo happen only on the machine,
 * in a window whose content ships with the desktop app or with its `omp-app-device` command, after the system's own
 * password dialog; a phone that the person added there can allow a chat's job without sudo. Pages and the server can
 * only list machines, see what ran, and turn a machine off.
 *
 * Three parts:
 * - **Enrollment** (`DEVICE_ACCESS_PATHS.enroll`): the machine, given a one-time pairing code typed on it, sends its alias,
 *   its identity key and its sshd host key. It keeps the server's https address (the certificate is checked by TLS as
 *   any, not pinned); the server pins its keys.
 * - **The access link** (`DEVICE_ACCESS_PATHS.link`, WebSocket, `AccessFrame`): a challenge the machine signs, then
 *   streams. The server sends only `challenge`, `open`, `ask`, `data`, `ack`, `close`, `ping`, `off`, `end-job` and
 *   `phone`: no frame of its own turns access on, extends it or grants sudo. `phone` carries what a phone of the person
 *   signed (`access-phone.ts`), which only the machine's guard can check.
 * - **The port** (`A0.deviceAccess`): what pages see. Command lines, results and times only: the live terminal stays on
 *   the machine.
 */
import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort } from "../../core/envelope";
import {
  AccessPhone,
  PHONES_MAX,
  PhoneId,
  PhoneName,
  PhoneSignature,
  PhoneText,
} from "./access-phone";

/**
 * A machine's alias, as the agents type it (`ssh laptop`) and the server writes it into its ssh config: lowercase
 * letters, digits and dashes, starting with a letter. Nothing an ssh config reads as a pattern or an option (`*`, `?`,
 * `!`, spaces) can be in it.
 */
export const AccessAlias = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,30}$/)
  .refine((alias) => !RESERVED_ALIASES.has(alias), "a reserved name");
export type AccessAlias = z.infer<typeof AccessAlias>;
/** Names that already mean something to ssh or to a person reading the config. */
const RESERVED_ALIASES = new Set(["localhost", "host", "match", "all", "local", "server"]);

/** A machine's id, given by the server at enrollment. */
export const AccessMachineId = z.string().regex(/^am_[A-Za-z0-9_-]{22}$/);
export type AccessMachineId = z.infer<typeof AccessMachineId>;

/** An Ed25519 public key, 32 bytes in base64url (43 characters). */
export const Ed25519PublicKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** An Ed25519 signature, 64 bytes in base64url (86 characters). */
export const Ed25519Signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
/** An OpenSSH public key line for an Ed25519 key: `ssh-ed25519 <base64>`, no comment. */
export const SshPublicKey = z.string().regex(/^ssh-ed25519 [A-Za-z0-9+/]{68}$/);

/** Limits every party checks; a frame over them closes the link. */
export const ACCESS_LIMITS = {
  /** Bytes of one `data` frame, before base64. */
  frameBytes: 64 * 1024,
  /** Bytes a side may send on one stream before the other side's `ack`. */
  streamWindow: 256 * 1024,
  /** Streams open at once on one machine. */
  streams: 8,
  /** Characters of a record's command line; longer ones are cut and marked. */
  command: 4_000,
  /** Characters of a record's folder. */
  folder: 1_000,
  /** Records one machine may send per minute; more close the link. */
  recordsPerMinute: 600,
  /** The longest access turns on for at once, and each extension. */
  maxOnMs: 2 * 3_600_000,
  extendMs: 3_600_000,
} as const;

/** What the machine's switch is now, as the machine says. */
export const AccessState = z.discriminatedUnion("on", [
  z.strictObject({ on: z.literal(false) }),
  z.strictObject({
    on: z.literal(true),
    /** ISO time access turns off by itself. */
    until: z.string(),
    /** Sessions open now. */
    sessions: z.number().int().min(0).max(ACCESS_LIMITS.streams),
    /** ISO time a sudo grant ends; null without one. */
    sudoUntil: z.string().nullable(),
  }),
]);
export type AccessState = z.infer<typeof AccessState>;

/** An enrolled machine, as pages list it. */
export const AccessMachine = z.strictObject({
  id: AccessMachineId,
  alias: AccessAlias,
  /** ISO time it enrolled. */
  enrolledAt: z.string(),
  /** ISO time its link last answered; null before its first link. */
  lastSeenAt: z.string().nullable(),
  /** Off unless its link is open now and says on. */
  state: AccessState,
  /** The machine refuses to turn on until the person reviews, on the machine, what changed during the last access. */
  reviewPending: z.boolean(),
  /** What the machine can reach while on, as it says (empty while off). */
  reach: z.array(z.string().max(120)).max(24),
});
export type AccessMachine = z.infer<typeof AccessMachine>;

/** What ran in a session: a command, an interactive shell, a file copy. */
export const AccessRecordKind = z.enum(["command", "shell", "sftp"]);

/**
 * One thing a session ran, as the machine signed it: the command line (the shell's start for an interactive one), when
 * it started and ended, its exit code, whether it used sudo. `seq` counts up from 1 on each machine, so a dropped or
 * replayed record shows. The chat is the one the server opened the stream for. Every string came from the machine: a
 * page shows it as text only.
 */
export const AccessRecord = z.strictObject({
  machineId: AccessMachineId,
  seq: z.number().int().min(1),
  stream: z.number().int().min(1),
  kind: AccessRecordKind,
  command: z.string().max(ACCESS_LIMITS.command),
  folder: z.string().max(ACCESS_LIMITS.folder),
  startedAt: z.string(),
  /** Null while it runs. */
  endedAt: z.string().nullable(),
  exitCode: z.number().int().nullable(),
  sudo: z.boolean(),
  signature: Ed25519Signature,
});
export type AccessRecord = z.infer<typeof AccessRecord>;

/** A record as pages see it: with the chat the server opened its stream for (null outside a chat). */
export const AccessActivity = z.strictObject({
  record: AccessRecord,
  threadId: z.string().nullable(),
  /** The machine's signature checked against its enrolled key. */
  verified: z.boolean(),
});
export type AccessActivity = z.infer<typeof AccessActivity>;

/**
 * The exact text a record's signature covers: a fixed prefix and every field but the signature, in a fixed order, as one
 * JSON array. The machine signs it with its identity key; the server checks it with the key it pinned at enrollment.
 */
export function accessRecordSigningText(record: Omit<AccessRecord, "signature">): string {
  return JSON.stringify([
    "omp-app-access-record-v1",
    record.machineId,
    record.seq,
    record.stream,
    record.kind,
    record.command,
    record.folder,
    record.startedAt,
    record.endedAt,
    record.exitCode,
    record.sudo,
  ]);
}

/** The exact text the machine signs to answer the link's challenge: the server's address pins which server asked. */
export function accessChallengeSigningText(
  machineId: AccessMachineId,
  nonce: string,
  serverOrigin: string,
): string {
  return JSON.stringify(["omp-app-access-link-v1", machineId, nonce, serverOrigin]);
}

/** A stream's bytes in a frame: base64, at most `ACCESS_LIMITS.frameBytes` before encoding. */
const StreamBytes = z
  .string()
  .regex(/^[A-Za-z0-9+/]*={0,2}$/)
  .max(Math.ceil(ACCESS_LIMITS.frameBytes / 3) * 4);
const StreamId = z
  .number()
  .int()
  .min(1)
  .max(2 ** 31 - 1);

/**
 * What a side of the link may say besides the frames every release knows. Frames are strict, so a side sends a new one
 * only to a side that said it knows it: the machine in the link's address (`accessLinkPath`), which older servers do not
 * read, and the server in its challenge, only to such a machine.
 */
export const ACCESS_KNOWS_JOBS = "jobs";
/** The link's path as a machine that knows jobs asks for it. */
export const accessLinkPath = (path: string): string => `${path}?knows=${ACCESS_KNOWS_JOBS}`;

/**
 * A job that runs on the machine: one chat's access for a time, with its folders and maybe sudo, allowed with one
 * password there. The machine's guard holds it and ends it.
 */
export const AccessJob = z.strictObject({
  threadId: z.string().min(1).max(200),
  /** ISO time it ends by itself. */
  until: z.iso.datetime(),
  /** ISO time its sudo ends; null without sudo. */
  sudoUntil: z.iso.datetime().nullable(),
  /** Its folders on the machine, and where the chat reaches each. */
  folders: z
    .array(
      z.strictObject({
        path: z.string().max(4_096),
        at: z.string().max(4_096),
        write: z.boolean(),
      }),
    )
    .max(50),
});
export type AccessJob = z.infer<typeof AccessJob>;

/** The most one request may ask for; the machine's guard has the same limits and is the one that holds them. */
export const ACCESS_JOB_LIMITS = {
  minutes: 480,
  sudoMinutes: 30,
  folders: 6,
  why: 300,
} as const;

/** A folder a chat asks for: `~/…` in the home of the machine's person, or a full path. The machine checks it. */
export const AccessAskFolder = z.strictObject({
  path: z
    .string()
    .max(4_096)
    .regex(
      /^(?:~\/|\/)[^/]/,
      "A folder is a full path, or ~/… in the home of the computer's owner.",
    ),
  write: z.boolean(),
});
export type AccessAskFolder = z.infer<typeof AccessAskFolder>;

/** A folder on a machine, as its guard holds it: a full path. */
export const AccessHeldFolder = z.strictObject({ path: z.string().max(4_096), write: z.boolean() });
/** The most folders that are shared with agents until they are removed, as far as a machine says them. */
export const SHARED_FOLDERS_SAID = 50;

/**
 * What a phone signs for a chat: up to twice as many folders as a request has, with those the chat was given before and
 * keeps, and the folders that agents use there already, of other chats' jobs too.
 */
const PhoneWish = {
  folders: z.array(AccessAskFolder).max(ACCESS_JOB_LIMITS.folders * 2),
  shared: z.array(AccessHeldFolder).max(SHARED_FOLDERS_SAID * 2),
};

const JobWish = {
  minutes: z.number().int().min(1).max(ACCESS_JOB_LIMITS.minutes),
  folders: z.array(AccessAskFolder).max(ACCESS_JOB_LIMITS.folders),
  sudoMinutes: z.number().int().min(1).max(ACCESS_JOB_LIMITS.sudoMinutes).nullable(),
  /** One line of the chat's own. */
  why: z.string().trim().min(1).max(ACCESS_JOB_LIMITS.why),
};

/** What a chat asked for and nobody answered yet. It gives nothing: only the machine's guard does, with a password. */
export const AccessAsk = z.strictObject({
  id: z.string().min(1).max(64),
  machineId: AccessMachineId,
  /** The computer's name. */
  alias: AccessAlias,
  threadId: z.string().min(1).max(200),
  /** The chat's name when it asked. */
  chat: z.string().max(120),
  ...JobWish,
  /** ISO time. */
  askedAt: z.iso.datetime(),
  /** Its question in a Workbench thread: a page that shows that one can show the request in its place. */
  question: z
    .strictObject({ thread: z.string().min(1).max(200), ask: z.string().min(1).max(64) })
    .nullable(),
});
export type AccessAsk = z.infer<typeof AccessAsk>;

/**
 * The open requests, the jobs that run on the machines linked now, and the phones that each of those takes allowances
 * from: a machine that is not among them has no link now, or a guard of an earlier version.
 */
export const AccessWork = z.strictObject({
  asks: z.array(AccessAsk),
  jobs: z.array(
    AccessJob.extend({ machineId: AccessMachineId, chat: z.string().max(120) }).strict(),
  ),
  phones: z.array(
    z.strictObject({
      machineId: AccessMachineId,
      phones: z.array(AccessPhone).max(PHONES_MAX),
      /** The folders shared with agents there until they are removed: a phone shows them and signs them. */
      shared: z.array(AccessHeldFolder).max(SHARED_FOLDERS_SAID),
    }),
  ),
});
export type AccessWork = z.infer<typeof AccessWork>;

/** Where `omp-app access` posts what a chat asks, on the server's own computer. */
export const ACCESS_COMMAND_PATH = "/access/command";

/** What `omp-app access` asks. `scope`: the chat process it ran in, by its systemd scope; null outside one. */
const AccessScope = z
  .string()
  .regex(/^[0-9a-f-]{36}$/)
  .nullable();
export const AccessCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("ask"),
    scope: AccessScope,
    computer: z.string().max(40),
    ...JobWish,
    /** The Workbench thread that gets a question for the person. */
    thread: z.string().max(64).optional(),
  }),
  z.strictObject({
    action: z.literal("status"),
    scope: AccessScope,
    computer: z.string().max(40).optional(),
  }),
  z.strictObject({
    action: z.literal("done"),
    scope: AccessScope,
    computer: z.string().max(40).optional(),
  }),
  z.strictObject({
    action: z.literal("withdraw"),
    scope: AccessScope,
    computer: z.string().max(40),
  }),
]);
export type AccessCommand = z.infer<typeof AccessCommand>;

/** What the command prints and ends with: 3 when the person was asked and the answer comes later. */
export const AccessCommandAnswer = z.strictObject({
  said: z.string(),
  exit: z.union([z.literal(0), z.literal(3)]),
});
export type AccessCommandAnswer = z.infer<typeof AccessCommandAnswer>;

/** What a phone asks of a machine's guard, as the server passes it on. */
export const AccessPhoneAsk = z.discriminatedUnion("op", [
  /** It scanned the code that the machine shows, and adds itself with its public key. */
  z.strictObject({
    op: z.literal("add"),
    phone: PhoneId,
    name: PhoneName,
    key: PhoneText,
    proof: PhoneText,
  }),
  /** A number for one allowance. */
  z.strictObject({ op: z.literal("number"), phone: PhoneId }),
  /** The person allows a chat's request, with Face ID. */
  z.strictObject({
    op: z.literal("allow"),
    phone: PhoneId,
    number: PhoneText,
    threadId: z.string().min(1).max(200),
    chat: z.string().max(120),
    minutes: JobWish.minutes,
    ...PhoneWish,
    signature: PhoneSignature,
  }),
  /** It is not to be taken allowances from any more. */
  z.strictObject({ op: z.literal("remove"), phone: PhoneId }),
]);
export type AccessPhoneAsk = z.infer<typeof AccessPhoneAsk>;

/** A chat's request as its machine shows it. */
export const AccessAskShown = z.strictObject({
  id: z.string().min(1).max(64),
  threadId: z.string().min(1).max(200),
  chat: z.string().max(120),
  ...JobWish,
});
export type AccessAskShown = z.infer<typeof AccessAskShown>;
/** The most requests a machine is told of. */
export const ASKS_SHOWN = 20;

/** The frames the server sends the machine. None of its own turns access on, extends it or grants sudo. */
export const ServerAccessFrame = z.discriminatedUnion("type", [
  /** First, on every link: the machine signs `accessChallengeSigningText` with this nonce. */
  z.strictObject({
    type: z.literal("challenge"),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    /** What this server knows, sent only to a machine whose link said the same. */
    knows: z.array(z.literal(ACCESS_KNOWS_JOBS)).max(1).optional(),
  }),
  /**
   * Open a session stream for a chat (null: an `ssh` run outside the app's chats). `chat` is the chat's name, sent only
   * to a machine that keeps chat grants (its state carries `grants`).
   */
  z.strictObject({
    type: z.literal("open"),
    stream: StreamId,
    threadId: z.string().max(200).nullable(),
    chat: z.string().max(120).optional(),
  }),
  /**
   * A chat without a grant tried to reach the machine (no stream was opened): the machine asks its person whether to
   * allow it. Sent only to a machine that keeps chat grants.
   */
  z.strictObject({
    type: z.literal("ask"),
    threadId: z.string().min(1).max(200),
    chat: z.string().max(120),
  }),
  z.strictObject({ type: z.literal("data"), stream: StreamId, bytes: StreamBytes }),
  /** The receiver took this many more bytes of the stream: the sender may send that many more. */
  z.strictObject({ type: z.literal("ack"), stream: StreamId, bytes: z.number().int().min(1) }),
  z.strictObject({ type: z.literal("close"), stream: StreamId }),
  z.strictObject({ type: z.literal("ping"), n: z.number().int().min(0) }),
  /** Turn access off now: sessions end, the link closes. Any paired page may ask it. */
  z.strictObject({ type: z.literal("off") }),
  /** Ends a chat's job (the chat is done, or a page ended it). Only to a machine that knows jobs. */
  z.strictObject({ type: z.literal("end-job"), threadId: z.string().min(1).max(200) }),
  /** What a phone asks; the machine answers with the same `n`. Only to a machine that said its `phones`. */
  z.strictObject({
    type: z.literal("phone"),
    n: z.number().int().min(1),
    ask: AccessPhoneAsk,
  }),
  /**
   * The chats' requests that wait for the machine's person, all of them, with each link and on every change: while no
   * window of the desktop app is open there, the machine shows them in notifications of its own. They give nothing. Only
   * to a machine that said its `phones`.
   */
  z.strictObject({ type: z.literal("asks"), asks: z.array(AccessAskShown).max(ASKS_SHOWN) }),
]);
export type ServerAccessFrame = z.infer<typeof ServerAccessFrame>;

/** The frames the machine sends the server. */
export const MachineAccessFrame = z.discriminatedUnion("type", [
  /** The answer to `challenge`: the machine's id and its signature over `accessChallengeSigningText`. */
  z.strictObject({
    type: z.literal("auth"),
    machineId: AccessMachineId,
    signature: Ed25519Signature,
  }),
  /**
   * The switch's state, after `auth` and on every change. On turning on, `sessionKey` is the private half of a key the
   * machine made for this turn-on only (OpenSSH text): its sshd accepts that key until access turns off. The server keeps
   * it only in the user's runtime folder (in memory, never a disk) for its ssh, and removes it at off or when the link
   * ends. `reviewPending`: the machine refuses to turn on until the last access's changes are reviewed on it.
   */
  z.strictObject({
    type: z.literal("state"),
    state: AccessState,
    reviewPending: z.boolean(),
    sessionKey: z.string().max(1_000).optional(),
    /** What the machine can reach while on: networks per interface, summed up on the machine. */
    reach: z.array(z.string().max(120)).max(24).optional(),
    /**
     * The chats the machine's person allowed to reach it (chat ids). A machine that sends it keeps chat grants: the
     * server then opens streams only for these chats and asks the machine for the others.
     */
    grants: z.array(z.string().max(200)).max(500).optional(),
    /**
     * The jobs that run, sent to a server that knows them; `grants` then holds only the chats allowed until their
     * removal. To an older server a job's chat is one of `grants` while it runs.
     */
    jobs: z.array(AccessJob).max(50).optional(),
    /**
     * The phones its guard takes allowances from, sent like `jobs`; absent while its guard is of an earlier version. A
     * machine with one keeps its link open while access is off, so that the phone can reach it.
     */
    phones: z.array(AccessPhone).max(PHONES_MAX).optional(),
    /** The folders shared with agents until they are removed, sent with `phones`. */
    shared: z.array(AccessHeldFolder).max(SHARED_FOLDERS_SAID).optional(),
  }),
  /** The stream is open: its sshd runs. */
  z.strictObject({ type: z.literal("opened"), stream: StreamId }),
  /** The stream was not opened, and why (off, too many streams, a review pending). */
  z.strictObject({ type: z.literal("refused"), stream: StreamId, reason: z.string().max(200) }),
  z.strictObject({ type: z.literal("data"), stream: StreamId, bytes: StreamBytes }),
  z.strictObject({ type: z.literal("ack"), stream: StreamId, bytes: z.number().int().min(1) }),
  z.strictObject({ type: z.literal("close"), stream: StreamId }),
  z.strictObject({ type: z.literal("pong"), n: z.number().int().min(0) }),
  /** One thing a session ran, signed (`AccessRecord`). */
  z.strictObject({ type: z.literal("record"), record: AccessRecord }),
  /**
   * The machine is being removed from agent access (`omp-app-device remove`, or Remove in the app): the server forgets
   * it, as Remove in the panel does. Only on an authenticated link, so only the machine's own key can ask it.
   */
  z.strictObject({ type: z.literal("leave") }),
  /**
   * The machine's person turned a chat's request down (a grant shows in `state`'s `grants` instead): the server tells the
   * chat, so it neither waits nor tries again.
   */
  z.strictObject({ type: z.literal("chat-denied"), threadId: z.string().min(1).max(200) }),
  /**
   * The person answered a folder request an agent made from a session (`omp-app-device ask-folder`, which returns at
   * once): the server tells the chat whose stream it was. `at` is where the folder is reached, when allowed.
   */
  z.strictObject({
    type: z.literal("folder-answer"),
    stream: StreamId,
    path: z.string().max(4_096),
    answer: z.enum(["allowed", "denied", "no answer"]),
    at: z.string().max(4_096).optional(),
    write: z.boolean().optional(),
    reason: z.string().max(300).optional(),
  }),
  /** The guard's answer to a `phone` frame: why not, or null; and the number that was asked for. */
  z.strictObject({
    type: z.literal("phone-answer"),
    n: z.number().int().min(1),
    problem: z.string().max(300).nullable(),
    number: PhoneText.optional(),
  }),
]);
export type MachineAccessFrame = z.infer<typeof MachineAccessFrame>;

/** The routes a machine uses: enrollment (POST, JSON) and the access link (WebSocket). */
export const DEVICE_ACCESS_PATHS = {
  enroll: "/devices/access/enroll",
  link: "/devices/access/link",
} as const;

/**
 * Enrollment, sent by the machine with a one-time pairing code typed on it (Settings → Devices → a new code). The server
 * pins its identity key (signatures) and its sshd host key (the agents' ssh checks it).
 */
export const AccessEnroll = z.strictObject({
  code: z.string().min(1).max(20),
  alias: AccessAlias,
  identityKey: Ed25519PublicKey,
  hostKey: SshPublicKey,
});
export type AccessEnroll = z.infer<typeof AccessEnroll>;

export const AccessEnrolled = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("enrolled"), machineId: AccessMachineId }),
  z.strictObject({
    status: z.literal("refused"),
    reason: z.enum(["code", "alias-taken", "too-many"]),
  }),
]);
export type AccessEnrolled = z.infer<typeof AccessEnrolled>;

const MachineIdArgs = z.strictObject({ machineId: AccessMachineId });

/** Why the machine did not do what a phone asked, in its own words; null when it did. */
const PhoneAnswer = z.strictObject({ problem: z.string().max(300).nullable() });

/**
 * What pages see and may do: list, read what ran and what chats ask for, turn off, end a job, turn a request down, forget
 * a machine. Nothing here gives access by itself: what a phone signed is carried to the machine, whose guard checks it.
 */
export const DeviceAccessPort = definePort({
  name: "A0.deviceAccess",
  methods: {
    list: {
      args: z.strictObject({}),
      result: z.strictObject({ machines: z.array(AccessMachine) }),
    },
    /** The machine's records, newest first: `before` a `seq` to page back. */
    history: {
      args: z.strictObject({
        machineId: AccessMachineId,
        before: z.number().int().min(1).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      }),
      result: z.strictObject({ activity: z.array(AccessActivity) }),
    },
    /** Turns access off now (its sessions end). Any paired page may: off cannot widen access. */
    off: { args: MachineIdArgs, result: z.strictObject({ sent: z.boolean() }) },
    /** Forgets the machine: its keys stop working, its link closes, its history stays readable until removed with it. */
    remove: { args: MachineIdArgs, result: z.strictObject({ machines: z.array(AccessMachine) }) },
    /** The open requests and the running jobs. */
    work: { args: z.strictObject({}), result: AccessWork, capability: "host.access-jobs" },
    /** Turns a request down: its chat is told. Any paired page may, as it gives nothing. */
    deny: {
      args: z.strictObject({ id: z.string().min(1).max(64) }),
      result: AccessWork,
      capability: "host.access-jobs",
    },
    /** Ends a chat's job on a machine; `sent` is false when the machine has no link. Any paired page may. */
    endJob: {
      args: z.strictObject({
        machineId: AccessMachineId,
        threadId: z.string().min(1).max(200),
      }),
      result: z.strictObject({ sent: z.boolean() }),
      capability: "host.access-jobs",
    },
    /** This phone scanned the machine's code: it adds itself there, with its public key. */
    phoneAdd: {
      args: z.strictObject({
        machineId: AccessMachineId,
        phone: PhoneId,
        name: PhoneName,
        key: PhoneText,
        proof: PhoneText,
      }),
      result: PhoneAnswer,
      capability: "host.access-phone",
    },
    /** The machine's number for one allowance of this phone. */
    phoneNumber: {
      args: z.strictObject({ machineId: AccessMachineId, phone: PhoneId }),
      result: PhoneAnswer.extend({ number: PhoneText.nullable() }).strict(),
      capability: "host.access-phone",
    },
    /** Allows a request as the phone signed it. The chat and its name are the request's own. */
    phoneAllow: {
      args: z.strictObject({
        id: z.string().min(1).max(64),
        phone: PhoneId,
        number: PhoneText,
        minutes: JobWish.minutes,
        ...PhoneWish,
        signature: PhoneSignature,
      }),
      result: PhoneAnswer,
      capability: "host.access-phone",
    },
    /** The machine takes no more allowances from this phone. Any paired page may: it only takes away. */
    phoneRemove: {
      args: z.strictObject({ machineId: AccessMachineId, phone: PhoneId }),
      result: PhoneAnswer,
      capability: "host.access-phone",
    },
  },
  events: {
    changed: { payload: z.strictObject({ machines: z.array(AccessMachine) }) },
    activity: { payload: AccessActivity },
    workChanged: { payload: AccessWork, capability: "host.access-jobs" },
  },
});
export type DeviceAccessPort = typeof DeviceAccessPort;
export type DeviceAccessClient = PortClient<DeviceAccessPort>;
export type DeviceAccessHandlers<Context> = PortHandlers<DeviceAccessPort, Context>;
