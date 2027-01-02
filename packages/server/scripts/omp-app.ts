#!/usr/bin/env bun
/**
 * The installed app's command (`omp-app`): starts the composed server (`dev.ts`), opens the browser
 * at its address, and keeps one instance per user. `packaging/build-deb.sh` compiles this file into
 * the .deb; from a source checkout, run `bun run build && bun packages/server/scripts/omp-app.ts`.
 */
// First: omp's packages, which the files below use, read a `.env` as they load, and not that of the folder it stands in.
import { brand } from "@omp-app/contracts/brand";
import "../src/omp-host/own-environment";

import { existsSync, fstatSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  ACCESS_COMMAND_PATH,
  type AccessCommandAnswer,
  AGENT_WAKE_PATH,
  AppFailure,
  asSentence,
  DeviceList,
  PAIRING_PATHS,
  PairingCode,
  WATCH_COMMAND_PATH,
  WORK_THREAD_HOOK_PATH,
} from "@omp-app/contracts";
import { probeOmp } from "../src/capabilities/omp-version";
import { runDeviceSsh } from "../src/devices/access/device-ssh";
import { accessProxySocket, accessRuntimeFolder, chatScopeOf } from "../src/devices/access/paths";
import { FRAME_ANCESTORS_ENV, parseFrameAncestors } from "../src/frame-ancestors";
import { keepLaunchToken, launchTokenFile } from "../src/launch-token";
import {
  callPairing,
  devicesText,
  findDevice,
  pairingCodeText,
  serverLink,
} from "../src/launcher/devices-cli";
import { guideText } from "../src/launcher/guide";
import {
  clearInstance,
  DEFAULT_PORT,
  installUnhandledRejectionLogger,
  instanceFile,
  launchAddress,
  linkForBrowser,
  ompSearchPath,
  PortTakenError,
  parseLauncherArgs,
  portIsFree,
  printsToJournal,
  type RunningInstance,
  readRunningInstance,
  recordInstance,
  type StartResult,
  startOrAttach,
  USAGE,
} from "../src/launcher/launcher";
import { runMaintenance } from "../src/launcher/maintenance-cli";
import { startRelayCarrier } from "../src/launcher/relay-carrier";
import { readSecretValue, runSecretCommand } from "../src/launcher/secrets-cli";
import { holdServerLock } from "../src/launcher/server-lock";
import { serviceRunsOn } from "../src/launcher/service";
import {
  TUI_SETTINGS,
  tuiCommands,
  tuiEnvironment,
  tuiSessionName,
  tuiSettingsFile,
} from "../src/launcher/tui";
import {
  buildDebugReport,
  createHoldWatch,
  createLogger,
  debugReportFileName,
  listProcesses,
  logPath,
  readLogTail,
  stateDirectory,
} from "../src/logging";
import { createConfigStore } from "../src/modules/A1/config";
import { hideSecretsThrough, SecretStoreService } from "../src/modules/A1/secrets";
import { ompCommand } from "../src/omp-host/chat-command";
import { appDataFolder, handBackHosts, hostsFolder } from "../src/process";
import { keepProgramInMemory } from "../src/process/program-pages";
import { parseRemoteOrigin, REMOTE_ORIGIN_ENV } from "../src/remote-origin";
import { type CompositionServer, createCompositionServer } from "./dev";

/** Replaced with the release version when `packaging/build-deb.sh` compiles this file. */
declare const OMP_APP_VERSION: string | undefined;
const version = typeof OMP_APP_VERSION === "string" ? OMP_APP_VERSION : "dev";

function fail(message: string): never {
  console.error(`omp-app: ${message}`);
  process.exit(1);
}

/**
 * The built web app (served at the root): the installed one, or in a source checkout. The package installs the command
 * in /usr/lib/omp-app (with /usr/bin/omp-app linking to it; `process.execPath` is the resolved file) and the web app in
 * /usr/share/omp-app/ui.
 */
function uiRoot(): string {
  const candidates = [
    Bun.env.OMP_APP_UI_ROOT,
    resolve(dirname(process.execPath), "../../share/omp-app/ui"),
    resolve(import.meta.dir, "../../../apps/ui/dist"),
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(resolve(candidate, "index.html"))) return resolve(candidate);
  }
  return fail(
    "could not find the app's web files. Reinstall the package, or run `bun run build` in a source checkout.",
  );
}

/** A program's file name ends in `.exe` on Windows. */
const EXE = process.platform === "win32" ? ".exe" : "";
/**
 * The chat host the package installs beside the command (/usr/lib/omp-app/chat-host, with omp's native addon files that
 * both load from that folder): omp's own command line, built by the app (#2586).
 */
const INSTALLED_CHAT_HOST = resolve(dirname(process.execPath), `chat-host${EXE}`);
/**
 * A compiled command holds its sources in Bun's in-memory folder (`/$bunfs/…`; `B:\~BUN\…` on Windows), where they cannot
 * run as omp.
 */
const COMPILED =
  import.meta.dir.startsWith("/$bunfs/") || /^[A-Za-z]:[\\/]~BUN[\\/]/.test(import.meta.dir);

/**
 * The chat host that runs omp's commands and every chat: `OMP_APP_CHAT_HOST_BIN`, else the installed one. A source
 * checkout without either runs omp's command line from the pinned package on Bun instead.
 */
function chatHostBinary(): string | undefined {
  if (Bun.env.OMP_APP_CHAT_HOST_BIN) return Bun.env.OMP_APP_CHAT_HOST_BIN;
  return COMPILED || existsSync(INSTALLED_CHAT_HOST) ? INSTALLED_CHAT_HOST : undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

async function responds(url: string): Promise<boolean> {
  try {
    const response = await fetch(new URL("/", url), { signal: AbortSignal.timeout(1_500) });
    return response.ok;
  } catch {
    // No answer is the point of this check: nothing is listening there.
    return false;
  }
}

/** Where this program prints; null when it prints nowhere. */
function standardOut(): { readonly dev: number; readonly ino: number } | null {
  try {
    return fstatSync(1);
  } catch {
    return null;
  }
}

async function openBrowser(link: string): Promise<void> {
  try {
    const address = await linkForBrowser(link);
    if (address === null) throw new Error("the app does not respond");
    Bun.spawn(["xdg-open", address], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    }).unref();
  } catch {
    console.log("Could not open a browser by itself. Open the address above in your browser.");
  }
}

/** The folder a path names, resolved from the current folder; ends the command when it is not a folder. */
function existingFolder(path: string): string {
  const folder = resolve(path);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) fail(`"${folder}" is not a folder.`);
  return folder;
}

const parsed = parseLauncherArgs(process.argv.slice(2));
if (!parsed.ok) fail(`${parsed.message}\n\n${USAGE}`);
const { args } = parsed;
if (args.command === "help") {
  console.log(USAGE);
  process.exit(0);
}
if (args.command === "version") {
  console.log(version);
  process.exit(0);
}
if (args.command === "device-ssh" && args.accessAlias !== undefined) {
  // The ProxyCommand of an enrolled machine (#20): ssh's bytes through the running app to the machine.
  const socketPath = accessProxySocket(
    accessRuntimeFolder(Bun.env, appDataFolder(Bun.env, homedir())),
  );
  process.exit(
    await runDeviceSsh({
      alias: args.accessAlias,
      socketPath,
      stdin: Bun.stdin.stream(),
      stdout: (bytes) => {
        process.stdout.write(bytes);
      },
      stderr: (text) => process.stderr.write(text),
    }),
  );
}

if (args.command === "guide") {
  console.log(guideText(args.guide ?? []));
  process.exit(0);
}

const home = homedir();
const logDir = stateDirectory(Bun.env, home);
const chatHost = chatHostBinary();

if (args.command === "secret" && args.secret !== undefined) {
  // omp's agent folder as the server finds it: inside a chat this is the chat's own, so a secret a command saves is
  // in the file every chat reads.
  const agentDir = resolve(Bun.env.PI_CODING_AGENT_DIR ?? join(home, ".omp", "agent"));
  const config = createConfigStore({ env: Bun.env, homeDir: home, agentDir });
  const store = new SecretStoreService({ agentDir, hideSecrets: hideSecretsThrough(config) });
  const command = args.secret;
  try {
    console.log(
      await runSecretCommand(command, store, () =>
        readSecretValue(
          process.stdin,
          command.action === "list" ? "" : command.name,
          () => Bun.stdin.text(),
          (text) => process.stderr.write(text),
        ),
      ),
    );
  } catch (error) {
    fail(error instanceof AppFailure ? error.appError.message : String(error));
  } finally {
    store.dispose();
    config.dispose();
  }
  process.exit(0);
}

if (args.command === "tui") {
  if (chatHost !== undefined && !existsSync(chatHost)) {
    fail(`the app's chat host is missing (${chatHost}). Reinstall the package.`);
  }
  const folder = existingFolder(args.folder ?? process.cwd());
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    fail("the tui command requires a terminal. Run it in a terminal (over SSH, use ssh -t).");
  }
  const tmux = Bun.which("tmux");
  if (tmux === null) {
    fail(
      "the tui command requires tmux, which is not installed. Install it (on Ubuntu, use sudo apt install tmux), then try again.",
    );
  }
  const name = tuiSessionName(folder);
  const running =
    Bun.spawnSync([tmux, "has-session", "-t", `=${name}`], { stdout: "ignore", stderr: "ignore" })
      .exitCode === 0;
  if (running && args.ompArgs.length > 0) {
    console.log(
      `omp is already open in ${folder} and continues there. To use the options after --, quit omp (/exit) and run this command again.`,
    );
  }
  if (!running) {
    // D2: chats that the app's hosts keep running with no app server holding them are taken back first, so omp opens
    // them here and not a copy. A reply still being written is finished first.
    const taken = await handBackHosts({
      hostsDir: hostsFolder(appDataFolder(Bun.env, home), Bun.env),
      waitMs: 10_000,
      onAsked: (count) =>
        console.log(
          `Moving ${count === 1 ? "a chat" : `${count} chats`} from the app to the terminal…`,
        ),
    });
    if (taken.finishing > 0) {
      console.log(
        `${taken.finishing === 1 ? "A chat is" : `${taken.finishing} chats are`} still finishing a reply and will be available when the reply ends. If you open one before then, omp uses a copy.`,
      );
    }
  }
  // Written each start, so a removed or edited file comes back as the app needs it.
  const appData = appDataFolder(Bun.env, home);
  mkdirSync(appData, { recursive: true });
  const settingsFile = tuiSettingsFile(appData);
  writeFileSync(settingsFile, TUI_SETTINGS);
  const commands = tuiCommands({
    tmux,
    folder,
    omp: ompCommand({ binary: chatHost }),
    ompArgs: args.ompArgs,
    settingsFile,
    env: tuiEnvironment(Bun.env, ompSearchPath(home, Bun.env.PATH, existsSync)),
    insideTmux: (Bun.env.TMUX ?? "") !== "",
    running,
  });
  for (const command of commands) {
    const code = await Bun.spawn([...command], { stdio: ["inherit", "inherit", "inherit"] }).exited;
    if (code !== 0) process.exit(code);
  }
  process.exit(0);
}

if (args.command === "logs") {
  const tail = readLogTail(logDir, args.lines ?? 100);
  console.log(`Log file: ${logPath(logDir)}\n`);
  console.log(tail.length > 0 ? tail : "(the log is empty until you start the app)");
  process.exit(0);
}
if (args.command === "debug-report") {
  const searchPath = ompSearchPath(home, Bun.env.PATH, existsSync);
  const environment: Record<string, string> = {};
  for (const [key, value] of Object.entries(Bun.env))
    if (value !== undefined) environment[key] = value;
  const omp = ompCommand({ binary: chatHost });
  const probe = await probeOmp(omp, { ...environment, PATH: searchPath }, process.cwd());
  const now = new Date();
  const target = resolve(process.cwd(), debugReportFileName(now));
  // The omp processes listed are the running server's: this command starts none of its own.
  const running = await readRunningInstance(instanceFile(Bun.env, home), {
    alive: isAlive,
    responds,
  });
  writeFileSync(
    target,
    buildDebugReport({
      directory: logDir,
      version,
      now,
      omp: { path: omp.join(" "), version: probe.version },
      processes: await listProcesses(
        running?.pid,
        hostsFolder(appDataFolder(Bun.env, home), Bun.env),
      ),
    }),
    { mode: 0o600 },
  );
  console.log(`Created ${target}\n\nAttach this file to your GitHub issue.`);
  process.exit(0);
}
if (args.command === "relay" && args.relay !== undefined) {
  const relay = args.relay;
  const carrier = await startRelayCarrier({
    server: relay.server,
    port: relay.port,
    keysFile: join(logDir, "relay-keys.json"),
    name: `Browser relay on ${hostname()}`.slice(0, 60),
    code: relay.code,
    askCode: async () => {
      process.stdout.write(
        `A one-time code from the app at ${relay.server} (Settings → App → Devices → Pair a new device, or omp-app pair on its computer): `,
      );
      for await (const line of console) return line;
      return "";
    },
    say: (line) => console.log(line),
  });
  if (typeof carrier === "string") fail(carrier);
  console.log(
    `Carrying your browser to ${relay.server}: a browser of omp 19.1 or later through omp's own helper here${carrier.port === null ? "" : `, an extension of omp 19.0 or older through 127.0.0.1:${carrier.port}`}. Keep this running while chats use your browser; Ctrl+C stops it.`,
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => carrier.stop());
  const why = await carrier.done;
  if (why !== "stopped") fail(why);
  process.exit(0);
}
/** Tells the running app something (`AppServerOptions.commandHooks`) and gives its answer; ends with why when it is refused. */
async function tellApp<Answer>(path: string, body: unknown): Promise<Answer> {
  const running = await readRunningInstance(instanceFile(Bun.env, home), {
    alive: isAlive,
    responds,
  });
  const link = running === null ? undefined : serverLink(running.url);
  if (link === undefined)
    fail("the app is not running. Start it first (systemctl --user start omp-app, or omp-app).");
  const response = await fetch(`${link.origin}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${link.token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch((error: unknown) => fail(`could not reach the app. ${asSentence(String(error))}`));
  const value = (await response.json().catch(() => ({}))) as Answer & { error?: string };
  if (!response.ok) fail(value.error ?? `the app returned ${response.status}`);
  return value;
}
if (args.command === "agent" && args.wake !== undefined) {
  const { wake } = args;
  const text = wake.text === "-" ? (await Bun.stdin.text()).trim() : wake.text;
  const { job } = await tellApp<{ job: { title: string; thread: string | null } }>(
    AGENT_WAKE_PATH,
    { ...wake, text },
  );
  console.log(`${job.title}${job.thread === null ? "" : `: thread ${job.thread}`}`);
  process.exit(0);
}
if (args.command === "access" && args.access !== undefined) {
  // The chat it runs in is known by its process's own systemd scope, as for its ssh.
  const scope = chatScopeOf(await readFile("/proc/self/cgroup", "utf8").catch(() => ""));
  const { said, exit } = await tellApp<AccessCommandAnswer>(ACCESS_COMMAND_PATH, {
    ...args.access,
    scope,
  });
  console.log(said);
  process.exit(exit);
}
if (args.command === "watch" && args.watch !== undefined) {
  console.log((await tellApp<{ said: string }>(WATCH_COMMAND_PATH, args.watch)).said);
  process.exit(0);
}
if (args.command === "thread" && args.thread !== undefined) {
  const value = await tellApp<{
    title?: string;
    state?: string;
    progress?: { done: number; total: number } | null;
  }>(WORK_THREAD_HOOK_PATH, args.thread);
  const steps =
    value.progress == null ? "" : `, ${value.progress.done}/${value.progress.total} steps`;
  console.log(`${value.title ?? args.thread.id}: ${value.state ?? "?"}${steps}`);
  process.exit(0);
}
if (args.command === "pair" || args.command === "devices") {
  const running = await readRunningInstance(instanceFile(Bun.env, home), {
    alive: isAlive,
    responds,
  });
  const link = running === null ? undefined : serverLink(running.url);
  if (link === undefined) {
    fail(
      "the app is not running, but it is required to pair or list devices. Start it first (systemctl --user start omp-app for the service, or omp-app).",
    );
  }
  try {
    if (args.command === "pair") {
      const made = PairingCode.parse(
        await callPairing(link, PAIRING_PATHS.newCode, { method: "POST" }),
      );
      console.log(pairingCodeText(made));
    } else {
      const list = DeviceList.parse(
        await callPairing(link, PAIRING_PATHS.devices, { method: "GET" }),
      );
      if (args.removeDevice === undefined) {
        console.log(devicesText(list));
      } else {
        const found = findDevice(list.devices, args.removeDevice);
        if (found === "none")
          fail(
            `there is no paired device "${args.removeDevice}". List the devices with omp-app devices.`,
          );
        if (found === "several")
          fail(`several paired devices match "${args.removeDevice}". Enter more of the ID.`);
        const after = DeviceList.parse(
          await callPairing(link, PAIRING_PATHS.remove, {
            method: "POST",
            body: { deviceId: found.id },
          }),
        );
        console.log(
          `Removed ${found.name}. Its key no longer works, and its open windows close.\n\n${devicesText(after)}`,
        );
      }
    }
  } catch (error) {
    fail(
      `could not reach the app. ${asSentence(error instanceof Error ? error.message : String(error))}`,
    );
  }
  process.exit(0);
}
if (args.command === "maintenance" && args.maintenance !== undefined) {
  const running = await readRunningInstance(instanceFile(Bun.env, home), {
    alive: isAlive,
    responds,
  });
  const link = running === null ? undefined : serverLink(running.url);
  if (link === undefined) {
    fail(
      "the app is not running, but it is required for maintenance. Start it first (systemctl --user start omp-app for the service, or omp-app).",
    );
  }
  try {
    console.log(JSON.stringify(await runMaintenance(args.maintenance, link), null, 2));
  } catch (error) {
    fail(
      `could not reach the app. ${asSentence(error instanceof AppFailure ? error.appError.message : error instanceof Error ? error.message : String(error))}`,
    );
  }
  process.exit(0);
}

const logger = createLogger({ dir: logDir });
// A crash leaves its stack in the log: both the caught rejections and the exception that ends the app.
installUnhandledRejectionLogger((message) => {
  console.error(message);
  logger.error("unhandled_rejection", { stack: message });
});
process.on("uncaughtException", (error) => {
  logger.error("uncaught_exception", { message: error.message, stack: error.stack });
  console.error(error);
  process.exit(1);
});

const record = instanceFile(Bun.env, home);
const readRunning = () => readRunningInstance(record, { alive: isAlive, responds });

/** What a launch does when the app already runs: shows its link, opens it, and ends the command. */
async function attachToRunning(running: RunningInstance): Promise<never> {
  // A folder on the command line opens the running app on that folder: the page reads it from the address.
  const address = launchAddress(
    running.url,
    args.folder === undefined ? undefined : existingFolder(args.folder),
  );
  console.log(`${brand.name} ${running.version} is already running.\n\n  ${address}\n`);
  if (args.open) await openBrowser(address);
  process.exit(0);
}

/** How long a start waits for the answer of the app's service, or of a server that has the data folder: it starts too, or stands still. */
const OTHER_SERVER_MS = 30_000;
const running = await readRunning();
if (running) await attachToRunning(running);
const dataFolder = appDataFolder(Bun.env, home);
for (
  const until = Date.now() + OTHER_SERVER_MS;
  (await serviceRunsOn(dataFolder)) || !holdServerLock(dataFolder);
) {
  const other = await readRunning();
  if (other) await attachToRunning(other);
  if (Date.now() > until)
    fail(
      `${brand.name} is running but does not respond. Restart it with systemctl --user restart ${brand.name}.service`,
    );
  await Bun.sleep(500);
}

const folder = existingFolder(args.folder ?? process.cwd());
const searchPath = ompSearchPath(home, Bun.env.PATH, existsSync);
try {
  parseRemoteOrigin(Bun.env[REMOTE_ORIGIN_ENV]);
  parseFrameAncestors(Bun.env[FRAME_ANCESTORS_ENV]);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

const envPort = Number(Bun.env.OMP_APP_PORT ?? DEFAULT_PORT);
let port = args.port ?? (Number.isInteger(envPort) ? envPort : DEFAULT_PORT);
if (port !== 0 && !(await portIsFree(port))) {
  if (args.port !== undefined) fail(`port ${port} is in use. Select another port with --port.`);
  // The app's address on the person's other devices leads to this port alone.
  if (Bun.env[REMOTE_ORIGIN_ENV])
    fail(`port ${port} is in use, and the app's public address leads to this port.`);
  console.log(`Port ${port} is in use. Using a free port instead.`);
  port = 0;
}

if (chatHost !== undefined && !existsSync(chatHost)) {
  fail(`the app's chat host is missing (${chatHost}). Reinstall the package.`);
}
// The link stays the same from one start to the next: the token is kept beside the instance record, so a link saved on
// this computer (a bookmark, the desktop window's way to this computer's app) survives a restart. It opens the app on
// this computer only; every other device pairs.
const launchToken = await keepLaunchToken(launchTokenFile(logDir));
if (!launchToken.kept) logger.warn("launch-token.not-saved", { detail: launchToken.reason });
let started: StartResult<CompositionServer>;
try {
  started = await startOrAttach({
    port,
    start: () =>
      createCompositionServer({
        port,
        uiRoot: uiRoot(),
        chatHostBinary: chatHost,
        newChatsReady: true,
        earlyStats: true,
        cwd: folder,
        env: { PATH: searchPath },
        serverVersion: version,
        token: launchToken.token,
        logger,
      }),
    readRunning,
  });
} catch (error) {
  if (error instanceof PortTakenError) fail(error.message);
  throw error;
}
// Another start took the port first, while this one was starting: this command is that one's "already running".
if ("running" in started) process.exit(await attachToRunning(started.running));
const { server } = started;
const address = `${server.url}/#token=${encodeURIComponent(server.token)}`;
// On a full disk it goes on without: an app that ends here cannot be opened to make room.
await recordInstance(record, { pid: process.pid, url: address, version }).catch((error: unknown) =>
  logger.warn("instance.not-saved", { message: String(error) }),
);
// The journal keeps what it is given, and its text goes along with a question for help: the address there, not the link
// that signs in.
console.log(
  printsToJournal(Bun.env.JOURNAL_STREAM, standardOut())
    ? `${brand.name} ${version}\n\n  ${server.url}\n\nTo open the app signed in, run ${brand.name} on this computer.`
    : `${brand.name} ${version}\n\n  ${address}\n\nPress Ctrl+C or close this window to quit.`,
);
if (server.remoteUrl !== undefined) {
  console.log(
    `\nTo use another device, open ${server.remoteUrl} and pair the device. Allow it on a paired device, or enter a one-time code from omp-app pair.\n\nServe this address over HTTPS and forward it to http://127.0.0.1:${server.port} (with Tailscale, use tailscale serve --bg localhost:${server.port}).`,
  );
}
if (server.health.status !== "ok") {
  console.warn(
    `\nWarning: ${server.health.detail ?? "omp is not working."} The app opens, but chats cannot start. Run \`omp-app debug-report\` and attach the file to an issue.`,
  );
}
if (args.open) await openBrowser(address);
// The file this process runs from, also once an update has put another in its place.
if (COMPILED && process.platform === "linux") keepProgramInMemory("/proc/self/exe");

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    await server.stop();
  } finally {
    await clearInstance(record, process.pid);
  }
  process.exit(0);
}
// What holds the server goes into its log for half an hour: `kill -USR2` with its process id.
if (process.platform !== "win32") {
  const holds = createHoldWatch(logger);
  process.on("SIGUSR2", () => holds.toggle());
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    stop().catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
  });
}
