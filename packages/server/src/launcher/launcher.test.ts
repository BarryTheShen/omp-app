import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { type AddressInfo, connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { brand } from "@omp-app/contracts/brand";
import { removeTree } from "../modules/A1/fs/remove-tree";
import {
  ATTACH_POLL_MS,
  ATTACH_WAIT_MS,
  clearInstance,
  instanceFile,
  launchAddress,
  ompSearchPath,
  PortTakenError,
  parseAccess,
  parseAgentWake,
  parseLauncherArgs,
  parseThreadHook,
  parseWatch,
  portIsFree,
  printsToJournal,
  readRunningInstance,
  recordInstance,
  startOrAttach,
} from "./launcher";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => removeTree(dir)));
});
async function tempFile(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "omp-app-launcher-"));
  dirs.push(dir);
  return join(dir, "state", "instance.json");
}

describe("omp-app access", () => {
  const ask = (...argv: string[]) => parseAccess(["ask", "laptop", ...argv]);

  test("reads a whole request: the time, each folder with its own --write, sudo, why and the thread", () => {
    expect(
      ask(
        ...["--for", "1h30m", "--folder", "~/app", "--write", "--folder", "/srv/data"],
        ...["--sudo", "10m", "--why", " fix the build ", "--thread", "mx1"],
      ),
    ).toEqual({
      action: "ask",
      computer: "laptop",
      minutes: 90,
      folders: [
        { path: "~/app", write: true },
        { path: "/srv/data", write: false },
      ],
      sudoMinutes: 10,
      why: "fix the build",
      thread: "mx1",
    });
    expect(parseAccess([])).toEqual({ action: "status" });
    expect(parseAccess(["done", "laptop"])).toEqual({ action: "done", computer: "laptop" });
  });

  test("a folder whose ~ the shell wrote out is the one in the home folder there", () => {
    const words = ["ask", "laptop", "--for", "1h", "--why", "x", "--folder"];
    for (const [folder, path] of [
      ["/home/server/app", "~/app"],
      ["/home/server2/app", "/home/server2/app"],
      ["~/app", "~/app"],
    ] as const)
      expect(parseAccess([...words, folder], "/home/server")).toMatchObject({
        folders: [{ path, write: false }],
      });
  });

  test("refuses, with what is wrong, what could not be allowed anyway", () => {
    expect(ask("--why", "x")).toContain("for how long");
    expect(ask("--for", "9h", "--why", "x")).toContain("8h at most");
    expect(ask("--for", "1h")).toContain("Say why");
    expect(ask("--for", "1h", "--why", "x", "--sudo", "1h")).toContain("30m at most");
    expect(ask("--for", "1h", "--why", "x", "--folder", "app")).toContain("full path");
    expect(ask("--write")).toContain("after the --folder");
    const seven = Array.from({ length: 7 }, (_, at) => ["--folder", `~/${at}`]).flat();
    expect(ask("--for", "1h", "--why", "x", ...seven)).toContain("At most 6 folders");
    expect(parseAccess(["withdraw"])).toContain("Use omp-app access");
  });
});

describe("omp-app thread", () => {
  test("reads the thread, a step by name or number, words and --close; refuses nothing to say or an unknown option", () => {
    expect(parseThreadHook(["mx1", "--step", "Release", "--close"])).toEqual({
      id: "mx1",
      step: "Release",
      close: true,
    });
    expect(parseThreadHook(["mx1", "--step", "3", "--text", "Built."])).toEqual({
      id: "mx1",
      step: 3,
      text: "Built.",
      close: false,
    });
    expect(parseThreadHook(["mx1", "--kind", "feature"])).toEqual({
      id: "mx1",
      kind: "feature",
      close: false,
    });
    // A chat whose own thread tool is older than names sorts and names a thread from its shell.
    expect(parseThreadHook(["mx1", "--kind", "bug", "--title", "Unsorted threads"])).toEqual({
      id: "mx1",
      kind: "bug",
      title: "Unsorted threads",
      close: false,
    });
    expect(parseThreadHook(["mx1", "--kind"])).toContain("--kind requires a value");
    expect(parseThreadHook(["mx1"])).toContain("Enter at least one of --step");
    expect(parseThreadHook(["--close"])).toContain("Enter the thread");
    expect(parseThreadHook(["mx1", "--done"])).toContain("not --done");
  });
});

describe("omp-app watch", () => {
  const shell = { folder: "/work", path: "/usr/bin" };
  const read = (...argv: string[]) => parseWatch(argv, shell);

  test("reads what to run and for what, with all that is after -- as the command", () => {
    expect(
      read("add", "cert", "--for", "the new one", "--every", "10m", "--", "sh", "-c", "a --keep"),
    ).toEqual({
      action: "add",
      name: "cert",
      about: "the new one",
      every: "10m",
      argv: ["sh", "-c", "a --keep"],
      ...shell,
      keep: false,
      replace: false,
    });
    expect(
      read(
        "add",
        "a",
        "--thread",
        "mx1",
        "--keep",
        "--replace",
        "--until",
        "+3d",
        "--for",
        "b",
        "--",
        "x",
      ),
    ).toMatchObject({ thread: "mx1", until: "+3d", keep: true, replace: true, argv: ["x"] });
    expect(read()).toEqual({ action: "list" });
    expect(read("list")).toEqual({ action: "list" });
    expect(read("stop", "cert")).toEqual({ action: "stop", name: "cert" });
  });

  test("says what is missing", () => {
    expect(read("add", "cert", "--for", "a")).toContain("Enter the command after --.");
    expect(read("add", "cert", "--for", "a", "--")).toContain("Enter the command after --.");
    expect(read("add", "cert", "--", "x")).toContain("Enter a purpose with --for");
    expect(read("add", "cert", "--for", "--", "x")).toContain("--for requires a value.");
    expect(read("add", "cert", "--often", "--", "x")).toContain("has no option --often");
    for (const wrong of [["add"], ["stop"], ["stop", "a", "b"], ["look", "a"], ["add", "--for"]])
      expect(read(...wrong)).toStartWith("Use omp-app watch add <name>");
  });
});

describe("omp-app agent wake", () => {
  test("reads the agent, who wakes it and its words, wherever --from stands; refuses what lacks one", () => {
    const woken = { agent: "scout", from: "watcher", text: "Disk 91 % full" };
    expect(parseAgentWake(["wake", "scout", "--from", "watcher", "Disk 91 % full"])).toEqual(woken);
    expect(parseAgentWake(["wake", "scout", "Disk", "91 %", "full", "--from", "watcher"])).toEqual(
      woken,
    );
    // What a program prints: read by the command itself.
    expect(parseAgentWake(["wake", "scout", "--from", "watcher", "-"])).toMatchObject({
      text: "-",
    });
    for (const lacks of [
      [],
      ["wake"],
      ["wake", "--from", "watcher", "Disk"],
      ["wake", "scout", "Disk"],
      ["wake", "scout", "--from"],
      ["wake", "scout", "--from", "watcher", " "],
      ["stop", "scout", "--from", "watcher", "Disk"],
    ])
      expect(parseAgentWake(lacks)).toContain("Use omp-app agent wake <agent> --from <name>");
  });
});

describe("parseLauncherArgs", () => {
  test("defaults to running in the current folder and opening the browser", () => {
    expect(parseLauncherArgs([])).toEqual({
      ok: true,
      args: {
        command: "run",
        folder: undefined,
        port: undefined,
        open: true,
        lines: undefined,
        ompArgs: [],
        removeDevice: undefined,
      },
    });
  });

  test("reads a folder, a port in both spellings, and --no-open", () => {
    expect(parseLauncherArgs(["/work/app", "--port", "4400", "--no-open"])).toEqual({
      ok: true,
      args: {
        command: "run",
        folder: "/work/app",
        port: 4400,
        open: false,
        lines: undefined,
        ompArgs: [],
        removeDevice: undefined,
      },
    });
    expect(parseLauncherArgs(["--port=0"])).toMatchObject({ ok: true, args: { port: 0 } });
  });

  test("rejects a bad port, an unknown option and a second folder with a plain message", () => {
    expect(parseLauncherArgs(["--port", "http"])).toEqual({
      ok: false,
      message: '--port requires a number from 0 to 65535, not "http".',
    });
    expect(parseLauncherArgs(["--port", "70000"])).toMatchObject({ ok: false });
    expect(parseLauncherArgs(["--port"])).toMatchObject({ ok: false });
    expect(parseLauncherArgs(["--open"])).toEqual({ ok: false, message: "Unknown option --open." });
    expect(parseLauncherArgs(["a", "b"])).toEqual({
      ok: false,
      message: "Enter only one folder.",
    });
  });

  test("help and version win over running", () => {
    expect(parseLauncherArgs(["--help"])).toMatchObject({ args: { command: "help" } });
    expect(parseLauncherArgs(["-v"])).toMatchObject({ args: { command: "version" } });
  });

  test("logs and debug-report are commands only as the first word, with --lines for logs", () => {
    expect(parseLauncherArgs(["logs"])).toMatchObject({ ok: true, args: { command: "logs" } });
    expect(parseLauncherArgs(["logs", "--lines", "250"])).toMatchObject({
      ok: true,
      args: { command: "logs", lines: 250 },
    });
    expect(parseLauncherArgs(["logs", "--lines=5"])).toMatchObject({ args: { lines: 5 } });
    expect(parseLauncherArgs(["debug-report"])).toMatchObject({
      ok: true,
      args: { command: "debug-report" },
    });
    // A folder that is really called logs is written ./logs, or comes after another argument.
    expect(parseLauncherArgs(["./logs"])).toMatchObject({
      args: { command: "run", folder: "./logs" },
    });
    expect(parseLauncherArgs(["--no-open", "logs"])).toMatchObject({
      args: { command: "run", folder: "logs" },
    });
    expect(parseLauncherArgs(["logs", "--lines", "many"])).toEqual({
      ok: false,
      message: '--lines requires a number above 0, not "many".',
    });
    expect(parseLauncherArgs(["logs", "--lines", "0"])).toMatchObject({ ok: false });
  });

  test("tui takes a folder and hands everything after -- to omp, which no other command takes", () => {
    expect(parseLauncherArgs(["tui"])).toMatchObject({
      ok: true,
      args: { command: "tui", folder: undefined, ompArgs: [] },
    });
    // omp's own options, flags and all, are omp's: the app reads none of them.
    expect(parseLauncherArgs(["tui", "/work/app", "--", "--resume", "abc", "--port", "1"])).toEqual(
      {
        ok: true,
        args: {
          command: "tui",
          folder: "/work/app",
          port: undefined,
          open: true,
          lines: undefined,
          ompArgs: ["--resume", "abc", "--port", "1"],
          removeDevice: undefined,
        },
      },
    );
    expect(parseLauncherArgs(["/work/app", "--", "--resume"])).toEqual({
      ok: false,
      message: "Only the tui command accepts omp's options after --.",
    });
    expect(parseLauncherArgs(["tui", "--port", "4400"])).toEqual({
      ok: false,
      message: "The tui command accepts a folder, then omp's own options after --.",
    });
    expect(parseLauncherArgs(["tui", "--no-open"])).toMatchObject({ ok: false });
    // A folder that is really called tui is written ./tui.
    expect(parseLauncherArgs(["./tui"])).toMatchObject({
      args: { command: "run", folder: "./tui" },
    });
  });

  test("pair takes nothing; devices lists, and devices remove names one device, nothing more", () => {
    expect(parseLauncherArgs(["pair"])).toMatchObject({ ok: true, args: { command: "pair" } });
    expect(parseLauncherArgs(["pair", "/work/app"])).toMatchObject({ ok: false });
    expect(parseLauncherArgs(["devices"])).toMatchObject({
      ok: true,
      args: { command: "devices", removeDevice: undefined },
    });
    expect(parseLauncherArgs(["devices", "remove", "iPhone · Home Screen app"])).toMatchObject({
      ok: true,
      args: { command: "devices", removeDevice: "iPhone · Home Screen app" },
    });
    expect(parseLauncherArgs(["devices", "remove"])).toMatchObject({ ok: false });
    expect(parseLauncherArgs(["devices", "remove", "a", "b"])).toMatchObject({ ok: false });
    expect(parseLauncherArgs(["devices", "--port", "4400"])).toMatchObject({ ok: false });
    // A folder that is really named devices or pair is opened with ./ in front, as for logs.
    expect(parseLauncherArgs(["./devices"])).toMatchObject({
      args: { command: "run", folder: "./devices" },
    });
  });

  test("maintenance names one action: hold needs minutes in range and a reason, resume and open need chat ids", () => {
    expect(parseLauncherArgs(["maintenance", "status"])).toMatchObject({
      ok: true,
      args: { command: "maintenance", maintenance: { action: "status" } },
    });
    expect(parseLauncherArgs(["maintenance", "hold", "30", "omp", "18.18.9"])).toMatchObject({
      ok: true,
      args: { maintenance: { action: "hold", minutes: 30, reason: "omp 18.18.9" } },
    });
    // Out of the hold's range, not whole minutes, or no reason: refused, so nothing is held for a time nobody asked.
    for (const bad of [
      ["hold", "0", "x"],
      ["hold", "241", "x"],
      ["hold", "1.5", "x"],
      ["hold", "ten", "x"],
      ["hold", "30"],
    ]) {
      expect(parseLauncherArgs(["maintenance", ...bad])).toMatchObject({ ok: false });
    }
    const chat = "01a1c6f0-1111-7000-8000-000000000001";
    expect(parseLauncherArgs(["maintenance", "resume", chat])).toMatchObject({
      ok: true,
      args: { maintenance: { action: "resume", threadIds: [chat] } },
    });
    // Resume names its chats: a bare resume would also resume chats paused on purpose before an update.
    expect(parseLauncherArgs(["maintenance", "resume"])).toMatchObject({ ok: false });
    expect(parseLauncherArgs(["maintenance", "open", chat, "provisional-1"])).toMatchObject({
      ok: true,
      args: { maintenance: { action: "open", threadIds: [chat, "provisional-1"] } },
    });
    // Open names its chats, each a real id: there is nothing to open without one.
    expect(parseLauncherArgs(["maintenance", "open"])).toMatchObject({ ok: false });
    expect(parseLauncherArgs(["maintenance", "open", chat, ""])).toMatchObject({ ok: false });
    expect(parseLauncherArgs(["maintenance"])).toMatchObject({ ok: false });
    expect(parseLauncherArgs(["maintenance", "status", "extra"])).toMatchObject({ ok: false });
    expect(parseLauncherArgs(["maintenance", "pause", "--port", "4400"])).toMatchObject({
      ok: false,
    });
  });
});

describe("the one-instance record", () => {
  const instance = { pid: 4242, url: "http://127.0.0.1:4317/#token=abc", version: "0.1.9" };

  test("finds a live instance that answers, and ignores a dead or silent one", async () => {
    const path = await tempFile();
    await recordInstance(path, instance);
    const answers = async () => true;
    expect(await readRunningInstance(path, { alive: () => true, responds: answers })).toEqual(
      instance,
    );
    expect(await readRunningInstance(path, { alive: () => false, responds: answers })).toBeNull();
    expect(
      await readRunningInstance(path, { alive: () => true, responds: async () => false }),
    ).toBeNull();
  });

  test("treats a missing or corrupt record as nothing running", async () => {
    const path = await tempFile();
    const checks = { alive: () => true, responds: async () => true };
    expect(await readRunningInstance(path, checks)).toBeNull();
    await recordInstance(path, instance);
    await writeFile(path, "{not json");
    expect(await readRunningInstance(path, checks)).toBeNull();
    await writeFile(path, JSON.stringify({ pid: "x" }));
    expect(await readRunningInstance(path, checks)).toBeNull();
  });

  test("keeps the record private because its address holds the session token", async () => {
    const path = await tempFile();
    await recordInstance(path, instance);
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  test("clears only its own record, so a newer instance's record survives", async () => {
    const path = await tempFile();
    await recordInstance(path, instance);
    await clearInstance(path, 1);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(instance);
    await clearInstance(path, instance.pid);
    await expect(readFile(path, "utf8")).rejects.toThrow();
    await clearInstance(path, instance.pid);
  });

  test("keeps the record under the user's state folder", () => {
    // Paths as the system writes them (`\home\u\...` on Windows).
    const underHome = join("/home/u", ".local", "state", "omp-app", "instance.json");
    expect(instanceFile({}, "/home/u")).toBe(underHome);
    expect(instanceFile({ XDG_STATE_HOME: "/state" }, "/home/u")).toBe(
      join("/state", "omp-app", "instance.json"),
    );
    expect(instanceFile({ XDG_STATE_HOME: "relative" }, "/home/u")).toBe(underHome);
  });
});

describe("printsToJournal", () => {
  test("only when the stream systemd named is the one this program prints to", () => {
    expect(printsToJournal("9:1234", { dev: 9, ino: 1234 })).toBe(true);
    // Started from a program that itself runs under the journal: its own output is a terminal or a pipe.
    expect(printsToJournal("9:1234", { dev: 25, ino: 3 })).toBe(false);
    expect(printsToJournal(undefined, { dev: 9, ino: 1234 })).toBe(false);
    expect(printsToJournal("9:1234", null)).toBe(false);
  });
});

describe("launchAddress", () => {
  const link = "http://127.0.0.1:4317/#token=abc%2Bdef";

  test("is the launch link itself when there is no folder", () => {
    expect(launchAddress(link, undefined)).toBe(link);
  });

  test("adds the folder to the fragment, after the token", () => {
    expect(launchAddress(link, "/work/app")).toBe(`${link}&folder=%2Fwork%2Fapp`);
  });

  test("encodes a folder name that would end or split the fragment", () => {
    const address = launchAddress(link, "/work/my app & co/#1/100%/a=b+c");
    expect(address).toBe(
      `${link}&folder=%2Fwork%2Fmy%20app%20%26%20co%2F%231%2F100%25%2Fa%3Db%2Bc`,
    );
    const fragment = new URLSearchParams(new URL(address).hash.slice(1));
    expect(fragment.get("token")).toBe("abc+def");
    expect(fragment.get("folder")).toBe("/work/my app & co/#1/100%/a=b+c");
  });
});

describe("startOrAttach", () => {
  const winner = { pid: 4242, url: "http://127.0.0.1:4317/#token=abc", version: "1.2.3" };
  const takenPort = () =>
    Object.assign(new Error("Failed to start server. Is port 4317 in use?"), {
      code: "EADDRINUSE",
    });
  /** A clock whose sleeps only move its time forward, so the wait costs nothing; it records each sleep. */
  const fakeClock = () => {
    let time = 0;
    const sleeps: number[] = [];
    return {
      sleeps,
      now: () => time,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        time += ms;
      },
    };
  };

  test("returns the server it started, without reading the record", async () => {
    let reads = 0;
    const result = await startOrAttach({
      port: 4317,
      start: async () => "server",
      readRunning: async () => {
        reads += 1;
        return winner;
      },
    });
    expect(result).toEqual({ server: "server" });
    expect(reads).toBe(0);
  });

  test("attaches to the instance that took the port while this one was starting", async () => {
    let reads = 0;
    const result = await startOrAttach({
      port: 4317,
      start: () => Promise.reject(takenPort()),
      readRunning: async () => {
        reads += 1;
        return winner;
      },
    });
    expect(result).toEqual({ running: winner });
    expect(reads).toBe(1);
  });

  test("keeps looking for the winner's record and attaches as soon as it names an instance", async () => {
    const clock = fakeClock();
    let reads = 0;
    const result = await startOrAttach({
      port: 4317,
      start: () => Promise.reject(takenPort()),
      readRunning: async () => {
        reads += 1;
        return reads === 3 ? winner : null;
      },
      clock,
    });
    expect(result).toEqual({ running: winner });
    expect(reads).toBe(3);
    expect(clock.sleeps).toEqual([ATTACH_POLL_MS, ATTACH_POLL_MS]);
  });

  test("fails with a plain sentence only after the whole wait when no instance appears", async () => {
    const clock = fakeClock();
    let reads = 0;
    const attempt = startOrAttach({
      port: 4317,
      start: () => Promise.reject(takenPort()),
      readRunning: async () => {
        reads += 1;
        return null;
      },
      clock,
    });
    await expect(attempt).rejects.toThrow(
      `another program took port 4317 while omp app was starting. Start omp app again.`,
    );
    await expect(attempt).rejects.toBeInstanceOf(PortTakenError);
    expect(clock.sleeps.reduce((total, ms) => total + ms, 0)).toBe(ATTACH_WAIT_MS);
    expect(reads).toBe(ATTACH_WAIT_MS / ATTACH_POLL_MS + 1);
  });

  test("throws any other failure to start unchanged and never reads the record", async () => {
    const failure = new Error("could not download omp");
    let reads = 0;
    const attempt = startOrAttach({
      port: 4317,
      start: () => Promise.reject(failure),
      readRunning: async () => {
        reads += 1;
        return winner;
      },
    });
    await expect(attempt).rejects.toBe(failure);
    expect(reads).toBe(0);
  });

  test("recognises the error Bun itself throws for a port that is taken", async () => {
    const port = await freePort();
    const serve = () => Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("ok") });
    const first = serve();
    try {
      const result = await startOrAttach({
        port,
        start: async () => serve(),
        readRunning: async () => winner,
      });
      expect(result).toEqual({ running: winner });
    } finally {
      first.stop(true);
    }
  });
});

describe("ompSearchPath", () => {
  // Built as the system writes search paths: `/usr/bin:/bin` on Linux and macOS, with `;` and `\` on Windows.
  const searchPath = (...folders: string[]) => folders.join(delimiter);
  const home = join("/", "home", "u");
  const bun = join(home, ".bun", "bin");
  const local = join(home, ".local", "bin");
  const usrBin = join("/", "usr", "bin");
  const bin = join("/", "bin");

  test("adds the usual bun and local folders after the current path, only when they exist", () => {
    const exists = (path: string) => path === bun;
    expect(ompSearchPath(home, searchPath(usrBin, bin), exists)).toBe(searchPath(usrBin, bin, bun));
    expect(ompSearchPath(home, undefined, exists)).toBe(bun);
  });

  test("does not repeat a folder that is already on the path", () => {
    expect(ompSearchPath(home, searchPath(bun, usrBin), () => true)).toBe(
      searchPath(bun, usrBin, local),
    );
  });
});

describe("installUnhandledRejectionLogger", () => {
  // `bun test` fails any test that leaves an unhandled rejection, so the behavior is proven in a
  // child process: with the logger the child logs the error and keeps running; without it the
  // process ends, which is how one chat's bug used to take every open chat down.
  const launcherPath = join(import.meta.dir, "launcher.ts");
  async function runChild(withLogger: boolean): Promise<{ code: number; out: string }> {
    const script = `
      import { installUnhandledRejectionLogger } from ${JSON.stringify(launcherPath)};
      ${withLogger ? 'installUnhandledRejectionLogger((m) => console.log("LOGGED " + m.replaceAll("\\n", " | ")));' : ""}
      void Promise.reject(new Error("a chat's bug"));
      void Promise.reject("plain text reason");
      setTimeout(() => { console.log("STILL RUNNING"); process.exit(0); }, 100);
    `;
    const child = Bun.spawn(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
    const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    return { code, out };
  }

  test("logs each unhandled rejection in full and the process carries on", async () => {
    const { code, out } = await runChild(true);
    expect(code).toBe(0);
    expect(out).toContain("STILL RUNNING");
    expect(out).toContain("the app continues to run");
    expect(out).toContain("a chat's bug");
    expect(out).toContain("plain text reason");
  });

  test("without it the same rejection ends the process (the failure it guards against)", async () => {
    const { code, out } = await runChild(false);
    expect(code).not.toBe(0);
    expect(out).not.toContain("STILL RUNNING");
  });
});

describe("portIsFree", () => {
  const probes: Server[] = [];
  const clients: Socket[] = [];
  afterEach(() => {
    for (const client of clients.splice(0)) client.destroy();
    for (const probe of probes.splice(0)) probe.close();
  });

  // The test's own timeout (one second) is the bound: the check must resolve within a second.
  test("a client that holds its socket during the check does not hold the check", async () => {
    const port = await freePort();
    const probe = holdListeningUntilAccepted(createServer());
    probes.push(probe);
    probe.once("listening", () => {
      const client = connect(port, "127.0.0.1");
      client.on("error", () => undefined);
      clients.push(client);
    });
    expect(await portIsFree(port, probe)).toBe(true);
  }, 1000);

  test("reads a free port as free", async () => {
    expect(await portIsFree(await freePort())).toBe(true);
  });

  test("reads a port that something listens on as busy", async () => {
    const busy = createServer();
    probes.push(busy);
    await new Promise<void>((resolve) => busy.listen(0, "127.0.0.1", () => resolve()));
    expect(await portIsFree((busy.address() as AddressInfo).port)).toBe(false);
  });
});

/** A port nothing listens on: bind port 0, read the port the system chose, and let it go. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/**
 * The probe with its listening step held back until a client has been accepted, so that a client
 * is inside the check when the check closes the probe.
 */
function holdListeningUntilAccepted(probe: Server): Server {
  const listen = probe.listen.bind(probe);
  probe.listen = ((port: number, host: string, listening: () => void) => {
    probe.once("connection", () => listening());
    return listen(port, host);
  }) as unknown as Server["listen"];
  return probe;
}
