/** A phone that allows a chat's job in place of the password (`phones.ts`): what it can do, and what nobody can. */
import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type PhoneAllowance,
  phoneAddProof,
  phoneAllowProof,
  type Sha256,
} from "@omp-app/contracts";
import { guardRequest } from "../agent/guard-client";
import { Guard, type GuardAction } from "./guard";
import { SharedFolders } from "./shared";

const sha256: Sha256 = (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest());
const PUBLIC_KEY = `ssh-ed25519 ${"A".repeat(68)}`;
const PHONE = { id: "p".repeat(22), name: "Ada's iPhone" };
const MINUTE = 60_000;

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** A guard whose sessions and mounts are only noted, and a person whose password, screen and clock the test holds. */
async function setUp() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "omp-phones-")));
  stops.push(() => rm(dir, { recursive: true, force: true }));
  const home = join(dir, "home");
  for (const each of ["projects/app", "notes", ".ssh"])
    await mkdir(join(home, each), { recursive: true });
  const person = { password: true, unlocked: true, now: Date.parse("2027-01-02T10:00:00Z") };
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
        stopAll: async () => undefined,
        endRoot: async () => 0,
      },
      verify: async (_pid, action, message) => {
        asked.push({ action, message });
        return person.password;
      },
      maxOnMs: 480 * MINUTE,
      log: (line) => logged.push(line),
      watchPaths: [],
      agentAccount: { problem: async () => null, reset: async () => [] },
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
  const guard = await start(async () => person.unlocked);
  return { dir, home, person, asked, logged, guard, start };
}
type Setting = Awaited<ReturnType<typeof setUp>>;

/** The phone scans the code that the computer shows, and adds itself: the key it holds from then on. */
async function added({ guard }: Pick<Setting, "guard">, phone = PHONE): Promise<string> {
  const shown = await guard.showCode(process.pid, "server.example");
  if ("problem" in shown) throw new Error(shown.problem);
  const proof = await phoneAddProof(sha256, shown.key, phone);
  const { problem } = await guard.phone({
    ask: { op: "add", phone: phone.id, name: phone.name, proof },
    publicKey: PUBLIC_KEY,
  });
  expect(problem).toBeNull();
  return shown.key;
}

const number = async ({ guard }: Pick<Setting, "guard">, phone = PHONE.id): Promise<string> => {
  const answer = await guard.phone({ ask: { op: "number", phone }, publicKey: PUBLIC_KEY });
  if (answer.number === undefined) throw new Error(answer.problem ?? "no number");
  return answer.number;
};

/** What the phone's person allows; `sent` is what arrives in its place, when a test changes it on the way. */
async function allow(
  setting: Pick<Setting, "guard">,
  key: string,
  parts: Partial<PhoneAllowance> = {},
  sent: Partial<PhoneAllowance> = {},
): Promise<string | null> {
  const allowance: PhoneAllowance = {
    phone: PHONE.id,
    number: parts.number ?? (await number(setting)),
    threadId: "t-1",
    chat: "Fix the build",
    minutes: 60,
    folders: [],
    ...parts,
  };
  const proof = await phoneAllowProof(sha256, key, allowance);
  const { problem } = await setting.guard.phone({
    ask: {
      op: "allow",
      proof,
      ...allowance,
      ...sent,
      folders: [...(sent.folders ?? allowance.folders)],
    },
    publicKey: PUBLIC_KEY,
    server: "server.example",
  });
  return problem;
}

test("a phone is added once with the password, and then allows a chat's job without it: access, time and folders", async () => {
  const setting = await setUp();
  const { guard, asked, logged, home } = setting;
  const key = await added(setting);
  expect(asked.map(({ action }) => action)).toEqual(["phone"]);
  expect(asked[0]?.message).toContain("server.example");
  expect(asked[0]?.message).toContain("never allow sudo");
  expect(guard.state().phones).toEqual([{ ...PHONE, addedAt: "2027-01-02T10:00:00.000Z" }]);

  expect(
    await allow(setting, key, {
      folders: [
        { path: "~/projects/app", write: true },
        { path: join(home, "notes"), write: false },
      ],
    }),
  ).toBeNull();
  const { on, until, jobs, sudoUntil } = guard.state();
  expect({ on, until, sudoUntil }).toEqual({
    on: true,
    until: "2027-01-02T11:00:00.000Z",
    sudoUntil: null,
  });
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    thread: "t-1",
    chat: "Fix the build",
    server: "server.example",
    phone: PHONE.name,
    folders: [
      { path: join(home, "projects/app"), write: true },
      { path: join(home, "notes"), write: false },
    ],
  });
  // The password was asked for the phone only.
  expect(asked).toHaveLength(1);
  expect(
    logged.some((line) => line.includes('"type":"job"') && line.includes("Ada's iPhone")),
  ).toBe(true);
});

test("nothing of a phone's key is told, and only root reads its file; the phone is still there after the guard's next start", async () => {
  const setting = await setUp();
  const key = await added(setting);
  const file = join(setting.dir, "state", "phones.json");
  expect(JSON.stringify(setting.guard.state())).not.toContain(key);
  expect(setting.logged.join("\n")).not.toContain(key);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(await readFile(file, "utf8")).toContain(key);
  await setting.guard.stop();
  const next = await setting.start(async () => true);
  expect(next.state().phones.map(({ id }) => id)).toEqual([PHONE.id]);
  expect(await allow({ guard: next }, key)).toBeNull();
});

test("no password, no code; a code works once, for five minutes, and only for who has scanned it", async () => {
  const setting = await setUp();
  const { guard, person } = setting;
  const add = async (key: string, phone = PHONE) =>
    (
      await guard.phone({
        ask: {
          op: "add",
          phone: phone.id,
          name: phone.name,
          proof: await phoneAddProof(sha256, key, phone),
        },
        publicKey: PUBLIC_KEY,
      })
    ).problem;
  const shown = async (): Promise<string> => {
    const code = await guard.showCode(process.pid);
    if ("problem" in code) throw new Error(code.problem);
    return code.key;
  };
  person.password = false;
  expect(await guard.showCode(process.pid)).toEqual({ problem: "the password was not given" });
  expect(await add("k".repeat(43))).toContain("expired");
  person.password = true;
  const first = await shown();
  expect(await add("k".repeat(43))).toContain("not the code");
  // A new code ends the one before it.
  const second = await shown();
  expect(await add(first)).toContain("not the code");
  expect(await add(second)).toBeNull();
  // The same message again, as after a lost answer.
  expect(await add(second)).toBeNull();
  expect(await add(second, { id: "q".repeat(22), name: "Another" })).toContain("expired");
  const late = await shown();
  person.now += 5 * MINUTE;
  expect(await add(late, { id: "q".repeat(22), name: "Another" })).toContain("expired");
  expect(guard.state().phones.map(({ name }) => name)).toEqual([PHONE.name]);
});

test("whatever is changed on the way is refused: the chat, its name, the time, a folder, its use, the phone, the key", async () => {
  const setting = await setUp();
  const key = await added(setting);
  const folders = [{ path: "~/projects/app", write: false }];
  const changes: readonly Partial<PhoneAllowance>[] = [
    { threadId: "t-2" },
    { chat: "Another chat" },
    { minutes: 480 },
    { folders: [{ path: "~/notes", write: false }] },
    { folders: [{ path: "~/projects/app", write: true }] },
    { folders: [] },
  ];
  for (const sent of changes)
    expect(await allow(setting, key, { folders }, sent)).toContain(
      "signature of this device is not right",
    );
  expect(await allow(setting, "k".repeat(43))).toContain("signature of this device is not right");
  expect(await allow(setting, key, {}, { phone: "q".repeat(22) })).toContain("was removed");
  expect(setting.guard.state().on).toBe(false);
  expect(setting.logged.filter((line) => line.includes("phone-refused"))).toHaveLength(
    changes.length + 2,
  );
});

test("an allowance counts once, for two minutes, with a number of the phone's own", async () => {
  const setting = await setUp();
  const key = await added(setting);
  const other = { id: "q".repeat(22), name: "iPad" };
  const otherKey = await added(setting, other);
  const once = await number(setting);
  expect(await allow(setting, key, { number: once })).toBeNull();
  await setting.guard.endJob("t-1");
  expect(await allow(setting, key, { number: once })).toContain(
    "took too long, or it was sent twice",
  );
  // One that was refused is used up too.
  const spoiled = await number(setting);
  expect(await allow(setting, key, { number: spoiled }, { minutes: 90 })).toContain("signature");
  expect(await allow(setting, key, { number: spoiled })).toContain("sent twice");
  const late = await number(setting);
  setting.person.now += 2 * MINUTE;
  expect(await allow(setting, key, { number: late })).toContain("took too long");
  expect(
    await allow(setting, otherKey, { phone: other.id, number: await number(setting) }),
  ).toContain("took too long");
  expect(await allow(setting, key, { number: "n".repeat(43) })).toContain("took too long");
  expect(setting.guard.state().on).toBe(false);
});

test("nothing while the screen is locked, and nothing where the guard cannot tell", async () => {
  const setting = await setUp();
  const key = await added(setting);
  setting.person.unlocked = false;
  expect(await allow(setting, key)).toContain("screen is locked");
  setting.person.unlocked = true;
  expect(await allow(setting, key)).toBeNull();
  await setting.guard.stop();
  const blind = await setting.start(undefined);
  expect(await allow({ guard: blind }, key)).toContain("screen is locked");
});

test("nothing while sudo is allowed, by whoever: all chats work as one account", async () => {
  const setting = await setUp();
  const { guard } = setting;
  const key = await added(setting);
  const withSudo = (thread: string) =>
    guard.job({
      pid: process.pid,
      publicKey: PUBLIC_KEY,
      thread,
      chat: "With sudo",
      minutes: 60,
      folders: [],
      sudoMinutes: 30,
      others: [],
    });
  expect(await withSudo("t-9")).toBeNull();
  expect(await allow(setting, key)).toContain("sudo is allowed there now");
  await guard.off();
  expect(await allow(setting, key)).toContain("must be reviewed first");
  await guard.acknowledge(process.pid);
  // Its own sudo too: more time for the job would be more time beside it.
  expect(await withSudo("t-1")).toBeNull();
  expect(await allow(setting, key)).toContain("sudo is allowed there now");
});

test("a folder that leads elsewhere than its name says is allowed only at the computer; a secret one nowhere", async () => {
  const setting = await setUp();
  const { guard, home } = setting;
  const key = await added(setting);
  await symlink(join(home, "projects/app"), join(home, "look"));
  const folder = (path: string) => ({ folders: [{ path, write: false }] });
  expect(await allow(setting, key, folder("~/look"))).toBe(
    "~/look leads to ~/projects/app. Allow this request at the computer",
  );
  expect(await allow(setting, key, folder(join(home, "look")))).toContain("leads to");
  expect(await allow(setting, key, folder("~/.ssh"))).toContain("secrets");
  expect(guard.state().on).toBe(false);
  expect(await allow(setting, key, folder("~/projects/app/"))).toBeNull();
});

test("a phone that is removed allows nothing more, also with a number it has", async () => {
  const setting = await setUp();
  const { guard } = setting;
  const key = await added(setting);
  const held = await number(setting);
  const remove = () =>
    guard.phone({ ask: { op: "remove", phone: PHONE.id }, publicKey: PUBLIC_KEY });
  expect(await remove()).toEqual({ problem: null });
  expect(await remove()).toEqual({ problem: null });
  expect(guard.state().phones).toEqual([]);
  expect(await allow(setting, key, { number: held })).toContain("was removed");
  expect(
    (await guard.phone({ ask: { op: "number", phone: PHONE.id }, publicKey: PUBLIC_KEY })).problem,
  ).toContain("was removed");
});

test("at most five phones, and a file that cannot be read holds none", async () => {
  const setting = await setUp();
  for (let each = 0; each < 5; each += 1)
    await added(setting, { id: String(each).repeat(22), name: `Phone ${each}` });
  await expect(added(setting, PHONE)).rejects.toThrow();
  // One of them again is no sixth.
  await added(setting, { id: "3".repeat(22), name: "Phone 3" });
  expect(setting.guard.state().phones).toHaveLength(5);
  await setting.guard.stop();
  await writeFile(join(setting.dir, "state", "phones.json"), "{");
  expect((await setting.start(async () => true)).state().phones).toEqual([]);
});

test("over the control socket: the code's key after the password, the number, and the computer's own words when it says no", async () => {
  const setting = await setUp();
  const socket = setting.guard.controlSocket;
  const shown = await guardRequest(socket, { op: "show-code", pid: process.pid });
  if (!shown.ok) throw new Error(shown.reason);
  const { key } = shown.body as { key: string };
  const ask = async (each: object) => {
    const answer = await guardRequest(socket, { op: "phone", ask: each, publicKey: PUBLIC_KEY });
    if (!answer.ok) return answer.reason;
    const { state, ...rest } = answer.body as {
      state: { on: boolean };
      problem: string | null;
      number?: string;
    };
    return { ...rest, on: state.on };
  };
  const proof = await phoneAddProof(sha256, key, PHONE);
  expect(await ask({ op: "add", phone: PHONE.id, name: PHONE.name, proof })).toEqual({
    problem: null,
    on: false,
  });
  expect(await ask({ op: "number", phone: "q".repeat(22) })).toEqual({
    problem: "this device was removed on the computer. Add it again there",
    on: false,
  });
  // Sudo cannot even be said.
  const numbered = (await ask({ op: "number", phone: PHONE.id })) as { number: string };
  const allowance = {
    phone: PHONE.id,
    number: numbered.number,
    threadId: "t-1",
    chat: "x",
    minutes: 5,
    folders: [],
  };
  const signed = { ...allowance, proof: await phoneAllowProof(sha256, key, allowance) };
  expect(await ask({ op: "allow", ...signed, sudoMinutes: 5 })).toBe("not a request");
  expect(await ask({ op: "allow", ...signed })).toEqual({ problem: null, on: true });
  setting.person.password = false;
  expect(await guardRequest(socket, { op: "show-code", pid: process.pid })).toEqual({
    ok: false,
    reason: "the password was not given",
  });
});
