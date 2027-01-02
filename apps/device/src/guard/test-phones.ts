/** For the tests of phones: a guard whose sessions and mounts are only noted, a person, and a phone with its key. */
import { afterEach, expect } from "bun:test";
import { createHash, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type PhoneAllowance,
  phoneAddProof,
  phoneAllowText,
  type Sha256,
} from "@omp-app/contracts";
import { Guard, type GuardAction, type JobRequest, type PhoneRequest } from "./guard";
import { SharedFolders } from "./shared";

const sha256: Sha256 = (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest());
export const PUBLIC_KEY = `ssh-ed25519 ${"A".repeat(68)}`;
export const PHONE = { id: "p".repeat(22), name: "Ada's iPhone" };
export const MINUTE = 60_000;

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** What a test does in the middle of a step of the guard. */
export interface Hooks {
  stopAll?: () => Promise<unknown>;
  reset?: () => Promise<unknown>;
  problem?: () => Promise<unknown>;
  verify?: (action: GuardAction) => Promise<unknown>;
  unlocked?: () => Promise<unknown>;
}

/** A guard, and a person whose password, screen and clock the test holds. */
export async function setUp() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "omp-phones-")));
  stops.push(() => rm(dir, { recursive: true, force: true }));
  const home = join(dir, "home");
  for (const each of ["projects/app", "notes", "taxes", ".ssh"])
    await mkdir(join(home, each), { recursive: true });
  const person = { password: true, unlocked: true, now: Date.parse("2027-01-02T10:00:00Z") };
  const hooks: Hooks = {};
  const asked: { action: GuardAction; message: string }[] = [];
  const logged: string[] = [];
  const mounted = new Set<string>();
  const start = async (unlocked: (() => Promise<boolean>) | undefined) => {
    const guard = new Guard({
      runDir: join(dir, "run"),
      stateDir: join(dir, "state"),
      account: "omp-agent",
      hostKey: join(dir, "host"),
      wrapper: "wrapper",
      sftpServer: "sftp",
      launcher: {
        start: () => {
          throw new Error("no session in this test");
        },
        stopAll: async () => void (await hooks.stopAll?.()),
        endRoot: async () => 0,
      },
      verify: async (_pid, action, message) => {
        asked.push({ action, message });
        await hooks.verify?.(action);
        return person.password;
      },
      maxOnMs: 480 * MINUTE,
      log: (line) => logged.push(line),
      watchPaths: [join(dir, "watched")],
      agentAccount: {
        problem: async () => {
          await hooks.problem?.();
          return null;
        },
        reset: async () => {
          await hooks.reset?.();
          return [];
        },
      },
      sudo: { grant: async () => null, revoke: async () => undefined },
      now: () => person.now,
      folders: {
        shared: new SharedFolders(join(dir, "state", "shared.json")),
        person: { home, uid: process.getuid?.() ?? 0 },
        root: join(dir, "run", "shared"),
        mounter: {
          mount: async (_source, target) => {
            mounted.add(target);
            return null;
          },
          unmount: async (target) => {
            mounted.delete(target);
          },
          mounted: async () => [...mounted],
        },
      },
      ...(unlocked === undefined ? {} : { unlocked }),
    });
    await guard.start();
    stops.push(() => guard.stop());
    return guard;
  };
  const guard = await start(async () => {
    await hooks.unlocked?.();
    return person.unlocked;
  });
  return { dir, home, person, hooks, asked, logged, guard, start };
}
export type Setting = Awaited<ReturnType<typeof setUp>>;

/** A phone's key pair, made as it reads a code. */
export function phoneKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { key: publicKey.export({ format: "jwk" }).x as string, privateKey };
}

/** What a phone sends that read the code with this secret. */
export const addAsk = async (
  secret: string,
  key: string,
  { id, name } = PHONE,
): Promise<PhoneRequest> => ({
  ask: {
    op: "add",
    phone: id,
    name,
    key,
    proof: await phoneAddProof(sha256, secret, { id, name, key }),
  },
  publicKey: PUBLIC_KEY,
});

export async function shownCode({ guard }: Pick<Setting, "guard">): Promise<string> {
  const shown = await guard.showCode(process.pid, "server.example");
  if ("problem" in shown) throw new Error(shown.problem);
  return shown.secret;
}

/** The phone scans the code that the computer shows, and adds itself: the key it signs with from then on. */
export async function added(setting: Pick<Setting, "guard">, phone = PHONE): Promise<KeyObject> {
  const { key, privateKey } = phoneKey();
  const { problem } = await setting.guard.phone(await addAsk(await shownCode(setting), key, phone));
  expect(problem).toBeNull();
  return privateKey;
}

export const number = async (
  { guard }: Pick<Setting, "guard">,
  phone = PHONE.id,
): Promise<string> => {
  const answer = await guard.phone({ ask: { op: "number", phone }, publicKey: PUBLIC_KEY });
  if (answer.number === undefined) throw new Error(answer.problem ?? "no number");
  return answer.number;
};

/** An hour for a chat, unless `parts` say otherwise, as the phone's person signed it. */
export async function allowance(
  setting: Pick<Setting, "guard">,
  key: KeyObject,
  parts: Partial<PhoneAllowance> = {},
) {
  const signed: PhoneAllowance = {
    phone: PHONE.id,
    number: parts.number ?? (await number(setting)),
    threadId: "t-1",
    chat: "Fix the build",
    minutes: 60,
    folders: [],
    shared: [],
    ...parts,
  };
  const signature = sign(null, Buffer.from(phoneAllowText(signed)), key).toString("base64url");
  return { ...signed, signature };
}

/** What the phone's person allows; `sent` is what arrives in its place, when a test changes it on the way. */
export async function allow(
  setting: Pick<Setting, "guard">,
  key: KeyObject,
  parts: Partial<PhoneAllowance> = {},
  sent: Partial<PhoneAllowance> = {},
): Promise<string | null> {
  const signed = { ...(await allowance(setting, key, parts)), ...sent };
  const { problem } = await setting.guard.phone({
    ask: {
      op: "allow",
      ...signed,
      folders: [...signed.folders],
      shared: [...signed.shared],
    },
    publicKey: PUBLIC_KEY,
    server: "server.example",
  });
  return problem;
}

/** A chat's job, allowed with the password at the computer. */
export const job = (
  { guard }: Pick<Setting, "guard">,
  parts: Partial<JobRequest> = {},
): Promise<string | null> =>
  guard.job({
    pid: process.pid,
    publicKey: PUBLIC_KEY,
    thread: "t-1",
    chat: "At the computer",
    minutes: 60,
    folders: [],
    sudoMinutes: null,
    others: [],
    ...parts,
  });
