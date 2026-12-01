/**
 * The React Native app's check in the iOS simulator: the app built for the simulator, installed and booted by the
 * workflow (`native.yml`), against a throwaway server of this checkout on the same Mac, driven by Maestro flows
 * (`apps/native/maestro/*.yaml`, by accessibility label). Each step's flow writes its screenshots to the output folder;
 * the run ends with `report.md` and fails when a step failed.
 *
 *   bun apps/native/scripts/sim-check.ts <simulator udid> <output folder>
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const ROOT = resolve(import.meta.dir, "../../..");
const FLOWS = join(ROOT, "apps/native/maestro");
const SERVER_SCRIPT = join(ROOT, "packages/server/scripts/dev.ts");
const LOGGING = join(ROOT, "packages/server/src/logging/index.ts");
const SESSION_PATHS = join(ROOT, "packages/server/src/modules/A1/sessions/paths.ts");
const [udid, outArg] = process.argv.slice(2);
if (udid === undefined || outArg === undefined) {
  console.error("usage: sim-check.ts <simulator udid> <output folder>");
  process.exit(2);
}
const OUT = resolve(outArg);
await mkdir(OUT, { recursive: true });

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
  logs: join(root, "logs"),
};
await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true })));
// Two chats in the server's folder, as omp writes them: "Plan the trip" an hour older than "Fix the build". The list
// shows the newer first.
const { sessionBucketPath } = (await import(SESSION_PATHS)) as {
  sessionBucketPath: (cwd: string, sessionsRoot: string) => string;
};
const bucket = sessionBucketPath(dirs.workspace, join(dirs.agent, "sessions"));
await mkdir(bucket, { recursive: true });
const SEEDED = [
  { title: "Plan the trip", hoursAgo: 2, ask: "Plan a weekend trip", answer: "Here is a plan." },
  {
    title: "Fix the build",
    hoursAgo: 1,
    ask: "Why does the build fail?",
    answer: "A missing import.",
  },
];
for (const chat of SEEDED) {
  const id = crypto.randomUUID();
  const at = new Date(Date.now() - chat.hoursAgo * 3_600_000);
  const file = join(bucket, `${at.toISOString().replace(/[:.]/g, "-")}_${id}.jsonl`);
  const lines = [
    {
      type: "session",
      version: 3,
      id,
      timestamp: at.toISOString(),
      cwd: dirs.workspace,
      title: chat.title,
    },
    { type: "message", id: `${id}-u`, message: { role: "user", content: chat.ask } },
    {
      type: "message",
      id: `${id}-a`,
      message: { role: "assistant", stopReason: "stop", content: chat.answer },
    },
  ];
  await writeFile(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  await utimes(file, at, at);
}

const serverFile = join(root, "server.ts");
await writeFile(
  serverFile,
  `import { createCompositionServer } from ${JSON.stringify(SERVER_SCRIPT)};
import { createLogger } from ${JSON.stringify(LOGGING)};
const server = await createCompositionServer({
  port: 0,
  cwd: ${JSON.stringify(dirs.workspace)},
  env: process.env,
  homeDir: ${JSON.stringify(dirs.home)},
  agentDir: ${JSON.stringify(dirs.agent)},
  appDataDir: ${JSON.stringify(dirs.data)},
  logger: createLogger({ dir: ${JSON.stringify(dirs.logs)} }),
});
console.log("APP_ROOT_READY " + JSON.stringify({ url: server.url, token: server.token }));
process.once("SIGTERM", () => void server.stop().finally(() => process.exit(0)));
`,
);

const child = spawn("bun", [serverFile], {
  cwd: ROOT,
  env: {
    ...(process.env as Record<string, string>),
    HOME: dirs.home,
    PI_CODING_AGENT_DIR: dirs.agent,
    OMP_APP_DATA_DIR: dirs.data,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
// Everything the server says goes into the run's output (`server.log`), for a step that fails on the server's side.
for (const stream of [child.stdout, child.stderr])
  stream?.on("data", (chunk) => void appendFile(join(OUT, "server.log"), chunk));
const ready = JSON.parse(
  (await waitForLine(child, (line) => line.startsWith("APP_ROOT_READY "), 120_000)).slice(
    "APP_ROOT_READY ".length,
  ),
) as { url: string; token: string };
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

// ---- Steps -------------------------------------------------------------------------------------------------------

/** Runs one Maestro flow on the simulator, its screenshots going to the output folder. */
function flow(name: string, env: Record<string, string> = {}): void {
  const args = ["--device", udid as string, "test", join(FLOWS, `${name}.yaml`)];
  for (const [key, value] of Object.entries(env)) args.push("-e", `${key}=${value}`);
  const run = spawnSync("maestro", args, { cwd: OUT, encoding: "utf8", timeout: 300_000 });
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  void appendFile(join(OUT, "maestro.log"), `---- ${name}\n${output}\n`);
  if (run.status !== 0) throw new Error(`flow ${name} failed:\n${output.slice(-2000)}`);
}

const results: { name: string; ok: boolean; note: string }[] = [];
async function step(name: string, run: () => Promise<string | undefined>): Promise<void> {
  log("STEP", name);
  try {
    const note = (await run()) ?? "";
    results.push({ name, ok: true, note });
    log("  ok", note);
  } catch (error) {
    const note = error instanceof Error ? error.message : String(error);
    results.push({ name, ok: false, note });
    log("  FAILED", note);
    spawnSync("xcrun", [
      "simctl",
      "io",
      udid as string,
      "screenshot",
      join(OUT, `failed-${results.length}.png`),
    ]);
  }
}

await step("pairs with a one-time code and connects with its key", async () => {
  const made = (await own("/pair/new-code", {})) as { code: string };
  flow("pair", { SERVER: ready.url, CODE: made.code });
  const list = (await own("/pair/devices")) as { devices: { id: string; kind: string }[] };
  const paired = list.devices.filter((device) => device.kind === "iphone-app");
  if (paired.length !== 1) throw new Error(`${paired.length} iPhone devices listed`);
  return `device ${paired[0]?.id}`;
});

await step("lists the chats newest first, opens one and swipes back", async () => {
  flow("list");
  return undefined;
});

await step("connects again after a relaunch, with the key from the Keychain", async () => {
  flow("relaunch");
  return undefined;
});

await step("goes back to pairing when the server removes this iPhone", async () => {
  const list = (await own("/pair/devices")) as { devices: { id: string; kind: string }[] };
  const device = list.devices.find((each) => each.kind === "iphone-app");
  if (device === undefined) throw new Error("no iPhone device to remove");
  await own("/pair/remove", { deviceId: device.id });
  flow("removed");
  return undefined;
});

child.kill("SIGTERM");
const report = [
  "# React Native app in the simulator",
  "",
  ...results.map(
    (each) => `- ${each.ok ? "ok" : "FAILED"} ${each.name}${each.note ? `: ${each.note}` : ""}`,
  ),
  "",
].join("\n");
await writeFile(join(OUT, "report.md"), report);
console.log(report);
process.exit(results.every((each) => each.ok) ? 0 : 1);
