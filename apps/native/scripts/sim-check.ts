/**
 * The React Native app's check in the iOS simulator: the app built for the simulator, installed and booted by the
 * workflow (`native.yml`), against a throwaway server of this checkout on the same Mac, driven by Maestro flows
 * (`apps/native/maestro/*.yaml`, by accessibility label). Each step's flow writes its screenshots to the output folder;
 * the run ends with `report.md` and fails when a step failed.
 *
 *   bun apps/native/scripts/sim-check.ts <simulator udid> <output folder>
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { homedir, loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  DEVICE_COOKIE,
  type PairingAsked,
  type PairingClaimed,
  type PairingCodeEntered,
  readScanLink,
  withAttached,
} from "@omp-app/contracts";
import { zipOf } from "../../../packages/server/test/fixtures/zip";
import { sendScan } from "../../ui/src/pairing/scan";
import { type Moment, pick } from "../../web/robot/choices";
import {
  type Line,
  limitOf,
  reportsTold,
  startLine,
  stoodStill,
  type Wait,
  waitsTold,
  waitTable,
} from "./over-line";
import { pictureOf, plainPdf, plainPng, type Rgb, shareOf } from "./picture";
import { findDriver, robotUses } from "./robot";

const ROOT = resolve(import.meta.dir, "../../..");
const FLOWS = join(ROOT, "apps/native/maestro");
const SERVER_SCRIPT = join(ROOT, "packages/server/scripts/dev.ts");
const LOGGING = join(ROOT, "packages/server/src/logging/index.ts");
const SESSION_PATHS = join(ROOT, "packages/server/src/modules/A1/sessions/paths.ts");
const APP_UPDATES = join(ROOT, "packages/server/src/ports/A0/app-updates.ts");
/** Chats of another program than omp, for the tests. */
const ECHO = join(ROOT, "packages/server/test/harness-echo/harness.ts");
const FAKE_PROVIDER = join(ROOT, "packages/server/test/fake-provider/fake-openai-server.ts");
const STAND_IN = join(ROOT, "packages/server/test/fake-provider/stand-in-sign-in.ts");
const [udid, outArg] = process.argv.slice(2);
if (udid === undefined || outArg === undefined) {
  console.error("usage: sim-check.ts <simulator udid> <output folder>");
  process.exit(2);
}
const OUT = resolve(outArg);
await mkdir(OUT, { recursive: true });

// A fresh simulator shows iOS's one-time "slide to type" tip over the keyboard the first time it comes up, and the
// letters a flow types then go nowhere: `queue` failed twice on 2026-12-21 with its message never in the box. The
// markers that say the tip was shown already (the keys a CI fix for the same tip uses, manaflow-ai/cmux 2c900e1).
for (const [domain, key] of [
  ["com.apple.keyboard.preferences", "DidShowContinuousPathIntroduction"],
  ["com.apple.keyboard.preferences", "DidShowGestureKeyboardIntroduction"],
  ["com.apple.Preferences", "KeyboardDidShowProductivityTutorial"],
] as const) {
  spawnSync("xcrun", ["simctl", "spawn", udid, "defaults", "write", domain, key, "-bool", "true"]);
}

const log = (...parts: unknown[]) =>
  console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...parts);

function waitForLine(
  child: ChildProcess,
  match: (line: string) => boolean,
  ms: number,
): Promise<string> {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`no ready line within ${ms} ms`)), ms);
    for (const stream of [child.stdout, child.stderr]) {
      if (stream === null) continue;
      createInterface({ input: stream }).on("line", (line) => {
        if (match(line)) {
          clearTimeout(timer);
          done(line);
        }
      });
    }
    child.once("exit", (code) => fail(new Error(`exited ${code} before it was ready`)));
  });
}

// ---- The throwaway server ----------------------------------------------------------------------------------------

const root = await mkdtemp(join(tmpdir(), "omp-native-sim-"));
const dirs = {
  home: join(root, "home"),
  agent: join(root, "agent"),
  data: join(root, "app-data"),
  workspace: join(root, "workspace"),
  // Inside the output, so the artifact holds the server's own log: what a failed check did on the server side.
  logs: join(OUT, "server-logs"),
};
await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true })));
// Three chats in the server's folder, written as omp writes them (each entry chained to the one before by `parentId`,
// which the window reader follows from the end): "Fix the build" (Markdown, tool calls and their results), an hour
// older "Plan the trip", and two hours older "Long chat", whose 100 exchanges (each with a link of 4 KB) are past one window
// of the file, so its first messages load only as the reader scrolls up.
const { sessionBucketPath } = (await import(SESSION_PATHS)) as {
  sessionBucketPath: (cwd: string, sessionsRoot: string) => string;
};
const bucket = sessionBucketPath(dirs.workspace, join(dirs.agent, "sessions"));
await mkdir(bucket, { recursive: true });

type Message = Record<string, unknown> & { role: string };
const text = (value: string) => [{ type: "text", text: value }];
const reply = (content: unknown[]): Message => ({
  role: "assistant",
  content,
  stopReason: content.some((block) => (block as { type: string }).type === "toolCall")
    ? "toolUse"
    : "stop",
});
const result = (toolCallId: string, toolName: string, output: string): Message => ({
  role: "toolResult",
  toolCallId,
  toolName,
  content: text(output),
  isError: false,
});

async function seed(
  title: string,
  hoursAgo: number,
  messages: readonly Message[],
  model?: string,
): Promise<void> {
  const id = crypto.randomUUID();
  const start = Date.now() - hoursAgo * 3_600_000;
  const at = new Date(start + messages.length * 1000);
  const file = join(bucket, `${new Date(start).toISOString().replace(/[:.]/g, "-")}_${id}.jsonl`);
  const lines: unknown[] = [
    {
      type: "session",
      version: 3,
      id,
      timestamp: new Date(start).toISOString(),
      cwd: dirs.workspace,
      title,
    },
  ];
  let parentId: string | null = null;
  if (model !== undefined) {
    parentId = `${id.slice(0, 8)}m`;
    lines.push({
      type: "model_change",
      id: parentId,
      parentId: null,
      timestamp: new Date(start).toISOString(),
      model,
    });
  }
  messages.forEach((message, index) => {
    const entryId = `${id.slice(0, 8)}${String(index).padStart(4, "0")}`;
    const time = start + (index + 1) * 1000;
    lines.push({
      type: "message",
      id: entryId,
      parentId,
      timestamp: new Date(time).toISOString(),
      message: { ...message, timestamp: time },
    });
    parentId = entryId;
  });
  await writeFile(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  await utimes(file, at, at);
}

await seed("Fix the build", 1, [
  { role: "user", content: "Why does the build fail?" },
  reply([
    { type: "text", text: "Checking the build:" },
    {
      type: "toolCall",
      id: "call-read",
      name: "read",
      intent: "Reading the build log",
      arguments: { path: "build.log" },
    },
    {
      type: "toolCall",
      id: "call-grep",
      name: "grep",
      intent: "Finding the import",
      arguments: { pattern: "import" },
    },
  ]),
  result("call-read", "read", "error: cannot find module './util'"),
  result("call-grep", "grep", "src/main.ts:1: import { x } from './util'"),
  reply(
    text(
      '## The cause\n\nA missing import: `src/main.ts` imports `./util`, which was renamed.\n\n- Rename it back, or\n- update the import.\n\n```ts\nimport { x } from "./utils";\n```',
    ),
  ),
]);
// On the iPad, and for the robot, replies of several lines each: they wrap anew as a column beside the chat comes or goes.
if (process.env.SIM_PART === "ipad" || process.env.SIM_PART === "robot")
  await seed(
    "Long answers",
    4,
    Array.from({ length: 40 }, (_, index) => [
      { role: "user", content: `Question ${index + 1}, with a long answer?` },
      reply(
        text(
          Array.from(
            { length: 4 },
            (_, part) =>
              `Answer ${index + 1}, part ${part + 1}. ${"It goes on over several lines, as many as the chat's width makes of it. ".repeat(3 + ((index + 2 * part) % 5))}`,
          ).join("\n\n"),
        ),
      ),
    ]).flat(),
  );
await seed("Plan the trip", 2, [
  { role: "user", content: "Plan a weekend trip" },
  reply(text("Here is a plan: **Saturday** the lake, **Sunday** the old town.")),
]);
await seed(
  "Long chat",
  3,
  Array.from({ length: 100 }, (_, index) => [
    { role: "user", content: `Question ${index + 1}: what about this?` },
    // About 4 KB each in its link's address, two words on the screen: the chat is three windows long, and soon scrolled
    // through. (Thinking comes without its text, so it makes a window no longer.)
    reply([
      { type: "thinking", thinking: `Reasoning ${index + 1}. ${"step by step ".repeat(160)}` },
      {
        type: "text",
        text: `Answer ${index + 1}. Here it is, briefly ([where from](https://example.org/${"a".repeat(4_000)})).`,
      },
    ]),
  ]).flat(),
);

// omp's fake model answers the chats (`pong`, or a reply that streams for a minute for `stream_steady`); the chats run
// on the chat host the workflow built (`OMP_APP_CHAT_HOST_BIN`).
const env: Record<string, string> = {
  ...(process.env as Record<string, string>),
  HOME: dirs.home,
  PI_CODING_AGENT_DIR: dirs.agent,
  OMP_APP_DATA_DIR: dirs.data,
  ANTHROPIC_API_KEY: ["sk", "ant", "k".repeat(30)].join("-"),
  PI_NO_TITLE: "1",
  // The build Mac has no Tailscale address: shared pages open on the Mac itself, which the simulator reaches.
  OMP_APP_SHARE_ADDRESS: "127.0.0.1",
};
const provider = spawn("bun", [FAKE_PROVIDER, dirs.agent], {
  cwd: dirs.agent,
  env,
  stdio: ["pipe", "pipe", "pipe"],
});
await waitForLine(provider, (line) => line.startsWith("READY "), 60_000);
log("fake model ready");

/**
 * The release the server runs and the newer one it offers, for the check of its own update: written by that step, read by
 * the server as it starts. The build Mac has no package to install, so the server only says the steps: the download, for
 * a time a flow can look at, then the install, until the step stops the server and starts it on the new release.
 */
const releaseFile = join(root, "release.json");
const DOWNLOAD_MS = 90_000;

const serverFile = join(root, "server.ts");
await writeFile(
  serverFile,
  `import { createCompositionServer } from ${JSON.stringify(SERVER_SCRIPT)};
import { createLogger } from ${JSON.stringify(LOGGING)};
import { AppUpdater } from ${JSON.stringify(APP_UPDATES)};
import { echoHarness } from ${JSON.stringify(ECHO)};
import { existsSync, readFileSync } from "node:fs";
const release = existsSync(${JSON.stringify(releaseFile)})
  ? JSON.parse(readFileSync(${JSON.stringify(releaseFile)}, "utf8"))
  : null;
if (release !== null) {
  const at = new Date().toISOString();
  let begun = null;
  const job = () =>
    begun === null
      ? null
      : {
          version: release.latest,
          step: Date.now() - begun < ${DOWNLOAD_MS} ? "downloading" : "installing",
          at: new Date(begun).toISOString(),
        };
  const total = 60_000_000;
  Object.assign(AppUpdater.prototype, {
    read: async () => ({
      installed: release.installed,
      latest: { version: release.latest, at },
      checkedAt: at,
      install: { possible: true },
      job: job(),
      last: release.last ?? null,
    }),
    progress: () => {
      const now = job();
      if (now === null) return null;
      const share = Math.min(1, (Date.now() - begun) / ${DOWNLOAD_MS});
      return { version: now.version, step: now.step, received: Math.round(share * total), total };
    },
    update: async function () {
      begun = Date.now();
      return this.read();
    },
  });
}
const server = await createCompositionServer({
  // The same port after a restart (the break-it checks restart the server): the app is paired with its address.
  port: Number(process.env.SIM_PORT ?? 0),
  cwd: ${JSON.stringify(dirs.workspace)},
  ...(release === null ? {} : { serverVersion: release.installed }),
  env: process.env,
  homeDir: ${JSON.stringify(dirs.home)},
  agentDir: ${JSON.stringify(dirs.agent)},
  appDataDir: ${JSON.stringify(dirs.data)},
  // The sign-in's check runs a provider of its own, once it wrote it, and its chat opens on that one's model.
  ompArgs:
    process.env.SIM_EXTENSION === undefined
      ? ["--model", "fake/fake-model"]
      : ["--extension", process.env.SIM_EXTENSION],
  // Beside omp's chats those of the echo, as no build has them: in the step of it alone. Its accounts are 60% used.
  harnesses:
    process.env.SIM_ECHO === undefined
      ? undefined
      : (at) => [
          echoHarness(at, {
            // In the step of its sign-in it wants one, and has no model until then.
            signIn: process.env.SIM_ECHO === "signed-out",
            limits: {
              reports: [
                {
                  provider: "echo",
                  limits: [
                    {
                      window: { id: "5h", label: "5 Hour", resetsAt: Date.now() + 3_600_000 },
                      amount: { usedFraction: 0.6 },
                    },
                  ],
                },
              ],
            },
          }),
        ],
  // Each chat's omp holds hundreds of MB, and every flow starts new chats: kept for the default day, a dozen of them
  // filled the runner's memory (load over 300, a chat taking 51 s to open, taps hanging). A flow comes back to a chat
  // within a minute; one left longer starts again from its file.
  idleCloseMs: 90_000,
  logger: createLogger({ dir: ${JSON.stringify(dirs.logs)} }),
});
console.log("APP_ROOT_READY " + JSON.stringify({ url: server.url, token: server.token }));
process.once("SIGTERM", () => void server.stop().finally(() => process.exit(0)));
`,
);

/** What the server is started with besides, for a step that needs it. */
let serverEnv: Record<string, string> = {};
/** Starts the server (on `port`, or a free one); its output goes into the run's output (`server.log`). */
async function startServer(port = 0): Promise<{ child: ChildProcess; url: string; token: string }> {
  const started = spawn("bun", [serverFile], {
    cwd: ROOT,
    env: { ...env, ...serverEnv, SIM_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [started.stdout, started.stderr])
    stream?.on("data", (chunk) => void appendFile(join(OUT, "server.log"), chunk));
  const line = await waitForLine(started, (each) => each.startsWith("APP_ROOT_READY "), 120_000);
  return {
    child: started,
    ...(JSON.parse(line.slice("APP_ROOT_READY ".length)) as { url: string; token: string }),
  };
}
let { child, ...ready } = await startServer();
log("server at", ready.url);

/** The server's own routes, as `omp-app pair` and `omp-app devices` call them: the launch token, from this computer. */
async function own(path: string, body?: unknown): Promise<unknown> {
  const answer = await fetch(`${ready.url}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${ready.token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!answer.ok) throw new Error(`${path}: ${answer.status} ${await answer.text()}`);
  return answer.json();
}

/** A pairing route, as a device that is not paired yet calls it. */
async function pairing<T>(path: string, body: unknown): Promise<T> {
  const answer = await fetch(`${ready.url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ready.url },
    body: JSON.stringify(body),
  });
  if (!answer.ok) throw new Error(`${path}: ${answer.status} ${await answer.text()}`);
  return (await answer.json()) as T;
}

// The server as `omp-app` on its own computer reaches it (the launch token): to read what the flows did there.
type Port = Record<string, (args: unknown) => Promise<unknown>>;
const { createAppClient } = (await import(join(ROOT, "packages/client/src/index.ts"))) as {
  createAppClient: (options: Record<string, unknown>) => {
    port: (port: unknown) => Port;
    dispose: () => void;
  };
};
const contracts = (await import(join(ROOT, "packages/contracts/src/index.ts"))) as Record<
  string,
  unknown
>;
function connectServerClient() {
  return createAppClient({
    url: `${ready.url.replace(/^http/, "ws")}/ws`,
    token: ready.token,
    webSocketFactory: (url: string, protocols?: string[]) =>
      new WebSocket(url, { protocols, headers: { origin: ready.url } } as never),
  });
}
let serverClient = connectServerClient();
/**
 * A port of the check's own client to the server. A call made while that client's link was dropped (it reconnects by
 * itself; a long flow can outlast the link) is tried once more, two seconds later.
 */
const port = (name: string): Port =>
  new Proxy({} as Port, {
    get: (_target, method: string) => async (args: unknown) => {
      const call = () => serverClient.port(contracts[name])[method]?.(args);
      try {
        return await call();
      } catch (failure) {
        if (!String(failure).includes("The connection to the server was closed")) throw failure;
        await new Promise((done) => setTimeout(done, 2000));
        return await call();
      }
    },
  });

async function stopServer(): Promise<void> {
  serverClient.dispose();
  const stopped = new Promise((done) => child.once("exit", done));
  child.kill("SIGTERM");
  await stopped;
}
/** Starts the stopped server again, on the same port. */
async function startAgain(): Promise<void> {
  ({ child, ...ready } = await startServer(Number(new URL(ready.url).port)));
  serverClient = connectServerClient();
  log("server restarted at", ready.url);
}
/** Stops the server and starts it again on the same port, as `omp-app` restarting after an update. */
async function restartServer(): Promise<void> {
  await stopServer();
  await startAgain();
}

/** A chat's entries as its file holds them, found by its first message; "" until omp wrote it. */
async function chatText(firstPrompt: string): Promise<string> {
  const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
  const listed = (await port("SessionFileStore").listSessions?.({
    folder: info.launchFolder,
    limit: 50,
  })) as { sessions: { firstPrompt: string | null; sessionFile: string }[] };
  const session = listed.sessions.find(
    (each) => each.firstPrompt?.startsWith(firstPrompt) === true,
  );
  if (session === undefined) return "";
  const window = (await port("SessionFileStore").readEntryWindow?.({
    sessionFile: session.sessionFile,
    byteBudget: 1_048_576,
  })) as { entries: unknown[] };
  return JSON.stringify(window.entries);
}

/** Waits until the chat's file holds `words` (omp writes it when a turn ends), for up to `ms`. */
async function chatHolds(firstPrompt: string, words: string, ms = 60_000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if ((await chatText(firstPrompt).catch(() => "")).includes(words)) return;
    await new Promise((done) => setTimeout(done, 2_000));
  }
  throw new Error(`the chat "${firstPrompt}" does not hold "${words}"`);
}

// ---- Steps -------------------------------------------------------------------------------------------------------

/**
 * The words Maestro prints for a flow's last step when that step is a screenshot (most flows end with one): "Take
 * screenshot <name>". Null for a flow that ends otherwise.
 */
function lastStepWords(name: string): string | null {
  const steps = readFileSync(join(FLOWS, `${name}.yaml`), "utf8")
    .split("\n")
    .filter((line) => line.startsWith("- "));
  const shot = /^- takeScreenshot:\s*(\S+)/.exec(steps.at(-1) ?? "");
  return shot === null ? null : `Take screenshot ${shot[1]}`;
}

/** The simulator's iOS: 26, say. */
function iosVersion(): number {
  const list = ["simctl", "list", "devices", "booted", "-j"];
  const { devices } = JSON.parse(spawnSync("xcrun", list, { encoding: "utf8" }).stdout) as {
    devices: Record<string, { udid: string }[]>;
  };
  const runtime = Object.keys(devices).find((name) =>
    devices[name]?.some((device) => device.udid === udid),
  );
  return Number(runtime?.match(/iOS-(\d+)/)?.[1]);
}

/**
 * A flow's time limit: five minutes, one more for each time it starts the app again (`break-hard`: four times), and four
 * seconds for each step past forty: `break-burst`, of nearly sixty, takes 250 to 320 s on a busy runner (four runs of
 * 2026-12-22 and 23) and was stopped at the five minutes with nothing wrong. A step that may take three minutes (a whole
 * long reply) gives one minute more: `f15-inbox` was stopped at the five minutes with its every step completed (run
 * 51340192563).
 */
function flowLimitMs(name: string): number {
  const text = readFileSync(join(FLOWS, `${name}.yaml`), "utf8");
  const steps = text.match(/^- .*/gm) ?? [];
  const longWaits = text.match(/^\s+timeout: 180000$/gm) ?? [];
  // What a loop does counts as often as it goes round.
  const loops = [...text.matchAll(/^- repeat:\n +times: (\d+)\n +commands:\n((?: {6}.*\n)+)/gm)];
  const looped = loops.reduce(
    (sum, [, times, body]) => sum + Number(times) * (body?.match(/^ {6}- /gm)?.length ?? 0),
    0,
  );
  const starts = steps.filter((step) => step.startsWith("- launchApp")).length;
  const minutesMore = Math.max(0, starts - 1) + longWaits.length;
  return 300_000 + 60_000 * minutesMore + 4_000 * Math.max(0, steps.length + looped - 40);
}

/** `notes` in the chats' folder: a Markdown file, a text file and an HTML page. Gives what the text file holds now. */
async function writeNotes(): Promise<() => Promise<string>> {
  const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
  const notes = join(info.launchFolder, "notes");
  await mkdir(notes, { recursive: true });
  await writeFile(
    join(notes, "plan.md"),
    "# Plan for the phone\n\nSee [the other file](other.txt).\n",
  );
  await writeFile(join(notes, "other.txt"), "hello");
  await writeFile(
    join(notes, "page.html"),
    `<!doctype html>
<meta name="viewport" content="width=device-width">
<title>The phone's page</title>
<h1>The phone's page</h1>
<p>Shared from the folder of a chat.</p>
`,
  );
  return () => readFile(join(notes, "other.txt"), "utf8");
}

type Share = { id: string; kind: string; path: string | null; openedBy: string[] };
async function sharesNow(): Promise<Share[]> {
  const list = (await port("SharesPort").list?.({})) as { shares: Share[] };
  return list.shares;
}

const { encodeWav, RATE } = (await import(join(ROOT, "apps/ui/src/voice/wav.ts"))) as {
  encodeWav: (samples: Int16Array) => Uint8Array;
  RATE: number;
};

/** A voice recording as another device leaves it on the server, in these parts. */
async function recordElsewhere(parts: readonly Int16Array[]): Promise<void> {
  const recordingId = crypto.randomUUID();
  const startedAt = Date.now() - 60_000;
  for (const [index, samples] of parts.entries()) {
    const wav = encodeWav(samples);
    await port("SpeechToTextPort").putPiece?.({
      recordingId,
      startedAt,
      index,
      offset: 0,
      data: Buffer.from(wav).toString("base64"),
      size: wav.length,
    });
  }
  await port("SpeechToTextPort").finish?.({ recordingId, pieceCount: parts.length });
}

/** Eight seconds of a tone. */
const tone = (pitch: number): Int16Array =>
  Int16Array.from({ length: 8 * RATE }, (_, at) =>
    Math.round(8_000 * Math.sin((2 * Math.PI * pitch * at) / RATE)),
  );

/** A Mac's own voice saying `words`: the server hears no voice in a tone, and writes nothing out for it. */
async function spoken(words: string): Promise<Int16Array> {
  const file = join(root, "said.wav");
  const said = spawnSync("say", ["-o", file, `--data-format=LEI16@${RATE}`, words], {
    encoding: "utf8",
  });
  if (said.status !== 0) throw new Error(`say: ${said.stderr}`);
  const wav = await readFile(file);
  // The samples are in the chunk named "data", after a few others.
  let at = 12;
  while (at + 8 < wav.length && wav.toString("latin1", at, at + 4) !== "data")
    at += 8 + wav.readUInt32LE(at + 4) + (wav.readUInt32LE(at + 4) % 2);
  const length = Math.min(wav.readUInt32LE(at + 4), wav.length - at - 8);
  return Int16Array.from({ length: Math.floor(length / 2) }, (_, index) =>
    wav.readInt16LE(at + 8 + index * 2),
  );
}

/** Voice input turned on for `run`, with a transcription server that hears `words` in whatever it gets. */
async function withVoice<T>(words: string, run: () => Promise<T>): Promise<T> {
  const asr = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => Response.json({ text: words }),
  });
  const store = port("SpeechToTextPort");
  type Read = { settings: Record<string, unknown>; revision: unknown };
  const set = async (change: Record<string, unknown>) => {
    const now = (await store.settings?.({})) as Read;
    await store.setSettings?.({
      settings: { ...now.settings, ...change },
      expectedRevision: now.revision,
    });
  };
  const servers = [
    {
      id: "sim",
      name: "sim",
      url: `http://127.0.0.1:${asr.port}/v1`,
      api: "transcriptions",
      model: "",
    },
  ];
  await set({ enabled: true, servers });
  try {
    return await run();
  } finally {
    await set({ enabled: false, servers: [] });
    await asr.stop(true);
  }
}

/** Puts a file where the simulator's Files app keeps "On My iPhone": the app group of that name, by its own papers. */
async function putInFiles(name: string, words: string): Promise<void> {
  const groups = join(
    homedir(),
    "Library/Developer/CoreSimulator/Devices",
    udid as string,
    "data/Containers/Shared/AppGroup",
  );
  const own = readdirSync(groups).find((each) => {
    const papers = join(groups, each, ".com.apple.mobile_container_manager.metadata.plist");
    const asked = ["-extract", "MCMMetadataIdentifier", "raw", "-o", "-", papers];
    const read = spawnSync("plutil", asked, { encoding: "utf8" });
    return read.stdout?.trim() === "group.com.apple.FileProvider.LocalStorage";
  });
  if (own === undefined) throw new Error("no place for the Files app's files");
  const folder = join(groups, own, "File Provider Storage");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, name), words);
}

type SentEntry = { type: string; text?: string; images?: unknown[] };
/** The thread the Workbench step made, with its entries. */
async function madeThread(): Promise<{ owner: string; entries: SentEntry[] }> {
  const list = (await port("WorkThreadsPort").list?.({})) as {
    threads: { id: string; title: string; owner: string }[];
  };
  const made = list.threads.find((each) => each.title === "Native check");
  if (made === undefined) throw new Error("the Workbench step's thread is not there");
  const read = (await port("WorkThreadsPort").read?.({ id: made.id })) as { entries: SentEntry[] };
  return { owner: made.owner, entries: read.entries };
}

type Waiting = {
  title: string;
  chat: string;
  ask: string;
  question: { id: string };
  until?: number;
};
/** The questions that wait in the threads named `title`, and those put away. */
async function waitingIn(title: string): Promise<Waiting[]> {
  const read = (await port("WorkThreadsPort").waiting?.({})) as { questions: Waiting[] };
  return read.questions.filter((each) => each.title === title);
}

/**
 * A chat of its own that opens the thread `title` (`opening`: what else it says of it) and asks each of `questions` in it,
 * one ask after another.
 */
async function threadThatAsks(
  title: string,
  questions: readonly Record<string, unknown>[],
  opening: Record<string, unknown> = {},
): Promise<string> {
  const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
  const chat = (await port("ChatSessionPort").open?.({
    folderPath: info.launchFolder,
    start: "new",
  })) as { threadId: string };
  const say = (tool: string, args: unknown) =>
    port("ChatSessionPort").request?.({
      threadId: chat.threadId,
      method: "prompt",
      // Behind the turn before it: on a busy Mac that one still ends as its thread or question is there already.
      params: {
        text: `call_tool ${tool} ${JSON.stringify(args)}`,
        streamingBehavior: "followUp",
      },
    });
  const until = async <T>(read: () => Promise<T | undefined>): Promise<T> => {
    const end = Date.now() + 60_000;
    while (Date.now() < end) {
      const found = await read();
      if (found !== undefined) return found;
      await sleep(500);
    }
    throw new Error(`the chat of "${title}" did not get to its questions`);
  };
  await say("thread_open", { title, kind: "task", text: "Four things to decide", ...opening });
  const id = await until(async () => {
    const list = (await port("WorkThreadsPort").list?.({})) as {
      threads: { id: string; title: string }[];
    };
    return list.threads.find((each) => each.title === title)?.id;
  });
  for (const [at, question] of questions.entries()) {
    await say("thread_ask", { id, questions: [question] });
    await until(async () => ((await waitingIn(title)).length > at ? true : undefined));
  }
  return id;
}

/** The chat that has the thread `id` writes in it, or asks there; waited for until the thread has it. */
async function inThread(
  id: string,
  tool: "thread_update" | "thread_ask",
  args: Record<string, unknown>,
): Promise<void> {
  const list = (await port("WorkThreadsPort").list?.({})) as {
    threads: { id: string; owner: string }[];
  };
  const entries = async () => {
    const read = (await port("WorkThreadsPort").read?.({ id })) as { entries: unknown[] };
    return read.entries.length;
  };
  const before = await entries();
  await port("ChatSessionPort").request?.({
    threadId: list.threads.find((thread) => thread.id === id)?.owner,
    method: "prompt",
    params: {
      text: `call_tool ${tool} ${JSON.stringify({ id, ...args })}`,
      streamingBehavior: "followUp",
    },
  });
  for (const end = Date.now() + 60_000; (await entries()) === before; await sleep(500))
    if (Date.now() > end) throw new Error(`${tool} was not in the thread after a minute`);
}

/** Words that fill more than a phone's screen, with `first` at their top. */
const longWords = (first: string): string =>
  [
    first,
    ...Array.from(
      { length: 14 },
      (_, at) =>
        `**Part ${at + 1}** says in two lines on a phone what was done in it and what came of that.`,
    ),
  ].join("\n\n");

/** The app's own documents on the simulator. */
function documents(): string {
  const app = ["simctl", "get_app_container", udid as string, "app.ompapp.native", "data"];
  return join(spawnSync("xcrun", app, { encoding: "utf8" }).stdout.trim(), "Documents");
}

/** Where the app keeps each chat as it was read last (`readingPlaces.ts`), written as it is left; the newest last. */
function placesRead(): [string, { key: string; into: number }][] {
  return JSON.parse(readFileSync(join(documents(), "reading-places.json"), "utf8"));
}

/** Waits until none of `gone` is in the app's documents (`leaving.ts`), and says what is still there. */
async function cleared(gone: readonly string[]): Promise<string> {
  for (const until = Date.now() + 20_000; ; await sleep(500)) {
    const names = readdirSync(documents()).sort();
    const left = names.filter((name) => gone.includes(name));
    if (left.length === 0) return `kept: ${names.join(", ")}`;
    if (Date.now() > until) throw new Error(`still on the phone: ${left.join(", ")}`);
  }
}
/** Waits until the widget has a list to show, or has none, in the folder it shares with the app (`GlanceStore.swift`). */
async function widgetList(there: boolean): Promise<void> {
  const app = ["simctl", "get_app_container", udid as string, "app.ompapp.native", "groups"];
  // One group a line: its name, then its folder.
  const folders = spawnSync("xcrun", app, { encoding: "utf8" })
    .stdout.split("\n")
    .flatMap((line) => (line.includes("/") ? [line.slice(line.indexOf("/")).trim()] : []));
  for (const until = Date.now() + 20_000; ; await sleep(500)) {
    if (folders.some((folder) => existsSync(join(folder, "glance.json"))) === there) return;
    if (Date.now() > until)
      throw new Error(there ? "the widget got no list" : "the widget still has the server's list");
  }
}
/** What is of a server's chats, whoever ended the pairing. */
const OF_CHATS = ["chat-cache", "thread-cache", "last-seen", "last-chat.json", "status-cache.json"];

interface Told {
  readonly t: string;
  readonly name: string;
  readonly px: number;
  readonly why?: string;
  readonly screen?: string;
}
/** What the app told by itself of things that moved, or that did not fit; without a type, all it told. */
function momentsOf(type?: "jump" | "misfit"): Told[] {
  const folder = join(dirs.logs, "moments");
  const days = existsSync(folder) ? readdirSync(folder) : [];
  return days.flatMap((day) =>
    readFileSync(join(folder, day), "utf8")
      .split("\n")
      .filter((line) => line.includes(type === undefined ? '"ev":"moment"' : `"type":"${type}"`))
      .map((line) => JSON.parse(line)),
  );
}

/**
 * How far what one of `names` begins the name of went, each time it was told of since `before` jumps were; null for never.
 * Another app comes to the front: ours tells at once what it saw then, on a busy Mac some seconds later.
 */
async function wentBy(before: number, ...names: readonly string[]): Promise<string | null> {
  spawnSync("xcrun", ["simctl", "launch", udid as string, "com.apple.Preferences"]);
  for (let waited = 0; waited < 20; waited += 1) {
    await sleep(1_000);
    const told = momentsOf("jump")
      .slice(before)
      .filter((jump) => names.some((name) => jump.name.startsWith(name)));
    if (told.length > 0) return told.map(({ px }) => `${px} points`).join(", ");
  }
  return null;
}
const threadFlung = (before: number) => wentBy(before, "thread: the text went back");

/** Where something stands: its upper and lower edge, in points from the screen's top. */
interface Edges {
  readonly top: number;
  readonly bottom: number;
}

/** The lowest thing the screen shows now by each of these names. */
function edgesOf(...named: readonly RegExp[]): (Edges | null)[] {
  interface Shown {
    readonly attributes?: Readonly<Record<string, string>>;
    readonly children?: readonly Shown[];
  }
  const { stdout } = spawnSync("maestro", ["--device", udid as string, "hierarchy"], {
    encoding: "utf8",
    timeout: 120_000,
  });
  const lowest: (Edges | null)[] = named.map(() => null);
  const look = ({ attributes = {}, children = [] }: Shown): void => {
    const edges = /\[-?\d+,(-?\d+)\]\[-?\d+,(-?\d+)\]/.exec(attributes.bounds ?? "");
    const [top, bottom] = [Number(edges?.[1]), Number(edges?.[2])];
    const words = [attributes.text ?? "", attributes.accessibilityText ?? ""];
    named.forEach((name, at) => {
      if (edges !== null && words.some((said) => name.test(said)) && top > (lowest[at]?.top ?? -1))
        lowest[at] = { top, bottom };
    });
    children.forEach(look);
  };
  look(JSON.parse(stdout.slice(stdout.indexOf("{"))) as Shown);
  return lowest;
}

/**
 * The app opened again, and how far over its message box the chat ends then: right over it. With the heights of its
 * other rows guessed too high the list held up to half a screen of room there, on the phone and the iPad (Dec 27).
 */
const opensAtItsEnd = (): string =>
  `${flow("open-end")}it ends ${endOverBox()} points over the box`;

/** How far over its message box the chat on the screen ends: a gap, or it stands too high. */
function endOverBox(): number {
  const [last, box] = edgesOf(/^Copy reply$/, /^Message /);
  if (last == null || box == null) throw new Error("no reply over a message box");
  const over = box.top - last.bottom;
  if (over > 80) throw new Error(`it ends ${over} points over the message box`);
  return over;
}

/** What moved under someone who did not touch it, for whoever reads the report. */
const movedByItself = (): string[] =>
  momentsOf("jump")
    .filter(({ px }) => px >= 100)
    .map(({ t, name, px, why }) => `- ${t.slice(11, 19)} ${name}: ${px} points (${why ?? ""})`);

/** A build Mac (3 cores) busier than this misses touches and takes a minute to start a chat. */
const SWAMPED_LOAD = 100;
/** Waits until the Mac is no longer swamped, two minutes at most. */
function calmDown(): void {
  const until = Date.now() + 120_000;
  while ((loadavg()[0] ?? 0) > SWAMPED_LOAD && Date.now() < until) spawnSync("sleep", ["5"]);
}

/** What Maestro keeps of each run: a folder by its time, with the simulator's log of each flow. */
const MAESTRO_RUNS = join(homedir(), ".maestro/tests");
/** A file of flow `name` in the last run: Maestro keeps each run's in a folder of its own. */
const keptOf = (name: string, file: string): string =>
  join(MAESTRO_RUNS, readdirSync(MAESTRO_RUNS).sort().at(-1) ?? "", name, file);
/**
 * Whether the simulator itself lost the lift of a finger as the flow ran last: it calls that touch off, and the app hears
 * of no press. Three times in two whole checks (2026-12-29), each the first touch of a flow that does not start the app;
 * twice in a row in another (2026-12-30), so such a flow is given `LOST_PRESSES` more tries.
 */
const LOST_PRESSES = 3;
function pressLost(name: string): boolean {
  const kept = keptOf(name, "logs/device-simulator.log");
  return existsSync(kept) && readFileSync(kept).includes("canceling paths contacts: [pathIndex");
}

/** Runs one Maestro flow on the simulator, its screenshots going to the output folder. A flow that hangs to its
 * time limit (Maestro's iOS driver stuck on a tap, seen 2026-12-01 with the button on screen) runs once more, as does
 * one Maestro itself crashed in (a stack trace and no failed step, seen 2026-12-02), one that failed as the simulator lost
 * a press, and one that failed on a swamped Mac (2026-12-22: a long press that opened nothing at load 277, a chat that
 * took 81 s to start at 331), once it calmed down: a fault of the app's own fails again. Each stays in the report. One
 * that hangs after its last step completed, none failed (Maestro not exiting, seen in run 46826536840), passed. */
function flow(name: string, env: Record<string, string> = {}, tries = 2): string {
  const limit = flowLimitMs(name);
  const args = ["--device", udid as string, "test", join(FLOWS, `${name}.yaml`)];
  for (const [key, value] of Object.entries(env)) args.push("-e", `${key}=${value}`);
  let hung = "";
  for (let attempt = 1; ; attempt++) {
    const run = spawnSync("maestro", args, { cwd: OUT, encoding: "utf8", timeout: limit });
    const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
    void appendFile(join(OUT, "maestro.log"), `---- ${name} (attempt ${attempt})\n${output}\n`);
    const timedOut = (run.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
    const lastLine = output.trim().split("\n").at(-1) ?? "";
    const last = lastStepWords(name);
    if (
      timedOut &&
      last !== null &&
      !/\.\.\. FAILED/.test(output) &&
      lastLine.includes(last) &&
      lastLine.endsWith("COMPLETED")
    )
      return `${hung}Maestro did not exit after flow ${name} ended; its every step completed. `;
    if (timedOut && attempt < tries) {
      hung = `flow ${name} hung for ${limit / 1000} s at: ${lastLine}; retried. `;
      continue;
    }
    const crashed =
      run.status !== 0 && !/\.\.\. FAILED/.test(output) && /\n\s+at maestro\./.test(output);
    if (crashed && attempt < tries) {
      hung = `Maestro crashed in flow ${name}; retried. `;
      continue;
    }
    if (run.status !== 0 && attempt <= LOST_PRESSES && pressLost(name)) {
      hung = `the simulator lost a press in flow ${name}; retried. `;
      continue;
    }
    const load = loadavg()[0] ?? 0;
    if (run.status !== 0 && attempt < tries && load > SWAMPED_LOAD) {
      const failed = output.split("\n").find((line) => line.includes("... FAILED")) ?? lastLine;
      hung = `flow ${name} failed at load ${Math.round(load)} (${failed.trim()}); retried. `;
      calmDown();
      continue;
    }
    if (run.status !== 0) throw new Error(`${hung}flow ${name} failed:\n${output.slice(-2000)}`);
    return hung;
  }
}

/**
 * `SIM_PART=2/4` runs the second of the four blocks of steps below, so four simulators share the checks (under an
 * hour each instead of three and a half on one); unset, every step runs. Each block is a run of steps in their order,
 * so a step still finds what the steps before it in its block made; each pairs first, on its own server. A block starts
 * at the step whose name begins with its entry here, balanced on the steps' times in run 52574116635. `SIM_PART=ipad`
 * runs the iPad's own steps instead, on an iPad, `SIM_PART=line` those over a bad line (`SIM_LINE`, or `evening`), and
 * `SIM_PART=robot` a robot that uses the app by itself (`robot.ts`), `SIM_MINUTES` long, with `SIM_SEED`'s choices.
 * With `SIM_ONLY=<words>`, of those steps only the ones whose name holds the words (or some of them, `these|those`),
 * after the pairing: a check that was mended, run again without the rest of its part; `SIM_TIMES=<n>` runs each of them
 * so often, one that fails now and then.
 */
const PART_STARTS = [
  "pairs with a one-time code",
  "F9: ",
  "F15: ",
  "the server restarts mid-reply",
];
const onIpad = process.env.SIM_PART === "ipad";
const onLine = process.env.SIM_PART === "line";
const byRobot = process.env.SIM_PART === "robot";
const part = (() => {
  const asked = process.env.SIM_PART;
  if (asked === undefined || asked === "" || onIpad || onLine || byRobot) return null;
  const [mine, of] = asked.split("/").map(Number);
  if (of !== PART_STARTS.length || mine === undefined || !(mine >= 1 && mine <= of)) {
    console.error(`SIM_PART=${asked}: give n/${PART_STARTS.length}`);
    process.exit(2);
  }
  return mine;
})();
const only = process.env.SIM_ONLY ?? "";
const times = Number(process.env.SIM_TIMES || 1);
/** Sets the films of a step's second time apart from its first's, and so on. */
let turn = "";
let block = 1;

const results: { name: string; ok: boolean; note: string }[] = [];
/** Set when this run's pairing failed: every step after it needs the app paired, so they are not run. */
let unpaired = false;
async function step(name: string, run: () => Promise<string | undefined>): Promise<void> {
  // The iPad's own steps on an iPad, those over a bad line and the robot's in their own parts, the others on an iPhone.
  if (name.startsWith("iPad: ") !== onIpad || name.startsWith("Line: ") !== onLine) return;
  if (name.startsWith("Robot: ") !== byRobot) return;
  const starts = PART_STARTS.findIndex((first) => name.startsWith(first));
  if (starts > 0) block = starts + 1;
  // Pairing comes first in every block: each runs on its own server and simulator.
  if (part !== null && starts !== 0 && block !== part) return;
  const apart = onIpad || onLine || byRobot;
  const pairs = starts === 0 || (apart && results.length === 0);
  if (!pairs && !only.split("|").some((words) => name.includes(words))) return;
  if (unpaired) {
    results.push({ name, ok: false, note: "not run: the app did not pair in this run" });
    return;
  }
  for (let time = 1; time <= (pairs ? 1 : times); time++) {
    turn = time === 1 ? "" : `-${time}`;
    log("STEP", `${name}${turn}`);
    try {
      const note = (await run()) ?? "";
      results.push({ name, ok: true, note });
      log("  ok", note);
    } catch (error) {
      const note = error instanceof Error ? error.message : String(error);
      results.push({ name, ok: false, note });
      log("  FAILED", note);
      if (starts === 0 || (apart && results.length === 1)) unpaired = true;
      spawnSync("xcrun", [
        "simctl",
        "io",
        udid as string,
        "screenshot",
        join(OUT, `failed-${results.length}.png`),
      ]);
    }
  }
}

/**
 * Runs a flow after the look changed and looks at the page it ends on: `right` says whether its background is the new
 * theme's. The app shows a theme it hears just after its start at once, and one it hears later (a swamped Mac) from the
 * next start, so the flow may run once more. Its last page's name alone said nothing: the look named a theme that was
 * not shown. The clock at the top has to stand out from the page: it was white on a light one's.
 */
async function inTheme(run: () => string, right: (page: Rgb) => boolean): Promise<string> {
  let said = "";
  for (let again = 0; ; again++) {
    said += run();
    const file = join(root, `theme-${Date.now()}.png`);
    spawnSync("xcrun", ["simctl", "io", udid as string, "screenshot", file]);
    const at = await pictureOf(file);
    // The page's left edge, clear of its cards; a line between two rows may lie on one of the three.
    const [, page] = [0.35, 0.5, 0.65].map((y) => at(0.01, y)).sort(([a], [b]) => a - b);
    const words = `the page's background is rgb(${page})`;
    if (page !== undefined && right(page)) {
      if (!clockShows(at, page))
        throw new Error(`${said}${words}, and the clock is not to be read on it`);
      return `${said}${words}`;
    }
    if (again === 1) throw new Error(`${said}not in the theme chosen: ${words}`);
    said += `not in it at first (${words}). `;
  }
}

/** Whether iOS's clock, at the top left, stands out from the page behind it. */
function clockShows(at: (x: number, y: number) => Rgb, page: Rgb): boolean {
  for (let y = 0.03; y < 0.047; y += 0.001)
    for (let x = 0.13; x < 0.24; x += 0.002)
      if (at(x, y).some((value, channel) => Math.abs(value - (page[channel] ?? 0)) > 120))
        return true;
  return false;
}

/** The phone's own text size (Settings → Display); it starts at `large`. */
const textSize = (size: string) =>
  spawnSync("xcrun", ["simctl", "ui", udid as string, "content_size", size]);

/** Runs a break-it check with a video of the simulator's screen (`video-<name>.mp4`), to see jumps, not only results. */
async function recorded(name: string, run: () => Promise<string>): Promise<string> {
  const video = spawn(
    "xcrun",
    [
      "simctl",
      "io",
      udid as string,
      "recordVideo",
      "--codec=h264",
      "--force",
      join(OUT, `video-${name}${turn}.mp4`),
    ],
    { stdio: "ignore" },
  );
  await new Promise((done) => setTimeout(done, 1_500));
  try {
    return await run();
  } finally {
    const ended = new Promise((done) => video.once("exit", done));
    video.kill("SIGINT");
    await ended;
  }
}
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The share of a part of the screen (from `top` on, `high` of it) that is not the same in two pictures of it. */
function changedIn(
  first: (x: number, y: number) => Rgb,
  page: (x: number, y: number) => Rgb,
  top: number,
  high: number,
): number {
  const [across, down] = [120, 240];
  let changed = 0;
  for (let i = 0; i < across * down; i++) {
    const x = ((i % across) + 0.5) / across;
    const y = top + (high * (Math.floor(i / across) + 0.5)) / down;
    const [was, now] = [first(x, y), page(x, y)];
    if (was.some((value, channel) => Math.abs(value - (now[channel] ?? 0)) > 24)) changed++;
  }
  return changed / (across * down);
}

/**
 * How much of a page nobody touches changes by itself: the largest share of it that is not as in the first of eight
 * pictures (`<name>-<n>.png`), taken one right after another; iOS's clock and the home bar aside.
 */
async function movesAtRest(name: string): Promise<number> {
  const pages: ((x: number, y: number) => Rgb)[] = [];
  for (let n = 1; n <= 8; n++) {
    const file = join(OUT, `${name}-${n}.png`);
    spawnSync("xcrun", ["simctl", "io", udid as string, "screenshot", file]);
    pages.push(await pictureOf(file));
  }
  const [first, ...later] = pages;
  if (first === undefined) return 0;
  return Math.max(...later.map((page) => changedIn(first, page, 0.08, 0.88)));
}

/** Pairs, each try with a code of its own: a code works once, and a swamped app can use it and not get to its chats. */
async function pairWith(server: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const { code } = (await own("/pair/new-code", {})) as { code: string };
    try {
      const hung = flow("pair", { SERVER: server, CODE: code }, 1);
      return attempt === 1 ? hung : `paired at the second try. ${hung}`;
    } catch (failure) {
      if (attempt === 2 || (loadavg()[0] ?? 0) <= SWAMPED_LOAD) throw failure;
      calmDown();
    }
  }
}

await step("pairs with a one-time code and connects with its key", async () => {
  const hung = await pairWith(ready.url);
  const list = (await own("/pair/devices")) as { devices: { id: string; kind: string }[] };
  const paired = list.devices.filter((device) => device.kind === "iphone-app");
  if (paired.length === 0) throw new Error(`${hung}no iPhone device listed`);
  return `${hung}device ${paired.at(-1)?.id}`;
});

await step("lists the chats newest first, opens one and swipes back", async () => {
  return flow("list");
});

await step("a chat opens with its end on the message box", async () => opensAtItsEnd());

await step("a long chat's end stays on the message box as the type gets smaller", async () => {
  const hung = flow("long-end");
  try {
    textSize("extra-extra-extra-large");
    await sleep(3_000);
    textSize("medium");
    await sleep(3_000);
    return `${hung}it ends ${endOverBox()} points over the box`;
  } finally {
    textSize("large");
  }
});

await step("opens a long chat at its end and loads its start while scrolling up", async () => {
  return flow("long");
});

await step(
  "a tap on the clock and hard flicks take a long chat up as its older messages come in, and none of it stays empty (video-long-top)",
  () => recorded("long-top", async () => flow("long-top")),
);

await step(
  "a chat left higher up opens there again, with nothing else pulling at its text",
  async () =>
    recorded("left-higher", async () => {
      const [from, told] = [new Date().toISOString(), reportsTold(dirs.logs)];
      const hung = flow("left-higher");
      // The app tells what moved once a minute, and at once as it leaves the front.
      for (const until = Date.now() + 90_000; reportsTold(dirs.logs) === told; await sleep(1_000))
        if (Date.now() > until) throw new Error(`${hung}the app told nothing of its use`);
      await sleep(5_000);
      const moved = momentsOf("jump").filter(
        ({ t, name }) => t >= from && /^(chat: |the )/.test(name),
      );
      if (moved.length > 0)
        throw new Error(hung + moved.map(({ name, px }) => `${name} (${px} points)`).join("; "));
      return `${hung}three openings, nothing moved`;
    }),
);

await step("starts a new chat, sends a message and shows the answer", async () => {
  const hung = flow("send");
  await chatHolds("hello from the native app", "pong");
  return `${hung}omp answered pong`;
});

await step("queues a message while omp answers; Stop brings it back into the box", async () => {
  return flow("queue");
});

await step("answers omp's question form; omp goes on with the answer", async () => {
  const hung = flow("ask");
  await chatHolds("ask_user please", "SQLite");
  return `${hung}omp got SQLite`;
});

await step(
  "words of your own for omp's question outlive a tap on an option beside them",
  async () => {
    const hung = flow("ask-own");
    await chatHolds("ask_user once more", "MySQL for now, later");
    return `${hung}omp got the words`;
  },
);

await step(
  "Workbench: a chat's thread, its question answered and a reply sent from the phone",
  async () => {
    const hungOpen = flow("wb-open");
    const list = (await port("WorkThreadsPort").list?.({})) as {
      threads: { id: string; title: string }[];
    };
    const thread = list.threads.find((each) => each.title === "Native check");
    if (thread === undefined) throw new Error("the chat's thread was not opened");
    // The page's bar has all a thread can have: waiting, a kind, how far it is, more tags than fit (`thread-question`).
    const far = {
      id: thread.id,
      progress: { done: 4, total: 6 },
      tags: ["phone", "pictures", "workbench"],
    };
    await port("ChatSessionPort").request?.({
      threadId: (await madeThread()).owner,
      method: "prompt",
      params: {
        text: `call_tool thread_update ${JSON.stringify(far)}`,
        streamingBehavior: "followUp",
      },
    });
    const ask = {
      id: thread.id,
      questions: [
        {
          id: "way",
          type: "decide",
          question: "Which way?",
          options: [{ label: "Left" }, { label: "Right" }],
          multi: false,
        },
      ],
    };
    const hungAnswer = flow("wb-answer", { ASK: `call_tool thread_ask ${JSON.stringify(ask)}` });
    const read = (await port("WorkThreadsPort").read?.({ id: thread.id })) as {
      entries: { type: string; text?: string; answer?: { picked: string[]; typed?: string } }[];
    };
    // Written in Other… after a choice was picked: the words alone.
    const answered = read.entries.some(
      ({ answer }) => answer?.typed === "Straight on" && answer.picked.length === 0,
    );
    const replied = read.entries.some(
      (entry) => entry.type === "message" && entry.text === "Looks good from the phone",
    );
    if (!answered || !replied) throw new Error(`thread holds answer ${answered}, reply ${replied}`);
    return `${hungOpen}${hungAnswer}thread ${thread.id}`;
  },
);

await step(
  "Workbench: a thread's box: ＋ with a photo that goes with the message, ⚡ with what was sent there",
  async () => {
    const hung = flow("wb-box");
    const sent = (await madeThread()).entries.find(
      (entry) => entry.text?.includes("with a picture from the thread") === true,
    );
    if (sent?.images?.length !== 1)
      throw new Error(`${hung}the message holds ${sent?.images?.length ?? "no"} pictures`);
    return `${hung}the picture is in the thread`;
  },
);

await step(
  "Workbench: a word the keyboard corrects as the message goes does not bring the text back into the box",
  async () => {
    const hung = flow("wb-late-word");
    await sleep(1_000);
    const { entries } = await madeThread();
    const sent = entries.flatMap(({ text = "" }) =>
      /^real pairs|and one more/i.test(text) ? [text] : [],
    );
    if (sent.length !== 2 || sent[1]?.toLowerCase() !== "and one more")
      throw new Error(`${hung}the thread holds ${JSON.stringify(sent)}`);
    return `${hung}"${sent[0]}" went once, and what was written next by itself`;
  },
);

await step(
  "Workbench: a file sent in a thread is in its chat's own folder, named in the message, and opens from there",
  async () => {
    await putInFiles("sim-note.txt", "A note from the phone");
    const hung = flow("wb-file");
    const { owner, entries } = await madeThread();
    const sent = entries.find((entry) => entry.text?.startsWith("read this file") === true);
    if (sent?.text?.includes("local://sim-note.txt") !== true)
      throw new Error(`${hung}the message does not name the file: ${sent?.text}`);
    const own = (await port("PasteFileStore").folder?.({ threadId: owner })) as { folder: string };
    const held = await readFile(join(own.folder, "sim-note.txt"), "utf8");
    if (held !== "A note from the phone") throw new Error(`${hung}the folder holds "${held}"`);
    return `${hung}in the chat's folder`;
  },
);

await step(
  "Workbench: the mic of a thread's box opens the big voice display; a recording's words land in the box",
  () =>
    withVoice("said on another device", async () => {
      spawnSync("xcrun", [
        "simctl",
        "privacy",
        udid as string,
        "grant",
        "microphone",
        "app.ompapp.native",
      ]);
      await recordElsewhere([await spoken("These words were said on another device.")]);
      // A flow holds this process while it runs, and the stand-in server with it: the words are written out before.
      for (const end = Date.now() + 60_000; ; await sleep(200)) {
        const list = (await port("SpeechToTextPort").list?.({})) as {
          recordings: { text: string }[];
        };
        if (list.recordings.some((each) => each.text === "said on another device")) break;
        if (Date.now() > end) throw new Error("the recording's words did not come in 60 s");
      }
      return flow("wb-voice");
    }),
);

await step(
  "Workbench: every question that waits, one at a time, a chat's own from the chat: picked, written, skipped, put away, and the end; what is to do yourself apart, until it is said to need something else",
  async () => {
    const title = "One at a time";
    const id = await threadThatAsks(title, [
      {
        id: "way",
        type: "decide",
        question: "Which way first?",
        context:
          "Both ways lead to the same place. **Left** is shorter and has the steps; **right** goes around and is flat.",
        options: [
          { label: "Left", description: "Shorter, with steps" },
          { label: "Right", description: "Longer and flat" },
        ],
        multi: false,
        recommended: 0,
      },
      {
        id: "which",
        type: "decide",
        question: "Which of them?",
        options: [{ label: "One" }, { label: "Two" }, { label: "Three" }],
        multi: true,
      },
      {
        id: "name",
        type: "tell",
        question: "What should it be called?",
        options: [],
        multi: false,
      },
      {
        id: "ship",
        type: "decide",
        question: "Ship it today?",
        options: [{ label: "Yes" }, { label: "No" }],
        multi: false,
      },
      {
        id: "ring",
        type: "do",
        question: "Does it ring on your own phone?",
        context: "Open the app, lock the phone and wait for a minute.",
        options: [{ label: "It rings" }, { label: "It does not" }],
        multi: false,
      },
    ]);
    // Another chat's question is among the dashboard's, not among this chat's.
    const other = await threadThatAsks("Another chat's", [
      {
        id: "other",
        type: "decide",
        question: "Is this another chat's?",
        options: [{ label: "It is" }],
        multi: false,
      },
    ]);
    const hungChat = flow("wb-round-chat");
    await port("WorkThreadsPort").setState?.({ id: other, state: "closed" });
    const hung = hungChat + flow("wb-round");
    const read = (await port("WorkThreadsPort").read?.({ id })) as {
      entries: {
        type: string;
        questionId?: string;
        answer?: { picked: string[]; typed?: string; skipped: boolean };
      }[];
    };
    const got = Object.fromEntries(
      read.entries.flatMap(({ questionId, answer }) =>
        questionId === undefined || answer === undefined ? [] : [[questionId, answer]],
      ),
    );
    const wrong = [
      got.way?.picked.join() === "Right" ? "" : "the choice",
      got.which?.picked.join() === "One,Three" && got.which.typed === "Four" ? "" : "the picks",
      got.name?.skipped === true ? "" : "the skip",
      got.ship === undefined ? "" : "the one put away",
    ].filter((each) => each !== "");
    if (wrong.length > 0)
      throw new Error(
        `${hung}the thread does not hold ${wrong.join(", ")}: ${JSON.stringify(got)}`,
      );
    const waiting = await waitingIn(title);
    const away = waiting.find((each) => each.question.id === "ship");
    const others = waiting.filter((each) => each !== away).map((each) => each.question.id);
    if (away === undefined || others.join() !== "ring" || !((away.until ?? 0) > Date.now()))
      throw new Error(`${hung}waiting: ${JSON.stringify(waiting)}`);
    return `${hung}put away until ${new Date(away.until ?? 0).toISOString()}`;
  },
);

await step(
  "Workbench: a question with a long reason stands still, cut to its first lines; More opens the rest",
  async () => {
    const id = await threadThatAsks("A long reason", [
      {
        id: "disk",
        type: "decide",
        question: "Which disk goes first?",
        context: [
          "The two disks hold the same files, and one of them has to leave the computer this week, so that the new one fits.",
          "- **The old one** has run for six years. It is slower, and it says itself that it will not last much longer.",
          "- **The small one** is quick, but nearly full: what stands on it has to be copied somewhere before it can go.",
          "My pick is the old one. Nothing has to be copied for it, and the computer stands still for ten minutes at most.",
          "Either way the backup of tonight is waited for. This is where the reason ends.",
        ].join("\n\n"),
        options: [{ label: "The old one" }, { label: "The small one" }],
        multi: false,
        recommended: 0,
      },
    ]);
    const opened = flow("wb-reason");
    const moved = await movesAtRest("reason-rest");
    if (moved > 0.002)
      throw new Error(`${opened}${(moved * 100).toFixed(1)} % of the page changes by itself`);
    const answered = flow("wb-reason-more");
    const read = (await port("WorkThreadsPort").read?.({ id })) as {
      entries: { answer?: { picked: string[] } }[];
    };
    const picked = read.entries.flatMap(({ answer }) => answer?.picked ?? []).join();
    if (picked !== "The old one") throw new Error(`${answered}the answer is "${picked}"`);
    return `${opened}${answered}${(moved * 100).toFixed(2)} % of the page changed at rest`;
  },
);

await step(
  "Workbench: a question that goes ahead by itself says when, comes last, and Wait for me keeps it",
  async () => {
    const id = await threadThatAsks("On its own", [
      {
        id: "logs",
        type: "decide",
        question: "Move the old logs away?",
        options: [{ label: "Move them" }, { label: "Leave them" }],
        multi: false,
        recommended: 0,
        after: "24h",
        undo: "They go back from the folder archive.",
      },
    ]);
    const hung = flow("wb-clock");
    const read = (await port("WorkThreadsPort").read?.({ id })) as {
      entries: { answer?: { picked: string[] } }[];
    };
    const picked = read.entries.flatMap(({ answer }) => answer?.picked ?? []);
    if (picked.join() !== "Leave them")
      throw new Error(`${hung}the thread holds ${JSON.stringify(picked)}`);
    return `${hung}answered by hand`;
  },
);

// ---- The omp app's features, one by one (screenshots f<n>-*) -----------------------------------------------------

await step(
  "F1: the ＋ sheet shows the model, thinking and plan mode; the model menu searches",
  async () => flow("f1-sheet"),
);

await step(
  "F2: ＋ offers photos, the camera and files; a picked photo goes with the message",
  async () => flow("f2-attach"),
);

await step(
  "F3: a chat's menu pins it under Pinned and unpins it; it offers Rename, Add to the to-do list and Delete",
  async () => flow("f3-menu"),
);

await step(
  "F4: Edit on your own message goes back to just before it, its text in the box",
  async () => flow("f4-edit"),
);

await step(
  "gestures: a swipe right anywhere opens the chat list, a swipe left closes it; in Workbench it goes back",
  async () => flow("g-swipes"),
);

await step(
  "gestures: two quick, slanted swipes go from the panel to the chat list (video-two-swipes)",
  () => recorded("two-swipes", async () => flow("two-swipes")),
);

await step(
  "gestures: a slanted swipe opens a row of the chat list, one back shuts it, and one over it shuts the list",
  async () => flow("row-swipes"),
);

await step(
  "gestures: a sideways swipe that starts on a wide table is the table's; neither the chat list nor the panel opens",
  async () => flow("g-table-swipes"),
);

await step(
  "F5: a failed request is one strip with Retry, Copy error and Switch model (which opens All models)",
  async () => flow("f5-failure"),
);

await step(
  "F6: / lists omp's commands and a tap puts one in the box; @ lists the folder's files",
  async () => flow("f6-menus"),
);

await step(
  "F7: a queued message shows as a row and Edit takes it back; Pause and Resume; touch and hold ↑ queues for later",
  async () => flow("f7-queue"),
);

await step(
  "F7: above the box the pause and the to-do list share a row, a waiting message has one, all in one row with the keyboard up; a tap on the pause resumes",
  async () => {
    const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
    const chat = (await port("ChatSessionPort").open?.({
      folderPath: info.launchFolder,
      start: "new",
    })) as { threadId: string };
    const ask = async (method: string, params: Record<string, unknown>) =>
      port("ChatSessionPort").request?.({ threadId: chat.threadId, method, params });
    const say = (text: string) => ask("prompt", { text, streamingBehavior: "followUp" });
    await say("rows above the box");
    const tasks = ["Read the log of the night", "Mend what it shows", "Say what it was"];
    await say(`call_tool todo ${JSON.stringify({ op: "init", items: tasks })}`);
    await say("slow_tool 600 please");
    // The to-do list is there and the long step runs: only then does a message wait and a pause hold.
    for (const end = Date.now() + 60_000; ; await sleep(500)) {
      const state = (await ask("get_state", {})) as {
        todoPhases?: unknown[];
        queuedMessageCount?: number;
      };
      if ((state.todoPhases?.length ?? 0) > 0 && state.queuedMessageCount === 0) break;
      if (Date.now() > end) throw new Error("the chat did not get to its long step in 60 s");
    }
    await say("And then say what you found");
    await ask("pause", {});
    try {
      return flow("f7-above-keys") + flow("f7-above");
    } finally {
      await ask("resume", {}).catch(() => undefined);
      await ask("abort", {}).catch(() => undefined);
    }
  },
);

await step(
  "F7: a chat paused until a time, with a to-do list and a subagent: each count stands whole, in the largest type too",
  async () => {
    const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
    const chat = (await port("ChatSessionPort").open?.({
      folderPath: info.launchFolder,
      start: "new",
    })) as { threadId: string };
    const ask = async (method: string, params: Record<string, unknown>) =>
      port("ChatSessionPort").request?.({ threadId: chat.threadId, method, params });
    const say = (text: string) => ask("prompt", { text, streamingBehavior: "followUp" });
    await say("counts above the box");
    await say("spawn_subagent please");
    const items = Array.from({ length: 23 }, (_, at) => `Mend what it shows, ${at + 1}`);
    items.unshift("Read the log of the night");
    await say(`call_tool todo ${JSON.stringify({ op: "init", items })}`);
    for (const end = Date.now() + 90_000; ; await sleep(500)) {
      const state = (await ask("get_state", {})) as {
        todoPhases?: unknown[];
        isStreaming?: boolean;
      };
      if ((state.todoPhases?.length ?? 0) > 0 && state.isStreaming === false) break;
      if (Date.now() > end) throw new Error("the chat had no to-do list in 90 s");
    }
    const inHours = (hours: number) =>
      new Date(Date.now() + hours * 3_600_000).toTimeString().slice(0, 5);
    const rule = { fiveHourAt: null, weeklyAt: null, paceAt: null, enabled: true };
    await port("ChatSessionPort").setUsageRule?.({
      ...rule,
      id: "above",
      name: "At night",
      chats: [chat.threadId],
      hours: { from: inHours(-1), to: inHours(2) },
    });
    const size = (value: string) =>
      spawnSync("xcrun", ["simctl", "ui", udid as string, "content_size", value]);
    try {
      const usual = flow("f7-above-counts", { NAME: "f7-above-counts" });
      size("accessibility-extra-extra-extra-large");
      return usual + flow("f7-above-counts", { NAME: "f7-above-counts-large" });
    } finally {
      size("large");
      await port("ChatSessionPort").removeUsageRule?.({ id: "above" });
    }
  },
);

await step(
  "F8: ⚡ quick prompts in the keyboard's place: a tap sends one; Sent puts an earlier message back in the box",
  async () => flow("f8-quick"),
);

await step(
  "F9: the chat's details (Usage, Subagents, Progress, Jobs, Questions); /btw asks a side question and shows it there",
  async () => flow("f9-details"),
);

await step(
  "F9: a chat requests the person's own browser, in the chat and on its card in the details; Deny takes both away",
  async () => {
    const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
    await port("BrowserPort").setTarget?.({ target: "edge" });
    try {
      const chat = (await port("ChatSessionPort").open?.({
        folderPath: info.launchFolder,
        start: "new",
      })) as { threadId: string };
      const say = (text: string) =>
        port("ChatSessionPort").request?.({
          threadId: chat.threadId,
          method: "prompt",
          params: { text, streamingBehavior: "followUp" },
        });
      await say("look at my mail rules");
      const code = `await browser.open({ name: "mail", url: "https://mail.test/rules" });`;
      await say(`call_tool eval ${JSON.stringify({ language: "js", code, timeout: 120 })}`);
      return flow("f9-own-browser");
    } finally {
      await port("BrowserPort").setTarget?.({ target: "off" });
    }
  },
);

await step(
  "M11: the details slide in from the right (a swipe left, the button) and out (a swipe right, ✕); a swipe right still opens the chats",
  // On video: with the keyboard gone and the panel in, the chat's text was told to go back and forth (Dec 24).
  () => recorded("details", async () => flow("m11-right-panel")),
);

await step(
  "F10: Workbench in full: New thread, its kind, a tag, Close, the Closed tab, a thread from the box, and the search",
  async () => flow("f10-workbench"),
);

await step(
  "gestures: a slanted swipe opens a row of Workbench, one back shuts it, and one over it shuts the panel",
  async () => flow("panel-row-swipes"),
);

await step(
  "Workbench comes in beside the chat's open keyboard with its box at its place (video-wb-over-keyboard)",
  () =>
    recorded("wb-over-keyboard", async () => {
      const before = momentsOf("jump").length;
      const hung = flow("wb-over-keyboard");
      const moved = await wentBy(before, "message box (workbench");
      if (moved !== null) throw new Error(`${hung}its box moved by itself: ${moved}`);
      return hung;
    }),
);

await step(
  "⚡ and ＋ closed for a keyboard that is slow to come: the box keeps its place (video-late-keyboard)",
  () =>
    recorded("late-keyboard", async () => {
      const before = momentsOf("jump").length;
      // A Mac with too much to do: the keyboard comes a second late, as on a phone or an iPad with its hands full.
      const busy = Array.from({ length: 10 }, () => spawn("yes", { stdio: "ignore" }));
      let hung: string;
      try {
        hung = flow("late-keyboard");
      } finally {
        for (const each of busy) each.kill("SIGKILL");
      }
      const moved = await wentBy(before, "message box (chat, its bottom");
      if (moved !== null) throw new Error(`${hung}the box moved by itself: ${moved}`);
      return hung;
    }),
);

await step(
  "F11: Files: a folder, a Markdown file rendered and as source, a text file edited and saved, a delete taken back",
  async () => {
    const written = await writeNotes();
    const output = flow("f11-files");
    const saved = await written();
    if (!saved.includes("edited from the phone"))
      throw new Error(`other.txt holds "${saved}" after the save`);
    return output;
  },
);

await step(
  "F11: a PDF, a Word, a PowerPoint and an Excel file show their pages; a link in one opens in Safari, and the page is back",
  async () => {
    const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
    const papers = join(info.launchFolder, "papers");
    // Who asked for what: the letter names a picture here (`documents/letter.docx`), the paper is a link.
    const asked: { path: string; safari: boolean }[] = [];
    const elsewhere = Bun.serve({
      port: 47_921,
      fetch(request) {
        const safari = / Safari\//.test(request.headers.get("user-agent") ?? "");
        asked.push({ path: new URL(request.url).pathname, safari });
        return new Response("<h1>Elsewhere</h1>", { headers: { "content-type": "text/html" } });
      },
    });
    const colours: readonly [file: string, colour: Rgb][] = [
      ["letter.docx", [25, 165, 91]],
      ["slides.pptx", [40, 88, 200]],
      ["table.xlsx", [200, 100, 40]],
      ["paper.pdf", [150, 40, 150]],
    ];
    await mkdir(papers, { recursive: true });
    for (const [file, colour] of colours)
      await writeFile(
        join(papers, file),
        file.endsWith(".pdf")
          ? plainPdf(colour, `http://127.0.0.1:${elsewhere.port}/from-the-paper`)
          : await readFile(join(import.meta.dirname, "documents", file)),
      );
    const seen = async (file: string, colour: Rgb): Promise<number> => {
      const shot = join(OUT, `f11-shown-${file}.png`);
      spawnSync("xcrun", ["simctl", "io", udid as string, "screenshot", shot]);
      return shareOf(await pictureOf(shot), colour);
    };
    try {
      let said = flow("f11-papers");
      const drawn: string[] = [];
      for (const [file, colour] of colours) {
        said += flow("f11-paper", { FILE: file });
        // Drawn by another program of iOS's, a moment after its room is there.
        let share = 0;
        for (const until = Date.now() + 20_000; share < 0.02 && Date.now() < until; ) {
          await sleep(1_000);
          share = await seen(file, colour);
        }
        if (share < 0.02)
          throw new Error(
            `${said}${file} is not drawn: ${Math.round(share * 100)} % of its colour`,
          );
        drawn.push(`${file} ${Math.round(share * 100)} %`);
      }
      if (asked.length > 0) throw new Error(`asked before a tap: ${JSON.stringify(asked)}`);
      const safariAsks = async () => {
        for (const until = Date.now() + 20_000; Date.now() < until; await sleep(500))
          if (asked.some(({ safari }) => safari)) return true;
        return false;
      };
      said += flow("f11-paper-link");
      // The first touch of a flow that does not start the app: the simulator can lose it (`pressLost`), and no step of
      // the flow fails then.
      if (!(await safariAsks())) {
        said += "the first tap on the link did nothing; tapped again. ";
        said += flow("f11-paper-link");
        await safariAsks();
      }
      if (!asked.some(({ path, safari }) => safari && path === "/from-the-paper"))
        throw new Error(`${said}the link did not open in Safari: ${JSON.stringify(asked)}`);
      said += flow("f11-paper-back");
      const [file, colour] = colours.at(-1) as [string, Rgb];
      let share = 0;
      for (const until = Date.now() + 20_000; share < 0.08 && Date.now() < until; ) {
        await sleep(1_000);
        share = await seen(file, colour);
      }
      if (share < 0.08) throw new Error(`${said}after the link the paper is not back`);
      return `${said}${drawn.join(", ")}`;
    } finally {
      await elsewhere.stop(true);
    }
  },
);

await step(
  "F11: a table, a notebook, JSON, an archive, an SVG and a web page show as what they are; so does a file a message brought",
  async () => {
    const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
    const kinds = join(info.launchFolder, "kinds");
    const [drawn, coloured, plotted]: Rgb[] = [
      [40, 88, 200],
      [200, 100, 40],
      [25, 165, 91],
    ];
    const png = plainPng(600, 200, plotted as Rgb, true).toString("base64");
    const files: Record<string, string | Buffer> = {
      "numbers.csv": `Town,People,Words\nSome-town,30,"Inland, and flat"\nFew-town,4,By the sea\nBig-town,200,\n`,
      "trip.ipynb": JSON.stringify({
        nbformat: 4,
        metadata: { language_info: { name: "python" } },
        cells: [
          { cell_type: "markdown", source: "# A trip\n\nFrom **A** to B." },
          {
            cell_type: "code",
            execution_count: 3,
            source: "go('A', 'B')",
            outputs: [
              { output_type: "stream", text: "went from A to B\n" },
              { output_type: "display_data", data: { "image/png": png } },
              {
                output_type: "execute_result",
                data: { "text/html": "<table><tr><th>km</th></tr><tr><td>12</td></tr></table>" },
              },
            ],
          },
        ],
      }),
      "data.json": '{"first":{"inner":"inner words"},"list":[1,2.50,true]}',
      "bundle.zip": zipOf([["inside/deep.txt", "deep"]]),
      "letter.odt": zipOf([["mimetype", "application/vnd.oasis.opendocument.text"]]),
      "drawing.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="rgb(${drawn})"/></svg>`,
      // Its colour comes from its program.
      "coloured.html": `<!doctype html><p>Coloured by a program<script>document.documentElement.style.background = "rgb(${coloured})"</script>`,
    };
    await mkdir(kinds, { recursive: true });
    for (const [name, content] of Object.entries(files))
      await writeFile(join(kinds, name), content);
    let said = flow("f11-kinds");
    const shares: string[] = [];
    for (const [file, colour] of [
      ["drawing.svg", drawn],
      ["coloured.html", coloured],
    ] as [string, Rgb][]) {
      said += flow("f11-paper", { FILE: file });
      const shot = join(OUT, `f11-shown-${file}.png`);
      let share = 0;
      for (const until = Date.now() + 20_000; share < 0.2 && Date.now() < until; ) {
        await sleep(1_000);
        spawnSync("xcrun", ["simctl", "io", udid as string, "screenshot", shot]);
        share = shareOf(await pictureOf(shot), colour);
      }
      if (share < 0.2)
        throw new Error(`${said}${file} is not drawn: ${Math.round(share * 100)} % of its colour`);
      shares.push(`${file} ${Math.round(share * 100)} %`);
    }
    // The file of a message is in its chat's own folder, not in the project's.
    const chat = (await port("ChatSessionPort").open?.({
      folderPath: info.launchFolder,
      start: "new",
    })) as { threadId: string };
    const own = (await port("PasteFileStore").folder?.({ threadId: chat.threadId })) as {
      folder: string;
    };
    await mkdir(own.folder, { recursive: true });
    await writeFile(join(own.folder, "kept.csv"), "Kept,In\nthis,chat\n");
    await port("ChatSessionPort").request?.({
      threadId: chat.threadId,
      method: "prompt",
      params: { text: withAttached("a table with it", [{ name: "kept.csv", size: "18 B" }]) },
    });
    return `${said}${shares.join(", ")}${flow("f11-sent")}`;
  },
);

await step(
  "F19: an HTML file is shared as a page from the file itself, opens in Safari, and is stopped there",
  async () => {
    await writeNotes();
    const hung = flow("f19-share");
    let openedBy: string[] = [];
    for (const until = Date.now() + 30_000; openedBy.length === 0 && Date.now() < until; ) {
      await sleep(1_000);
      openedBy =
        (await sharesNow()).find((share) => share.path === "notes/page.html")?.openedBy ?? [];
    }
    if (openedBy.length === 0) throw new Error("Safari did not open the shared page");
    const stopped = flow("f19-share-stop");
    if ((await sharesNow()).some((share) => share.kind === "page"))
      throw new Error("the page is shared still after Stop sharing");
    return `${hung}${stopped}opened on ${openedBy.join(", ")}`;
  },
);

await step(
  "F19: omp's own statistics page is started from the dashboard, or says why not",
  async () => {
    const hung = flow("f19-statistics");
    const started = (await sharesNow()).some((share) => share.kind === "service");
    return `${hung}${started ? "shared" : "not started here: see f19-statistics.png for the reason"}`;
  },
);

await step(
  "F12: the folder at the top of the drawer: open another by its path, start a chat there, and pick the first one back",
  async () => {
    const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
    const second = join(info.launchFolder, "second");
    await mkdir(second, { recursive: true });
    return flow("f12-folders", { FOLDER: second });
  },
);

await step(
  "Workbench: a thread is shared with another chat from its details, and stands in that chat's Workbench too",
  async () => {
    const title = "Shared from the phone";
    const id = await threadThatAsks(title, []);
    const hung = flow("wb-share", { THREAD: title });
    const read = (await port("StatusPort").read?.({ scope: "threads" })) as {
      sections: Record<string, Record<string, { with: string[] }>>;
    };
    const shared = read.sections["thread-shares"]?.[id]?.with ?? [];
    if (shared.length !== 1) throw new Error(`${hung}shared with ${shared.length} chats`);
    return `${hung}shared with ${shared[0]}`;
  },
);

await step(
  "Workbench: your own words under what a chat posts say where you said them, and a tap goes there",
  async () => {
    const words = "The letter may go out on Friday, not before.";
    const from = await threadThatAsks("The landlord", []);
    const hungSaid = flow("wb-said", { THREAD: "The landlord", WORDS: words });
    const read = (await port("WorkThreadsPort").read?.({ id: from })) as {
      entries: { id: string; type: string; text?: string }[];
    };
    const entry = read.entries.find((each) => each.type === "message" && each.text === words)?.id;
    if (entry === undefined) throw new Error(`${hungSaid}the words are not in the thread`);
    // Under them more than a screen: the thread would open at its end.
    await inThread(from, "thread_update", { text: longWords("It is written.") });
    const to = await threadThatAsks("Send the letter", []);
    await inThread(to, "thread_update", {
      text: "It goes out then.",
      quotes: [{ thread: from, entry }],
    });
    const hung = `${hungSaid}${flow("wb-quote", { WORDS: words })}`;
    const [bar, said] = edgesOf(/: details$/, /^The letter may go out on Friday/);
    const under = bar == null || said == null ? null : said.top - bar.bottom;
    if (under === null || under < 0 || under > 90)
      throw new Error(`${hung}they stand ${under ?? "nowhere, that is not"} points under the bar`);
    return `${hung}they stand ${under} points under the bar`;
  },
);

await step(
  "Workbench: a slow finger near a thread's end: the text goes with it, whatever comes and goes over the box",
  () =>
    recorded("finger", async () => {
      const title = "Read with a slow finger";
      const id = await threadThatAsks(title, [
        {
          id: "when",
          type: "decide",
          question: "When should it go out?",
          context:
            "Both parts are ready. The second one still waits for its test over a slow line.",
          options: [{ label: "Tonight" }, { label: "Tomorrow" }, { label: "On Monday" }],
        },
      ]);
      const before = momentsOf("jump").length;
      let hung = flow("wb-finger-open", { THREAD: title });
      // Each message moves the question further up: past the place where a pull brings it back into view, and the line
      // over the box that leads to it goes.
      for (let more = 1; more <= 9; more += 1) {
        await port("WorkThreadsPort").message?.({
          id,
          text: `Message ${more}, which takes two lines on a phone so that the question goes further up.`,
        });
        await sleep(1_500);
        hung += flow("wb-finger");
      }
      // Of the thread's list: the chat's own is told of in the report, by "Moved by itself".
      const flung = await threadFlung(before);
      if (flung !== null)
        throw new Error(`${hung}the text went back and forth under the finger: ${flung}`);
      return `${hung}pulled with nine messages under the question`;
    }),
);

await step(
  "Workbench: a thread whose last words are longer than the screen opens at their end, and shows no other place first",
  async () => {
    const title = "Longer than the screen";
    const id = await threadThatAsks(title, []);
    await inThread(id, "thread_update", { text: longWords("What was done.") });
    const before = momentsOf("jump").length;
    const hung = flow("wb-finger-open", { THREAD: title });
    const flung = await threadFlung(before);
    if (flung !== null)
      throw new Error(`${hung}the text went back and forth as it opened: ${flung}`);
    return `${hung}opened at its end at once`;
  },
);

await step(
  "Workbench: a thread with new words opens at the first of them, and shows no other place first",
  () =>
    recorded("new-words", async () => {
      const title = "New words in it";
      const id = await threadThatAsks(title, []);
      // Read before, and far longer than the list guesses: it learns their heights only as they are drawn.
      for (const part of ["first", "second", "third"])
        await inThread(id, "thread_update", { text: longWords(`The ${part} part, read before.`) });
      await port("WorkThreadsPort").seen?.({ id, at: Date.now() });
      await inThread(id, "thread_update", { text: longWords("These words are new.") });
      await inThread(id, "thread_ask", {
        questions: [
          {
            id: "go",
            type: "decide",
            question: "Should it go out?",
            options: [{ label: "Yes" }, { label: "No" }],
          },
        ],
      });
      const before = momentsOf("jump").length;
      const hung = flow("wb-new-words", { THREAD: title });
      const [bar, words] = edgesOf(/: details$/, /^These words are new\./);
      if (bar != null && words == null) console.log("  the new words have no place on the screen");
      const flung = await threadFlung(before);
      const under = bar == null || words == null ? null : words.top - bar.bottom;
      const wrong = [
        ...(flung === null ? [] : [`the text went back and forth as it opened: ${flung}`]),
        // Over them stands only who wrote them and when.
        ...(under !== null && under >= 0 && under < 90
          ? []
          : [
              `its new words begin ${under ?? "nowhere, that is not"} points under the thread's bar`,
            ]),
      ];
      if (wrong.length > 0) throw new Error(`${hung}${wrong.join("; ")}`);
      return `${hung}opened with its new words ${under} points under the bar`;
    }),
);

await step(
  "F13: the dashboard from the drawer's gauge: Overview with Statistics, every chat's questions, the running chats",
  async () => flow("f13-dashboard"),
);

await step(
  "F15: the inbox: a reply that ends while another chat is open is a Done row under the bell, and leads back to it",
  async () => flow("f15-inbox"),
);

await step(
  "F16: plan review: plan mode on, a plan proposed, its card over the box, Read all, Approve ends plan mode",
  async () => flow("f16-plan"),
);

await step(
  "F14: Settings: omp's tabs, a switch changed shows its Reset, Reset takes it back, the search finds a setting",
  async () => flow("f14-settings"),
);

await step(
  "F14: Roles and models: a role takes a model from its list; the web search role shows its order and engines",
  async () => flow("f14-roles"),
);

await step(
  "F14: Settings → App's pages: the server's version, quick prompts saved, omp, a watch stopped, a device said to be yours, a pairing code, what needs your yes, Bark, the debug log",
  async () => {
    // As `omp-app watch add` posts it on the server's computer.
    await own(String(contracts.WATCH_COMMAND_PATH), {
      action: "add",
      name: "certificate",
      about: "The new certificate",
      argv: ["sh", "-c", "exit 1"],
      folder: dirs.workspace,
      path: process.env.PATH,
      every: "6h",
      keep: false,
      replace: false,
    });
    // A code of `omp-app pair`, a command on that computer: what is written on such a device does not count yet.
    const { code } = (await own("/pair/new-code", {})) as { code: string };
    const by = { code, name: "Kitchen tablet", kind: "browser" };
    const { status } = await pairing<PairingCodeEntered>("/pair/code", by);
    if (status !== "paired") throw new Error(`the tablet's code came to ${status}`);
    const hung = flow("f14-app");
    const list = (await port("YourYesPort").read?.({})) as { lines: string[] };
    if (!list.lines.some((line) => line.includes("My piano")))
      throw new Error(`${hung}the list holds ${JSON.stringify(list.lines)}`);
    return hung;
  },
);

await step(
  "M11: the look's theme: the shared look's dark theme set to Catppuccin Mocha shows on the phone after its reload (screenshots theme-*)",
  async () => {
    const store = port("AppLookStore");
    const now = (await store.read?.({})) as { look: Record<string, unknown>; revision: unknown };
    await store.set?.({
      look: { ...now.look, themeMode: "dark", themeDark: "catppuccin-mocha" },
      expectedRevision: now.revision,
    });
    // Mocha's page is #1e1e2e, a blue; Tern's #0f1115.
    return inTheme(
      () => flow("m11-theme"),
      ([red, , blue]) => red > 24 && red < 60 && blue - red > 8,
    );
  },
);

await step(
  "F14: Settings → Providers lists sign-in through the chat; Tools adds an MCP server with the form and removes it",
  async () => flow("f14-tools"),
);

await step(
  "F17: `!` runs in the chat with its output and exit; a secret from the ＋ sheet; Providers lists it and removes it",
  async () => flow("f17-secrets-runs"),
);

await step(
  "F18: a reply that ends in another chat, or under the dashboard, shows a banner at the top; a tap goes back to its chat",
  // On video: the banner stays six seconds, and a slow runner's look at the screen can fall on either side of them.
  () => recorded("banner", async () => flow("f18-banner")),
);

await step(
  "F20: Recent recordings plays a recording made on another device, both its parts",
  async () => {
    await recordElsewhere([tone(440), tone(660)]);
    return flow("f20-recordings");
  },
);

await step(
  "F21: a reply shows its chat's pictures, a tap opens one; one from elsewhere is a link and is not fetched",
  async () => {
    // The small one comes with the answer about its file, the larger one (360 KB) over a link of its own.
    const pictures: readonly [string, Rgb, boolean][] = [
      ["small", [40, 90, 200], true],
      ["larger", [200, 60, 90], false],
    ];
    await mkdir(join(dirs.workspace, "shots"), { recursive: true });
    for (const [name, colour, packed] of pictures)
      await writeFile(
        join(dirs.workspace, `shots/${name}.png`),
        plainPng(600, 200, colour, packed),
      );
    let fetched = 0;
    const elsewhere = Bun.serve({
      port: 0,
      fetch() {
        fetched++;
        return new Response("", { status: 404 });
      },
    });
    try {
      const hung = flow("f21-pictures", {
        ELSEWHERE: `http://127.0.0.1:${elsewhere.port}/map.png`,
      });
      const file = join(root, "pictures.png");
      spawnSync("xcrun", ["simctl", "io", udid as string, "screenshot", file]);
      const at = await pictureOf(file);
      const shares = pictures.map(([name, colour]) => [name, shareOf(at, colour)] as const);
      const words = shares.map(([name, share]) => `${name} ${Math.round(share * 100)} %`).join();
      // Each is about an eighth of the screen.
      if (shares.some(([, share]) => share < 0.08))
        throw new Error(`${hung}not drawn: of the screen ${words}`);
      // A request made while the flow held this process is heard now.
      await sleep(1_000);
      if (fetched > 0) throw new Error(`${hung}the picture elsewhere was fetched ${fetched} times`);
      return `${hung}${words}`;
    } finally {
      await elsewhere.stop(true);
    }
  },
);

/** The agents there are, by name, with how each open job stands. */
async function agentsNow(): Promise<{ name: string; jobs: { state: string }[] }[]> {
  const read = (await port("AgentsPort").list?.({})) as {
    agents: { name: string; jobs: { state: string }[] }[];
  };
  return read.agents;
}

const checks = { device: null as ReturnType<typeof createAppClient> | null };
/**
 * A port of the server over a device of the check's own, which the phone let in: what only the user may do, such as
 * saving an agent, is refused over the server's own page (`port`) once a device is paired.
 */
async function devicePort(name: string): Promise<Port> {
  if (checks.device === null) {
    const { requestId, code } = await pairing<PairingAsked>("/pair/ask", {
      name: "Check",
      kind: "browser",
    });
    flow("ask-one", { DIGITS: `${code.slice(0, 3)} ${code.slice(3)}` });
    const came = await pairing<PairingClaimed>("/pair/claim", { requestId, keep: "host" });
    if (came.status !== "paired") throw new Error(`the check's own device came to ${came.status}`);
    const headers = { origin: ready.url, cookie: `${DEVICE_COOKIE}=${came.key}` };
    checks.device = createAppClient({
      url: `${ready.url.replace(/^http/, "ws")}/ws`,
      webSocketFactory: (url: string) => new WebSocket(url, { headers } as never),
    });
  }
  return checks.device.port(contracts[name]);
}

/** An agent that is there before the app looks; while no device is paired the server's own page may still make it. */
async function agentMade(id: string, name: string, tools = ["read", "bash"]): Promise<void> {
  const now = Date.now();
  const { devices } = (await own("/pair/devices")) as { devices: unknown[] };
  const agents = devices.length === 0 ? port("AgentsPort") : await devicePort("AgentsPort");
  await agents.save?.({
    revision: null,
    agent: {
      id,
      name,
      about: "Looks after the boards",
      brief: "Looks after the **boards**. Changes nothing by itself.",
      model: null,
      on: true,
      wakes: [],
      can: { tools, reads: [], writes: [], hosts: [] },
      jobsADay: 8,
      dollarsAWeek: 200,
      createdAt: now,
      updatedAt: now,
    },
  });
}

/** The one persistent agent the server has is the chat that began with `words`; `toAll`: it may message everyone. */
async function onlyAgent(hung: string, words: string, toAll: boolean): Promise<void> {
  const list = (await port("PersistentChatsPort").list?.({})) as {
    chats: { session: { firstPrompt: string | null } | null; toAll: boolean }[];
  };
  const [chat, ...others] = list.chats;
  if (chat?.session?.firstPrompt !== words || chat.toAll !== toAll || others.length > 0)
    throw new Error(`${hung}the server has ${JSON.stringify(list.chats).slice(0, 300)}`);
}

await step(
  "F22: a new chat chosen as a persistent agent stands under Agents; its menu takes it to Chats and back, and lets it message everyone",
  async () => {
    const hung = flow("f22-persistent");
    await onlyAgent(hung, "look after the boards", true);
    return hung;
  },
);

await step(
  "F23: an agent takes the feature requests from its menu on; the plan of one another chat asks for waits in its thread for the yes, and says so in the thread's bar",
  async () => {
    const marked = flow("f23-takes-requests");
    // The switch shows it at the tap, the server a moment later.
    const taken = async (): Promise<boolean> => {
      const list = (await port("PersistentChatsPort").list?.({})) as {
        chats: { requests?: boolean }[];
      };
      return list.chats.some(({ requests }) => requests === true);
    };
    for (const until = Date.now() + 10_000; !(await taken()); await sleep(500))
      if (Date.now() > until) throw new Error(`${marked}no agent takes them`);
    const title = "Sort the threads by age";
    const id = await threadThatAsks(title, [], { text: "The list has no order.", request: true });
    const plan = {
      id: "plan",
      type: "decide",
      plan: true,
      question: "Shall I build it?",
      options: [{ label: "Build it" }],
      recommended: 0,
    };
    await inThread(id, "thread_ask", { questions: [plan] });
    const hung = marked + flow("f23-plan", { THREAD: title });
    const read = (await port("WorkThreadsPort").read?.({ id })) as {
      entries: { type: string; answer?: { picked: string[] } }[];
    };
    if (!read.entries.some(({ answer }) => answer?.picked[0] === "Build it"))
      throw new Error(`${hung}the yes is not in the thread`);
    return hung;
  },
);

await step(
  "F24: @ lists the persistent agents; the one taken is a name in the message, which opens its chat, and the chat is told which one it is",
  async () => {
    const hung = flow("f24-named-chats");
    const agents = (await port("PersistentChatsPort").list?.({})) as { chats: { chat: string }[] };
    const told = readdirSync(bucket)
      .filter((name) => name.endsWith(".jsonl"))
      .some((name) =>
        readFileSync(join(bucket, name), "utf8").includes(`omp-chat:${agents.chats[0]?.chat}`),
      );
    if (!told) throw new Error(`${hung}no chat was told which agent the message names`);
    return hung;
  },
);

await step(
  "F24: a thread's id in a reply, a question and a thread's steps is the thread's name, which opens the thread",
  async () => {
    const disk = await threadThatAsks("The disk is almost full", []);
    const hung = flow("f24-thread-name");
    const backups = await threadThatAsks("Backups at night", []);
    await inThread(backups, "thread_update", {
      // On one line in the question too: the middle of a link over two lines lies beside it.
      text: `Not before ${disk}.`,
      progress: { done: 0, total: 2, steps: [`Wait for ${disk}`, "Say so"] },
    });
    await inThread(backups, "thread_ask", {
      questions: [
        {
          id: "when",
          type: "decide",
          question: `Do the backups wait for ${disk}?`,
          options: [
            { label: `After ${disk}`, description: `As soon as ${disk} is done` },
            { label: "Now", description: "They may not all fit" },
          ],
          recommended: 0,
        },
      ],
    });
    try {
      return hung + flow("f24-thread-asked");
    } finally {
      // Its question waits for nobody: the flows after this count theirs.
      await port("WorkThreadsPort").setState?.({ id: backups, state: "closed" });
    }
  },
);

await step(
  "F25: this iPhone is added to a computer with the code on its screen, and allows a chat's request with Face ID where its question is",
  async () => {
    const title = "The build on the laptop";
    const thread = await threadThatAsks(title, [
      {
        id: "access",
        type: "do",
        question: "Allow this chat to use laptop?",
        context: "To find out why the build stops",
      },
    ]);
    const [asked] = await waitingIn(title);
    if (asked === undefined) throw new Error("the thread asks nothing");
    const inSimulator = (...words: string[]) =>
      spawnSync("xcrun", ["simctl", "spawn", udid as string, "notifyutil", ...words]);
    // Face ID is set up here, and says yes to whatever asks for it.
    inSimulator("-s", "com.apple.BiometricKit.enrollmentChanged", "1");
    inSimulator("-p", "com.apple.BiometricKit.enrollmentChanged");
    const yes = `xcrun simctl spawn ${udid} notifyutil -p com.apple.BiometricKit_Sim.pearl.match`;
    const face = spawn("bash", ["-c", `while sleep 1; do ${yes}; done`], { stdio: "ignore" });
    // Computers link only to a server with an https address, which they put into what they sign. Nothing connects to it.
    const named = "https://omp.example.test";
    serverEnv = {
      OMP_APP_DEVICE_ACCESS: "1",
      OMP_APP_REMOTE_ORIGIN: named,
      // A Mac's own temporary folder is too long a path for the socket in it.
      XDG_RUNTIME_DIR: await mkdtemp("/tmp/access-"),
    };
    await restartServer();
    const { code } = (await own("/pair/new-code", {})) as { code: string };
    const kept = await mkdtemp(join(root, "computer-"));
    const computer = spawn(
      "bun",
      [join(import.meta.dir, "stand-in-computer.ts"), ready.url, named, code, kept],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const lines = createInterface({ input: computer.stdout })[Symbol.asyncIterator]();
    /** What the computer says next of this kind. */
    const said = async (kind: string): Promise<string> => {
      for (;;) {
        const { value, done } = await lines.next();
        if (done === true) throw new Error(`the computer ended before it said "${kind}"`);
        if (`${value} `.startsWith(`${kind} `)) return String(value).slice(kind.length + 1);
        if (String(value).startsWith("refused ")) throw new Error(`the computer ${value}`);
      }
    };
    try {
      const machineId = await said("machine");
      const shown = await said("code");
      await said("linked");
      // The request as `omp-app access ask --thread` leaves it: that command needs a chat's own process on Linux.
      await stopServer();
      const ask = {
        id: "ask-1",
        machineId,
        threadId: asked.chat,
        chat: "The build",
        minutes: 60,
        folders: [{ path: "~/projects/app", write: true }],
        sudoMinutes: null,
        why: "To find out why the build stops",
        askedAt: new Date().toISOString(),
        question: { thread, ask: asked.ask },
      };
      await writeFile(
        join(dirs.data, "device-access", "asks.json"),
        JSON.stringify({ version: 1, asks: [ask], jobs: [] }),
      );
      await startAgain();
      await said("linked");
      // Once: a second try would find the iPhone added.
      const hung = flow("f25-access", { CODE: shown }, 1);
      await said("added");
      const allowed = await said("allowed");
      const less = JSON.stringify({ chat: "The build", minutes: 30, folders: [] });
      if (allowed !== less) throw new Error(`${hung}the computer was told ${allowed}, not ${less}`);
      return hung;
    } finally {
      computer.kill();
      face.kill();
      serverEnv = {};
      await restartServer();
      // Its question waits for nobody: the flows after this count theirs.
      await port("WorkThreadsPort").setState?.({ id: thread, state: "closed" });
    }
  },
);

await step(
  "a device that asks to pair is shown over what covers the app: a question, a thread's details (screenshots pair-over-*)",
  async () => {
    const asks = async (over: string, stays: string): Promise<string> => {
      const { code } = await pairing<PairingAsked>("/pair/ask", { name: "Check", kind: "browser" });
      const digits = `${code.slice(0, 3)} ${code.slice(3)}`;
      return flow("pair-over", { DIGITS: digits, OVER: over, STAYS: stays });
    };
    const door = await threadThatAsks("A colour for the door", [
      {
        id: "colour",
        type: "decide",
        question: "Which colour first?",
        options: [{ label: "Green" }, { label: "Blue" }],
        multi: false,
      },
    ]);
    try {
      const question = flow("pair-over-question") + (await asks("question", "Which colour first?"));
      return question + flow("pair-over-details") + (await asks("details", "Open chat"));
    } finally {
      await port("WorkThreadsPort").setState?.({ id: door, state: "closed" });
    }
  },
);

await step(
  "F22: a job given on an agent's page works in a chat under it, and Stop ends it",
  async () => {
    await agentMade("board-keeper", "Board keeper");
    const hung = flow("f22-agents");
    const open = (await agentsNow()).flatMap(({ jobs }) => jobs);
    if (open.length > 0) throw new Error(`${hung}${open.length} jobs are still open`);
    return hung;
  },
);

await step(
  "F22: an agent's page: what wakes it, what it may use, how much, its name; and it is deleted",
  async () => {
    await agentMade("night-watch", "Night watch");
    // A repository with one commit, beside the chats' folder's own files while the flow runs.
    const site = join(dirs.workspace, "site");
    await mkdir(site);
    const who = ["-c", "user.name=Check", "-c", "user.email=check@example.com"];
    for (const args of [
      ["init", "-q"],
      [...who, "commit", "-q", "--allow-empty", "-m", "first"],
    ])
      if (spawnSync("git", args, { cwd: site }).status !== 0)
        throw new Error(`git ${args.join(" ")} did not work`);
    const hung = flow("f22-agent-page");
    await rm(site, { recursive: true, force: true });
    const left = (await agentsNow()).map(({ name }) => name);
    if (left.includes("Log reader") || left.includes("Night watch"))
      throw new Error(`${hung}still there: ${left.join(", ")}`);
    return hung;
  },
);

await step(
  "F22: a message to all is sent from the list and taken back, and an agent is allowed to send one",
  async () => {
    await agentMade("town-crier", "Town crier");
    const hung = flow("f22-message-to-all");
    const list = (await port("BroadcastsPort").list?.({})) as {
      broadcasts: { text: string; takenBackAt: number | null }[];
    };
    const [sent] = list.broadcasts;
    if (sent?.text !== "The office is **closed** on Friday." || sent.takenBackAt === null)
      throw new Error(`${hung}the server has ${JSON.stringify(list.broadcasts)}`);
    // The switch shows it at the tap, the server a moment later.
    const allowed = async (): Promise<boolean> => {
      const read = (await port("AgentsPort").read?.({ id: "town-crier" })) as {
        agent: { sends?: boolean };
      };
      return read.agent.sends === true;
    };
    for (const until = Date.now() + 10_000; !(await allowed()); await sleep(500))
      if (Date.now() > until) throw new Error(`${hung}the agent may not send one`);
    return hung;
  },
);

await step(
  "F22: a chat's wake-ups: one is added from its menu, switched off, changed, and taken away in Settings",
  async () => {
    const hung = flow("f22-wake-ups");
    const list = (await port("WakeUpsPort").list?.({})) as { wakeUps: unknown[] };
    if (list.wakeUps.length > 0)
      throw new Error(`${hung}the server has ${JSON.stringify(list.wakeUps).slice(0, 300)}`);
    return hung;
  },
);

await step(
  "F22: a chat's helpers stand under it in the list; one opens, takes a message and leads to its chat, the other is stopped",
  async () => {
    const hung = flow("f22-helpers");
    const status = (await port("StatusPort").read?.({ scope: "app" })) as {
      sections: { helpers?: { working: number; recent: number }[] };
    };
    const counts = (status.sections.helpers ?? []).map(
      ({ working, recent }) => `${working} of ${recent}`,
    );
    if (!counts.includes("0 of 2"))
      throw new Error(`${hung}the server counts at work: ${counts.join(", ") || "none"}`);
    return hung;
  },
);

await step(
  "F22: the helpers of an agent's job stand under its chat in the list, and stay readable at the largest text size (screenshots f22-job-*)",
  async () => {
    await agentMade("crew-lead", "Crew lead", ["read", "bash", "task"]);
    const hung = flow("f22-job-helpers");
    textSize("accessibility-extra-extra-extra-large");
    try {
      return `${hung}${flow("f22-job-helpers-big")}`;
    } finally {
      textSize("large");
    }
  },
);

// ---- Break it: what breaks phone apps, checked without a phone ---------------------------------------------------

await step("the app killed mid-reply reopens into the chat still answering; Stop works", () =>
  recorded("kill", async () => flow("break-kill")),
);

await step(
  "what is typed in New chat is in its box after the app ended, and in no other's once it was sent (screenshots new-words-*)",
  () =>
    recorded("new-words", async () => {
      const typed = flow("break-new-words-1");
      // By then the chat has its id, and nothing was said in it.
      await sleep(6_000);
      return `${typed}${flow("break-new-words-2")}`;
    }),
);

await step("left mid-reply the app stays connected, and the reply is there in full on return", () =>
  recorded("background", async () => {
    const hung = flow("break-bg-1");
    // Past one stretch of the silence that keeps the app going (`stayConnected.ts`): it goes on into the next.
    await sleep(70_000);
    const back = flow("break-bg-2");
    // A simulator freezes no app, so this says that the silence played on and that the link is still the one it left
    // with; that an iPhone lets the app go on for it, each return on a real one says in its server's log. On a Mac with
    // much to do the app may stand still for seconds: it stayed all the same.
    let since: string[] = [];
    let stay: string | undefined;
    // The app sends its reports once a minute.
    for (const until = Date.now() + 90_000; stay === undefined && Date.now() < until; ) {
      await sleep(2_000);
      const lines = (await readFile(join(dirs.logs, "omp-app.log"), "utf8")).split("\n");
      since = lines.slice(
        lines.findLastIndex((line) => / connection\.rest .*resting=true/.test(line)),
      );
      stay = since.find((line) => /supported=\S*app-stay/.test(line));
    }
    const stoodStill = Number(/mark_stood_still_s=(\d+)/.exec(stay ?? "")?.[1] ?? Number.NaN);
    if (!(stoodStill < 60))
      throw new Error(
        `the app did not go on while it was left: ${stay ?? "no report of its return"}`,
      );
    const link = / id=(\w+)/.exec(since[0] ?? "")?.[1];
    if (since.some((line) => line.includes(" connection.close ") && line.includes(` id=${link}`)))
      throw new Error("its link closed while it was left");
    return `${hung}${back}${/mark_away_s=\d+/.exec(stay ?? "")?.[0] ?? ""}, stood still for ${stoodStill} s at most, on the same link`;
  }),
);

// Every page of Settings and the menus no other step opens, each opened and kept as a picture: the parts of the app
// nobody looks at for weeks (screenshots look-*).
await step(
  "Every menu: Settings → App's list and the page of each of its parts, What's new, a theme behind its fold",
  async () => flow("settings-app"),
);
await step(
  "Every menu: Settings' pages Appearance, Model, Interaction, Context and Memory, and what only the terminal reads",
  async () => flow("settings-pages-1"),
);
await step("Every menu: Settings in a light theme (screenshots light-*)", async () => {
  const store = port("AppLookStore");
  type Look = { look: Record<string, unknown>; revision: unknown };
  const set = async (themeMode: unknown) => {
    const now = (await store.read?.({})) as Look;
    await store.set?.({ look: { ...now.look, themeMode }, expectedRevision: now.revision });
    return now.look.themeMode;
  };
  const before = await set("light");
  try {
    return await inTheme(
      () => flow("settings-glance", { NAME: "light" }),
      (page) => Math.min(...page) > 200,
    );
  } finally {
    await set(before ?? "dark");
  }
});
await step("Every menu: Settings' pages Files, Shell, Tools, Tasks and Providers", async () =>
  flow("settings-pages-2"),
);
await step(
  "Every menu: a chat's ＋ panel, its model's menu, its name's menu and a goal",
  async () => flow("chat-menus"),
);

/**
 * The Chrome of the app's own browser here: Playwright's headless one, fetched for it. The Mac's installed Chrome, started
 * by the server beside the simulator, drew no picture of a page at all (three runs of Dec 25: a white page on the phone).
 */
function headlessChrome(): string {
  const install = (...more: string[]): string =>
    spawnSync("bun", ["x", "playwright", "install", ...more, "chromium-headless-shell"], {
      cwd: join(ROOT, "apps/web"),
      encoding: "utf8",
      timeout: 300_000,
    }).stdout;
  install();
  const folder = /Install location:\s+(.*\S)/.exec(install("--dry-run"))?.[1] ?? "";
  const [found] = new Bun.Glob("*/chrome-headless-shell").scanSync(folder);
  if (found === undefined) throw new Error(`No headless Chrome in "${folder}".`);
  return join(folder, found);
}

// A chat that stopped as its provider was signed out: it says so, and the sign-in's page opens live in the app, from the
// browser on the server's computer (screenshots sign-in-*). The last of its block: the server runs its Chrome from here.
await step(
  "Signed out: the chat says so, Sign in here shows the page live, and the turn goes on",
  () =>
    recorded("sign-in", async () => {
      const { SIGNED_OUT_TURN, STAND_IN_EXTENSION, withStandIn } = (await import(STAND_IN)) as {
        SIGNED_OUT_TURN: { model: string; error: string };
        STAND_IN_EXTENSION: string;
        withStandIn: (models: string) => string;
      };
      const models = join(dirs.agent, "models.yml");
      await writeFile(models, withStandIn(await readFile(models, "utf8")));
      env.SIM_EXTENSION = join(root, "stand-in.ts");
      await writeFile(env.SIM_EXTENSION, STAND_IN_EXTENSION);
      const chrome = headlessChrome();
      env.OMP_APP_CHROME = join(root, "chrome.sh");
      const says = join(OUT, "chrome.log");
      await writeFile(
        env.OMP_APP_CHROME,
        `#!/bin/bash\nexec "${chrome}" "$@" 2> >(tee -a "${says}" >&2)\n`,
        { mode: 0o755 },
      );
      env.OMP_APP_BROWSER_PORT = "0";
      const stopped = {
        ...reply([]),
        stopReason: "error",
        errorMessage: SIGNED_OUT_TURN.error,
        api: "openai-completions",
        provider: "stand-in",
        model: "fake-model",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      const said = [{ role: "user", content: "Say hello" }, stopped];
      await seed("Signed out", 0, said, SIGNED_OUT_TURN.model);
      // The Mac looks all of it over as it first starts: at a load of 224 longer than the server waits for it.
      const warm = [`--user-data-dir=${join(root, "chrome-warm")}`, "--dump-dom", "about:blank"];
      spawnSync(chrome, warm, { stdio: "ignore", timeout: 180_000 });
      await restartServer();
      try {
        return flow("sign-in-here");
      } finally {
        delete env.SIM_EXTENSION;
        delete env.OMP_APP_CHROME;
      }
    }),
);

await step(
  "a chat of another program than omp: New chat begins it with the words written before it was chosen, it answers, offers nothing its program lacks, shows its own accounts' limits, goes back to an earlier message, is gone on with in omp, and says so once the server has gone back to a version without it",
  async () => {
    env.SIM_ECHO = "1";
    await restartServer();
    let had: string;
    try {
      had = ["other-program", "other-program-back", "other-program-go-on"]
        .map((name) => flow(name))
        .join("");
    } finally {
      delete env.SIM_ECHO;
      await restartServer();
    }
    return `${had}${flow("other-program-gone")}`;
  },
);

await step(
  "a chat of a program nobody is signed in for says so as it opens, leads to that program's sign-in in Settings, whose key is hidden, and has its models afterwards",
  async () => {
    env.SIM_ECHO = "signed-out";
    await restartServer();
    try {
      return flow("other-program-sign-in");
    } finally {
      delete env.SIM_ECHO;
      await restartServer();
    }
  },
);

await step("the server restarts mid-reply: the app reconnects by itself and sends again", () =>
  recorded("restart", async () => {
    const hung = flow("break-restart-1");
    await restartServer();
    const after = flow("break-restart-2");
    await chatHolds("stream_steady restart test", "hello after restart");
    return `${hung}${after}the message after the restart reached omp`;
  }),
);

/**
 * Makes the thread `id` a long one: `before` updates, a question, and `after` more, a minute apart. They go into its file
 * while the server is stopped, as posting them takes minutes; each is taller than a phone's screen.
 */
async function lengthen(id: string, before: number, after: number): Promise<void> {
  await stopServer();
  const file = join(dirs.data, "threads", `${id}.jsonl`);
  const said = (await readFile(file, "utf8")).trimEnd().split("\n");
  const [created] = said.map((line) => JSON.parse(line) as { owner?: string });
  const report = (number: number) => ({
    type: "update",
    text: [
      `Report ${number}.`,
      ...Array.from(
        { length: 12 + ((number * 7) % 11) },
        () =>
          "It says in two lines on a phone what was done in this one and what came of all that.",
      ),
    ].join("\n\n"),
  });
  const question = {
    type: "question",
    questions: [
      {
        id: "go",
        question: "Should it go out as it is?",
        options: [{ label: "Yes" }, { label: "No" }, { label: "Only the first part" }],
        multi: false,
      },
    ],
  };
  const entries = [
    ...Array.from({ length: before }, (_, at) => report(at + 1)),
    question,
    ...Array.from({ length: after }, (_, at) => report(before + at + 1)),
  ];
  const began = Date.now() - (entries.length + 1) * 60_000;
  const lines = [
    ...said.map((line) => ({ ...(JSON.parse(line) as object), at: began })),
    ...entries.map((entry, at) => ({
      ...entry,
      id: `e${said.length + at + 1}`,
      at: began + (at + 1) * 60_000,
      by: { kind: "chat", threadId: created?.owner, title: "" },
    })),
  ];
  await writeFile(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  await startAgain();
}

await step(
  "Workbench: a long thread opens at its question, and none of its other entries lies over it",
  async () => {
    const title = "A question further up";
    const id = await threadThatAsks(title, []);
    // The list guesses how high an entry is from the few it has drawn. A real thread of this length had one of its last
    // entries over the question for good (`flashListHold.test.ts` has the reason; these even ones did not show it here).
    await lengthen(id, 19, 73);
    await port("WorkThreadsPort").seen?.({ id, at: Date.now() });
    const hung = flow("wb-question-up", { THREAD: title });
    const [bar, asked, ...reports] = edgesOf(
      /: details$/,
      /^Should it go out as it is\?/,
      ...Array.from({ length: 92 }, (_, at) => new RegExp(`^Report ${at + 1}\\.`)),
    );
    if (bar == null || asked == null) throw new Error(`${hung}its question is not on the screen`);
    const over = reports.flatMap((one, at) =>
      one !== null && one.top < asked.bottom && one.bottom > asked.top ? [at + 1] : [],
    );
    if (over.length > 0) throw new Error(`${hung}report ${over.join(", ")} lies over its question`);
    const under = asked.top - bar.bottom;
    if (under < 0 || under > 120)
      throw new Error(`${hung}its question is ${under} points under the bar`);
    return `${hung}its question stands ${under} points under the bar`;
  },
);

await step("a tap on the clock takes a long thread to its first entry (video-wb-top)", () =>
  recorded("wb-top", async () => flow("wb-top")),
);

await step(
  "what the server tells your own words by is replaced there: the app says so until you say you know",
  async () => {
    // The phone knows the one it saw first.
    const known = () =>
      readdirSync(join(documents(), "last-seen")).some((name) => name.includes("words-mark"));
    for (const until = Date.now() + 60_000; !known(); await sleep(1_000))
      if (Date.now() > until) throw new Error("the app never looked at what its words are told by");
    await stopServer();
    await rm(join(dirs.data, "seal"), { recursive: true });
    await startAgain();
    return flow("words-replaced");
  },
);

await step(
  "the server updates: its download with its share, the server gone, and back on the new release",
  () =>
    recorded("server-update", async () => {
      await writeFile(releaseFile, JSON.stringify({ installed: "0.4.0", latest: "0.4.1" }));
      await restartServer();
      const begun = flow("f14-server-update-1");
      await stopServer();
      let gone = "";
      try {
        gone = flow("f14-server-update-2");
      } finally {
        // Back also when that flow failed: every step after this one needs the server.
        const last = { from: "0.4.0", to: "0.4.1", at: new Date().toISOString() };
        await writeFile(releaseFile, JSON.stringify({ installed: "0.4.1", latest: "0.4.1", last }));
        await startAgain();
      }
      return `${begun}${gone}${flow("f14-server-update-3")}`;
    }),
);

await step("ten messages queued fast while omp answers all reach omp", () =>
  recorded("burst", async () => {
    const hung = flow("break-burst");
    // The queued messages go to omp after the held reply ends: released now, it streams its rest.
    await writeFile(join(dirs.agent, "release-held-reply"), "");
    for (let n = 1; n <= 10; n++)
      await chatHolds("stream_held burst test", `burst ${n}`, n === 1 ? 150_000 : 60_000);
    return `${hung}burst 1 to 10 in the chat`;
  }),
);

await step("a working chat's lines go up as omp works, and none goes down (video-still)", () =>
  recorded("still", async () => {
    const before = momentsOf("jump").length;
    const hung = flow("break-still");
    const down = await wentBy(before, "the text at a chat's end");
    if (down !== null) throw new Error(`${hung}lines went down: ${down}`);
    return hung;
  }),
);

await step("a tap on the clock takes a chat at work to its top, where it stays (video-clock)", () =>
  recorded("clock", async () => {
    const before = momentsOf("jump").length;
    const hung = flow("break-clock");
    // (And "Jump to latest" goes to the end in one way, as lines come in, and the chat is empty at no moment of it.)
    const told = ["the text", "chat: the text went back", "the chat, empty for a moment"];
    const moved = await wentBy(before, ...told);
    if (moved !== null) throw new Error(`${hung}the text jumped, or was not there: ${moved}`);
    return hung;
  }),
);

await step(
  "a message sent from a long chat's top shows the chat's end with it, empty at no moment (video-send-above)",
  () =>
    recorded("send-above", async () => {
      const before = momentsOf("jump").length;
      const hung = flow("send-above");
      const empty = await wentBy(before, "the chat, empty for a moment");
      if (empty !== null) throw new Error(`${hung}the chat stood empty: ${empty}`);
      return hung;
    }),
);

await step(
  "slow-pull: a chat pulled over its end or its beginning, let go nearly still, goes along with the reply (video-slow-pull)",
  () =>
    recorded("slow-pull", async () => {
      const release = join(dirs.agent, "release-held-reply");
      let hung = "";
      try {
        for (const WORDS of ["pulled-up", "pulled-down"]) {
          await rm(release, { force: true });
          hung += flow("slow-pull", { WORDS });
          // The list springs back, and iOS tells of it.
          await sleep(2_000);
          await writeFile(release, "");
          await chatHolds(`stream_held ${WORDS}`, "Paragraph 40 of a long reply", 120_000);
          hung += flow("slow-pull-after", { WORDS });
        }
      } finally {
        // The next held reply is held again.
        await rm(release, { force: true });
      }
      return hung;
    }),
);

await step("a 1,700-character message sends whole", () =>
  recorded("huge", async () => {
    const hung = flow("break-huge");
    await chatHolds("huge message test", "word259");
    return `${hung}the whole message reached omp`;
  }),
);

await step("replies that are hard to draw each end (screenshots hard-*)", () =>
  recorded("hard", async () => flow("break-hard")),
);

await step("landscape and back: the chat, the box and the drawer", () =>
  recorded("rotate", async () => flow("break-rotate")),
);

await step(
  "the largest text size: the chat, the drawer, the box and Settings (screenshots bigtext-*)",
  () =>
    recorded("bigtext", async () => {
      textSize("accessibility-extra-extra-extra-large");
      try {
        return `${flow("break-bigtext")}${flow("settings-glance", { NAME: "bigtext-settings" })}`;
      } finally {
        textSize("large");
      }
    }),
);

await step("the keyboard over the message box and the drawer's search", () =>
  recorded("keyboard", async () => flow("break-keyboard")),
);

await step(
  "the keyboard closes in a chat: its key, a tap on a message, the text pulled onto the box, a swipe over the box's keys",
  () => recorded("keyboard-close", async () => flow("break-keyboard-close")),
);

await step("the keyboard's key in Workbench, a sheet, a thread and at a question", () =>
  recorded("keyboard-places", async () => {
    const title = "Words for a field";
    await threadThatAsks(title, [
      { id: "name", type: "tell", question: "What should it be called?" },
    ]);
    return flow("break-keyboard-places", { THREAD: title });
  }),
);

await step("the keyboard's key in Settings", () =>
  recorded("keyboard-settings", async () => flow("break-keyboard-settings")),
);

await step("eight fast edge swipes and picks: no crash, the last chat shows", () =>
  recorded("swipes", async () => flow("break-swipes")),
);

await step("connects again after a relaunch, with the key from the Keychain", async () => {
  return flow("relaunch");
});

await step("goes back to pairing when the server removes this iPhone", async () => {
  const list = (await own("/pair/devices")) as { devices: { id: string; kind: string }[] };
  const device = list.devices.find((each) => each.kind === "iphone-app");
  if (device === undefined) throw new Error("no iPhone device to remove");
  const before = readdirSync(documents());
  if (!before.includes("chat-cache")) throw new Error(`no chats kept: ${before.join(", ")}`);
  await own("/pair/remove", { deviceId: device.id });
  return `${flow("removed")}${await cleared(OF_CHATS)}`;
});

await step("Forget takes the chats off the phone and ends its key on the server", async () => {
  const hung = await pairWith(ready.url);
  await widgetList(true);
  const told = flow("forget");
  const { devices } = (await own("/pair/devices")) as { devices: { kind: string }[] };
  if (devices.some((each) => each.kind === "iphone-app"))
    throw new Error("the server still lists the iPhone");
  const waiting = ["drafts", "draft-attachments", "voice-recordings", "left-server.json"];
  const left = await cleared([...OF_CHATS, ...waiting]);
  await widgetList(false);
  return `${hung}${told}${left}`;
});

await step(
  "pairs by a code another screen shows: nothing is typed, and that screen allows it",
  async () => {
    const screen = spawn("bun", [join(import.meta.dir, "show-code.ts"), ready.url, ready.token], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    const lines = createInterface({ input: screen.stdout })[Symbol.asyncIterator]();
    const said = async () => {
      const silent = sleep(60_000).then(() => {
        throw new Error("the screen that shows the code said nothing for a minute");
      });
      return String((await Promise.race([lines.next(), silent])).value);
    };
    try {
      const link = await said();
      const host = new URL(link).host.replaceAll(".", "\\.");
      // Once: an app started anew counts as a second device, which ends the code.
      const hung = flow("scan", { LINK: link, HOST: host }, 1);
      const digits = await said();
      const same = flow("scan-digits", { DIGITS: digits.split("").join(" ") });
      screen.stdin.write("allow\n");
      const end = await said();
      if (end !== "allowed") throw new Error(`the code ended as ${end}`);
      return `${hung}${same}${flow("scan-allowed", { SERVER: ready.url, CODE: "" })}`;
    } finally {
      screen.kill();
    }
  },
);

await step(
  "Settings → App → Devices shows a code to scan: Apple's reader reads it, both show the same digits, Allow pairs",
  async () => {
    const hung = flow("show-code");
    const picture = join(OUT, "show-code.png");
    const own = crypto.getRandomValues(new Uint8Array(32));
    /** Reads the code off the phone and scans it, as the web page does. */
    const scan = async () => {
      spawnSync("xcrun", ["simctl", "io", udid as string, "screenshot", picture]);
      const reader = join(import.meta.dir, "read-qr.swift");
      const read = spawnSync("swift", [reader, picture], { encoding: "utf8" });
      const link = readScanLink(read.stdout);
      if (link === null) throw new Error(`no code in the picture: ${read.stdout}${read.stderr}`);
      return sendScan(link, {
        name: "Check",
        kind: "browser",
        own,
        sha256: (bytes) => new Bun.CryptoHasher("sha256").update(bytes).digest(),
        post: async (body) => ({ ok: true, value: await pairing("/pair/scan", body) }),
      });
    };
    let sent = await scan();
    // The code changes every two minutes, and the reader may take one of them on a busy Mac.
    if (sent.ok && sent.value.status === "expired") sent = await scan();
    if (!sent.ok || sent.value.status !== "waiting")
      throw new Error(`the scan came to ${JSON.stringify(sent)}`);
    const { requestId, scanner, number } = sent.value;
    const early = await pairing<PairingClaimed>("/pair/claim", { requestId, scanner });
    if (early.status !== "waiting") throw new Error(`before Allow the claim said ${early.status}`);
    const allowed = flow("show-code-allow", { DIGITS: `${number.slice(0, 3)} ${number.slice(3)}` });
    const claimed = await pairing<PairingClaimed>("/pair/claim", { requestId, scanner });
    if (claimed.status !== "paired")
      throw new Error(`after Allow the claim said ${claimed.status}`);
    return `${hung}${allowed}`;
  },
);

await step(
  "two devices asking at once stand side by side with their digits: Allow lets one in, Deny turns the other down",
  async () => {
    const ask = (name: string) => pairing<PairingAsked>("/pair/ask", { name, kind: "browser" });
    const [one, two] = [await ask("Check one"), await ask("Check two")];
    const spaced = ({ code }: PairingAsked) => `${code.slice(0, 3)} ${code.slice(3)}`;
    const hung = flow("ask-two", { ONE: spaced(one), TWO: spaced(two) });
    const ends = [];
    for (const { requestId } of [one, two])
      ends.push((await pairing<PairingClaimed>("/pair/claim", { requestId })).status);
    if (ends.join() !== "paired,denied") throw new Error(`the two came to ${ends.join(" and ")}`);
    return hung;
  },
);

// ---- The iPad: columns, and chats side by side (SIM_PART=ipad, screenshots ipad-*) -------------------------------

await step("iPad: pairs; the chat list is a column beside the chat", async () => {
  const made = (await own("/pair/new-code", {})) as { code: string };
  return flow("ipad-pair", { SERVER: ready.url, CODE: made.code });
});

await step("iPad: a chat opens with its end on the message box", async () => opensAtItsEnd());

await step(
  "iPad: on its side, list, chat and panel; the panel's edge dragged; the list hidden and shown; Settings over the chats",
  async () => flow("ipad-columns"),
);

await step(
  "iPad: buttons right under the clock leave the chat where it is, and the clock takes it to its top (video-ipad-clock)",
  () =>
    recorded("ipad-clock", async () => {
      const before = momentsOf("jump").length;
      const hung = flow("ipad-clock", { BAR: iosVersion() >= 26 ? "clock" : "bar" });
      const moved = await wentBy(before, "the text", "chat: the text went back");
      if (moved !== null) throw new Error(`${hung}the chat went by itself: ${moved}`);
      return hung;
    }),
);

await step(
  "iPad: a chat of long replies stays where it is read as the columns beside it come and go (video-ipad-wraps)",
  () =>
    recorded("ipad-wraps", async () => {
      const before = momentsOf("jump").length;
      const hung = flow("ipad-wraps");
      const moved = await wentBy(before, "the text", "chat: the text went back", "the chat, empty");
      if (moved !== null)
        throw new Error(`${hung}the chat went by itself, or stood empty: ${moved}`);
      return hung;
    }),
);

await step(
  "iPad: as the app starts, a chat left further up shows where it was left, not on its way there (video-ipad-starts)",
  () =>
    recorded("ipad-starts", async () => {
      const before = momentsOf("jump").length;
      const hung = flow("ipad-starts");
      const moved = await wentBy(before, "the text", "the place held", "the chat, empty");
      if (moved !== null) throw new Error(`${hung}the chat showed on its way: ${moved}`);
      return hung;
    }),
);

await step(
  "iPad: Open beside puts two, then three chats side by side; the line between two is dragged; the panel follows the one in front",
  async () => flow("ipad-beside"),
);

await step(
  "iPad: started again with two chats; each sends its own message, and each answers",
  async () => {
    const hung = flow("ipad-answers");
    await chatHolds("Why does the build fail?", "hello from the left chat");
    await chatHolds("Plan a weekend trip", "hello from the right chat");
    for (const [chat, other] of [
      ["Why does the build fail?", "hello from the right chat"],
      ["Plan a weekend trip", "hello from the left chat"],
    ] as const)
      if ((await chatText(chat)).includes(other)) throw new Error(`"${chat}" got "${other}"`);
    return `${hung}each message reached its own chat`;
  },
);

await step(
  "iPad: one chat scrolls while the other answers, and only the one answering is drawn",
  () =>
    recorded("ipad-stream", async () => {
      const from = new Date().toISOString();
      const hung = flow("ipad-stream");
      const logged = async () =>
        (await readFile(join(dirs.logs, "omp-app.log"), "utf8")).split("\n");
      const mark = (line: string | undefined, name: string) =>
        Number(new RegExp(`mark_${name}=(\\d+)`).exec(line ?? "")?.[1]);
      let drawn: string | undefined;
      // The reply streams for a minute and more on a busy runner, and the app sends its reports once a minute.
      for (const until = Date.now() + 240_000; drawn === undefined && Date.now() < until; ) {
        await sleep(2_000);
        // The short answers before it are reported late too, with 6 to 22 draws; the long reply takes about a thousand.
        drawn = (await logged()).findLast(
          (line) => line > from && /supported=\S*pane-draws/.test(line) && mark(line, "own") > 100,
        );
      }
      if (drawn === undefined) throw new Error("no report of what was drawn during the long reply");
      const [own, beside] = [mark(drawn, "own"), mark(drawn, "beside")];
      // A handful for what is the quiet chat's own (its scroll button, its place in the list), never one for each word.
      if (beside > Math.max(12, own / 10))
        throw new Error(
          `the quiet chat was drawn ${beside} times during ${own} draws of the other`,
        );
      return `${hung}drawn ${own} times where it answered, ${beside} beside it`;
    }),
);

await step("iPad: turned upright and back; what does not fit comes back with the room", async () =>
  flow("ipad-turn"),
);

await step(
  "iPad: closed and opened again, the same chats and columns are there, each chat where it was read",
  async () => {
    const left = placesRead();
    const hung = flow("ipad-again");
    const back = new Map(placesRead());
    if (left.length === 0) throw new Error("no chat was left away from its end");
    for (const [chat, was] of left) {
      const is = back.get(chat);
      if (is?.key !== was.key || Math.abs(is.into - was.into) > 24)
        throw new Error(
          `${hung}left ${was.into} points into ${was.key}, back ${is?.into} points into ${is?.key}`,
        );
    }
    return `${hung}${left.length} left away from the end, back at the same line`;
  },
);

await step(
  "iPad: New chat takes the window in front; a thread written in the side panel opens over the chats, the panel beside it",
  async () => {
    const hung = flow("ipad-panel");
    await chatHolds("hello in a new chat", "pong");
    return `${hung}the new chat answered`;
  },
);

await step(
  "iPad: a file opens under its folder's list in the side panel, is edited and saved there, and goes over the whole window",
  async () => {
    const written = await writeNotes();
    const hung = flow("ipad-files");
    const saved = await written();
    if (!saved.includes("edited beside the chat"))
      throw new Error(`other.txt holds "${saved}" after the save`);
    return `${hung}saved from the panel`;
  },
);

await step(
  "iPad: an HTML file in the side panel is shared as a page, and stopped, beside the chats",
  async () => {
    await writeNotes();
    return flow("ipad-share");
  },
);

await step(
  "iPad: the chat list's search finds a tab of the side panel and a page of the settings, and goes there",
  async () => flow("ipad-search"),
);

await step(
  "iPad: Settings has its sections at the left and the chosen one at the right: App, a tab, the roles and back, a search, turned upright and back",
  async () => flow("ipad-settings"),
);

await step("iPad: an agent's page stands beside the chat list, at the reading width", async () => {
  await agentMade("board-keeper", "Board keeper");
  return flow("ipad-agent");
});

await step(
  "iPad: a chat's helpers stand under it in the list's column; one opens over the chats, is stopped, and leads to its chat",
  async () => {
    const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
    const chat = (await port("ChatSessionPort").open?.({
      folderPath: info.launchFolder,
      start: "new",
    })) as { threadId: string };
    await port("ChatSessionPort").request?.({
      threadId: chat.threadId,
      method: "prompt",
      params: { text: "spawn_two_steerable" },
    });
    return flow("ipad-helpers");
  },
);

// Last three: their chats take the window in front, and the steps before want the two they left there.
await step(
  "iPad: a chat's own questions are asked one at a time over every column, from the row above its box",
  async () => {
    const options = [{ label: "This one" }, { label: "That one" }];
    await threadThatAsks("Asked on the iPad", [
      { id: "first", type: "decide", question: "Which one first?", options, multi: false },
      { id: "then", type: "decide", question: "Which one then?", options, multi: false },
    ]);
    return flow("ipad-asks");
  },
);

await step(
  "iPad: a new chat chosen as a persistent agent stands under Agents in the column; its menu sets when it is woken",
  async () => {
    const hung = flow("ipad-persistent");
    await onlyAgent(hung, "look after the shelves", false);
    const list = (await port("WakeUpsPort").list?.({})) as { wakeUps: { text: string }[] };
    if (list.wakeUps.map(({ text }) => text).join() !== "Look at the shelves")
      throw new Error(`${hung}the server has ${JSON.stringify(list.wakeUps).slice(0, 300)}`);
    return hung;
  },
);

await step("iPad: a chat named with @ in a new chat's first message opens from there", async () =>
  flow("ipad-named"),
);

// ---- Over a bad line: every place opened twice, and what is sent (SIM_PART=line, screenshots line-*) --------------

const lineName = process.env.SIM_LINE ?? "evening";
let line: Line | undefined;
/** What the app waited for as each place was opened the first time, and once more. */
const waited: [Wait[], Wait[]] = [[], []];
/** A server that stands still for longer than this has a Mac out of breath under it. */
const BREATHLESS_MS = 3_000;

/**
 * What the server itself takes, the line has no part in: omp's start for each chat (17 s on a busy build Mac) and omp's
 * answer about the accounts (8 s). Both are had before the app asks; the chats stay open here, so their omp stays.
 */
async function hadBefore(): Promise<void> {
  const info = (await port("AppPort").serverInfo?.({})) as { launchFolder: string };
  const listed = (await port("SessionFileStore").listSessions?.({
    folder: info.launchFolder,
    limit: 50,
  })) as { sessions: { id: string }[] };
  for (const { id } of listed.sessions) await port("ChatSessionPort").open?.({ threadId: id });
  await port("UsageLimitStore").read?.({});
}

await step("Line: pairs, and all the phone asks and hears goes over the line", async () => {
  const address = new URL(ready.url);
  line = await startLine(Number(address.port));
  await threadThatAsks("A thread to read", []);
  await writeNotes();
  await hadBefore();
  await agentMade("board-keeper", "Board keeper");
  const hung = await pairWith(`http://localhost:${address.port}`);
  const came = await line.become(lineName);
  if (came < 20_000) throw new Error(`only ${came} bytes came over the line: it goes another way`);
  return `${hung}${Math.round(came / 1024)} KB came down it; from here on it is "${lineName}"`;
});

for (const [round, times] of (["the first time", "once more"] as const).entries())
  for (const [name, what] of [
    ["line-chats", "the chats, an older part of a long one, the models"],
    ["line-details", "every tab of a chat's details, a folder and a file"],
    ["line-dashboard", "every tab of the dashboard, and a thread"],
    ["line-settings", "the settings' pages"],
    ["line-agent", "an agent's page, and a job given on it"],
  ] as const)
    await step(`Line: ${what}, ${times}`, async () => {
      const began = Date.now();
      const [waits, reports] = [waitsTold(dirs.logs).length, reportsTold(dirs.logs)];
      const hung = flow(name, { ROUND: String(round + 1) });
      // The flow's last step puts the app away, and it tells its waits then. Without them a long wait would read as none.
      for (const until = Date.now() + 30_000; reportsTold(dirs.logs) === reports; ) {
        if (Date.now() > until) throw new Error(`${hung}the app did not tell what it waited for`);
        await sleep(500);
      }
      await sleep(3_000);
      const these = waitsTold(dirs.logs).slice(waits);
      const still = stoodStill(dirs.logs, began);
      const counted =
        still < BREATHLESS_MS ? these : these.filter(({ name, ms }) => ms <= limitOf(name, round));
      waited[round as 0 | 1].push(...counted);
      const longest = these.toSorted((one, other) => other.ms - one.ms)[0];
      return [
        `${hung}${these.length} waits`,
        ...(longest === undefined ? [] : [`the longest ${longest.name}, ${longest.ms} ms`]),
        ...(counted.length === these.length
          ? []
          : [`${these.length - counted.length} left out: the server stood still for ${still} ms`]),
      ].join(", ");
    });

await step("Line: nothing was waited for longer than it may take on this line", async () => {
  const { over } = waitTable(waited);
  if (over.length > 0) throw new Error(over.join("; "));
  return undefined;
});

/** How often the person said `words` in the chat that began with `firstPrompt`, once omp has answered. */
async function saidIn(firstPrompt: string, words: string): Promise<number> {
  await chatHolds(firstPrompt, words, 120_000);
  await sleep(5_000);
  return (await chatText(firstPrompt)).split(`"${words}"`).length - 1;
}

await step(
  "Line: two messages and a post in a thread show at once, and each comes once",
  async () => {
    const hung = flow("line-send");
    for (const words of ["first over the line", "second over the line"]) {
      const times = await saidIn("first over the line", words);
      if (times !== 1) throw new Error(`"${words}" came ${times} times`);
    }
    const posts = async () => {
      const list = (await port("WorkThreadsPort").list?.({})) as {
        threads: { id: string; title: string }[];
      };
      const id = list.threads.find((each) => each.title === "A thread to read")?.id;
      const read = (await port("WorkThreadsPort").read?.({ id })) as { entries: SentEntry[] };
      return read.entries.filter((entry) => entry.text === "third over the line").length;
    };
    for (const until = Date.now() + 60_000; (await posts()) === 0 && Date.now() < until; )
      await sleep(1_000);
    await sleep(5_000);
    const times = await posts();
    if (times !== 1) throw new Error(`"third over the line" came ${times} times`);
    return hung;
  },
);

await step("Line: a new chat that begins with three photos stays where it stands", () =>
  recorded("line-photos", async () => {
    const before = momentsOf("jump").length;
    // Far away, but wide: three photos of this size are four megabytes, two minutes over the worst line.
    await line?.become("good");
    const hung = flow("line-photos");
    await line?.become(lineName);
    const moved = await wentBy(
      before,
      "the text at a chat's end",
      "the text being read",
      "the place held",
    );
    if (moved !== null) throw new Error(`${hung}the text moved by itself: ${moved}`);
    return hung;
  }),
);

await step("Line: the text under a thread's pictures stays where it is as they come", () =>
  recorded("line-pictures", async () => {
    const looks = [1, 2, 3, 4];
    await mkdir(join(dirs.workspace, "looks"), { recursive: true });
    for (const look of looks)
      await writeFile(
        join(dirs.workspace, `looks/look-${look}.png`),
        plainPng(450, 900, [40, 90, 200], false),
      );
    const words = Array.from({ length: 9 }, (_, at) => `Line ${at + 1} of what follows.`);
    await line?.become("good");
    await threadThatAsks("Pictures on their way", [], {
      text: [
        ...looks.map((look) => `![Look ${look}](looks/look-${look}.png)`),
        "Under the pictures.",
        ...words,
      ].join("\n\n"),
    });
    // Each takes some seconds, one after the other: the one right over the text comes last.
    await line?.become("weak");
    const hung = flow("line-pictures");
    await line?.become(lineName);
    const [coming, here] = await Promise.all(
      ["coming", "here"].map((when) =>
        pictureOf(keptOf("line-pictures", `takeScreenshot/line-pictures-${when}.png`)),
      ),
    );
    if (coming === undefined || here === undefined) throw new Error("no pictures of the thread");
    const changed = changedIn(coming, here, 0.55, 0.3);
    if (changed > 0.01)
      throw new Error(`${hung}${Math.round(changed * 100)} % of the text under them changed`);
    return hung;
  }),
);

await step(
  "Line: gone without a word, the app starts and reads what it kept; what is written then goes once it is back",
  async () => {
    await line?.become("dead");
    const hung = flow("line-gone");
    await line?.become("back");
    const back = flow("line-back");
    const times = await saidIn("Why does the build fail?", "written while the line was gone");
    if (times !== 1) throw new Error(`what was written meanwhile came ${times} times`);
    return `${hung}${back}`;
  },
);

await step(
  "Line: ended while omp answers, with the line gone the chat opens as it was left, and nothing comes twice after",
  () =>
    recorded("line-left", async () => {
      await line?.become(lineName);
      const sent = flow("line-left-1");
      await line?.become("dead");
      const opened = flow("line-left-2");
      await line?.become("back");
      const back = flow("line-left-3");
      const times = await saidIn("before it was left", "stream_steady as it was left");
      if (times !== 1) throw new Error(`the message came ${times} times`);
      return `${sent}${opened}${back}`;
    }),
);

await step(
  "Line: typed while it is gone, the words are in the chat's box after another chat, after the app ended, and go once",
  () =>
    recorded("line-typed", async () => {
      await line?.become("dead");
      const typed = `${flow("line-typed-1")}${flow("line-typed-2")}`;
      await line?.become("back");
      const back = flow("line-typed-3");
      const times = await saidIn("Why does the build fail?", "typed while the line was gone");
      if (times !== 1) throw new Error(`the message came ${times} times`);
      return `${typed}${back}`;
    }),
);
line?.close();

// ---- A robot that uses the app by itself (SIM_PART=robot, robot.ts; pictures robot-*, its steps in robot.jsonl) ----

const onTablet = spawnSync("xcrun", ["simctl", "list", "devices", "booted"], { encoding: "utf8" })
  .stdout.split("\n")
  .some((line) => line.includes(udid) && line.includes("iPad"));
let robotSaid = "";

await step("Robot: pairs", async () => {
  if (!onTablet) return pairWith(ready.url);
  const { code } = (await own("/pair/new-code", {})) as { code: string };
  return flow("ipad-pair", { SERVER: ready.url, CODE: code });
});

/** How often the reader said `words` in any chat: a copy of a chat has its messages with the same ids. */
function saidAnywhere(words: string): number {
  // Not a later message whose number begins with this one's (`robot 54-4`, `robot 54-42 ask_user`).
  const whole = new RegExp(`${words}\\b`);
  const folder = join(dirs.agent, "sessions");
  const said = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => readFileSync(join(folder, name), "utf8").split("\n"))
    .filter((line) => whole.test(line) && line.includes('"role":"user"'));
  return new Set(said.map((line) => (JSON.parse(line) as { id: string }).id)).size;
}

await step(
  "Robot: uses the app by itself, and it lives, lets one out again and loses no message (video-robot, robot.jsonl)",
  () =>
    recorded("robot", async () => {
      const threads = ["What a robot reads", "What else it reads"];
      const ids: string[] = [];
      for (const title of threads) {
        const id = await threadThatAsks(title, []);
        for (let n = 1; n <= 4; n += 1)
          await inThread(id, "thread_update", { text: longWords(`Entry ${n}`) });
        ids.push(id);
      }
      await threadThatAsks("What a robot is asked", [
        {
          id: "one",
          type: "decide",
          question: "This or that?",
          options: [{ label: "This" }, { label: "That" }],
          multi: false,
        },
        { id: "two", type: "tell", question: "And what else?" },
      ]);
      await writeNotes();
      const owners = async () => {
        const list = (await port("WorkThreadsPort").list?.({})) as {
          threads: { id: string; owner: string }[];
        };
        return list.threads.filter(({ id }) => ids.includes(id)).map(({ owner }) => owner);
      };
      let starting: Promise<void> | undefined;
      const news = async (random: () => number): Promise<string> => {
        if (starting !== undefined) return "none: the server is starting";
        // Something the robot pressed ended the server: whatever starts it on a real computer does so here.
        if (child.exitCode !== null || random() < 0.08) {
          starting = child.exitCode === null ? restartServer() : startAgain();
          await starting.finally(() => {
            starting = undefined;
          });
          return "the server started anew";
        }
        if (random() < 0.4) {
          await inThread(pick(random, ids) ?? "", "thread_update", { text: longWords("News") });
          return "a thread has a new entry";
        }
        const text = pick(random, ["stream_steady", "long_reply_probe", "stream_figures"]) ?? "";
        await port("ChatSessionPort").request?.({
          threadId: pick(random, await owners()),
          method: "prompt",
          params: { text, streamingBehavior: "followUp" },
        });
        return `a chat writes (${text})`;
      };
      const held = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 60,
        fetch: async () => {
          await sleep(20_000);
          return new Response("go on");
        },
      });
      const holding = spawn(
        "maestro",
        [
          ...["--device", udid as string, "test", join(FLOWS, "robot.yaml")],
          ...["-e", `HOLD=http://127.0.0.1:${held.port}`],
        ],
        { cwd: OUT, stdio: "ignore" },
      );
      try {
        const { report, found } = await robotUses(
          await findDriver(),
          {
            udid: udid as string,
            chats: ["Long chat", "Long answers", "Fix the build", "Plan the trip"],
            threads: [...threads, "What a robot is asked"],
            news,
            moments: () => momentsOf() as Moment[],
            said: saidAnywhere,
            goOn: async () => port("ChatSessionPort").pauseAll?.({ paused: false }),
            onTablet,
            out: OUT,
          },
          {
            seed: Number(process.env.SIM_SEED || 1),
            minutes: Number(process.env.SIM_MINUTES || 40),
          },
        );
        robotSaid = report;
        if (found.length > 0) throw new Error(found.join("; "));
        return "nothing found";
      } finally {
        holding.kill();
        await held.stop(true);
      }
    }),
);

checks.device?.dispose();
serverClient.dispose();
if (only !== "" && results.length < 2)
  results.push({
    name: `SIM_ONLY=${only}`,
    ok: false,
    note: "no step of this part holds these words",
  });

child.kill("SIGTERM");
provider.kill("SIGTERM");
// The server's own log is in the output already (`dirs.logs`), there even when the job is stopped at its time limit.
// Maestro's own debug output (its view hierarchy and driver log for each flow), for a flow that hung or failed.
spawnSync("cp", ["-R", MAESTRO_RUNS, join(OUT, "maestro-debug")]);
// The simulator's crash reports for the app (a crash during a check), if any.
spawnSync("bash", [
  "-c",
  `mkdir -p "${join(OUT, "crashes")}" && cp ~/Library/Logs/DiagnosticReports/*omp* "${join(OUT, "crashes")}/" 2>/dev/null || true`,
]);
const report = [
  `# React Native app in the simulator${onIpad ? " (iPad)" : onLine ? ` (over a bad line: ${lineName})` : byRobot ? " (a robot)" : part === null ? "" : ` (part ${part} of ${PART_STARTS.length})`}`,
  "",
  ...results.map(
    (each) => `- ${each.ok ? "ok" : "FAILED"} ${each.name}${each.note ? `: ${each.note}` : ""}`,
  ),
  "",
  ...(onLine ? [...waitTable(waited).table, ""] : []),
  ...(byRobot ? [robotSaid, ""] : []),
  "## Moved by itself",
  "",
  ...movedByItself(),
  "",
  "## Does not fit",
  "",
  ...momentsOf("misfit").map(
    ({ t, name, px, screen }) =>
      `- ${t.slice(11, 19)} ${name}: ${px} pt${screen ? ` (${screen})` : ""}`,
  ),
  "",
].join("\n");
await writeFile(join(OUT, "report.md"), report);
console.log(report);
process.exit(results.every((each) => each.ok) ? 0 : 1);
