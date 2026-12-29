/// <reference types="node" />

/**
 * The real-omp end-to-end harness: every live test runs the composed app (the server from
 * `packages/server/scripts/dev.ts`, real omp, and the fake model in
 * `packages/server/test/fake-provider/fake-openai-server.ts`) in a temporary home, so nothing touches `~/.omp`.
 *
 * Run with `OMP_APP_REAL_OMP=1 bun run e2e -- e2e/<spec>.spec.ts` from `apps/web`, after `bun run build` at the repo root
 * (the server serves `apps/ui/dist`): the global setup (`global-setup.ts`)
 * builds the app's chat host once per lockfile, the omp every live test runs. The fake model
 * answers by keyword in the last user message: `ask_user` makes omp ask "Which database?",
 * `run_bash` makes it run `echo fixture-tool`, `make_todos` makes it write a two-item todo list,
 * `abort_slow` streams slowly, `slow_tool` makes it run a shell command that takes 7 seconds, and
 * anything else is answered "pong".
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { CHAT_HOST_CHAT_ARG } from "@omp-app/contracts/chat-host/args";
import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";

export const APP_ROOT = resolve(process.cwd(), "../..");

/**
 * The omp every live test runs: the app's chat host, omp's own command line compiled from the omp package the app pins
 * (#2586), which the global setup builds and names in `OMP_APP_CHAT_HOST_BIN`. With `OMP_APP_REAL_OMP=1` a missing one
 * fails the live tests rather than skipping them.
 */
export const REAL_OMP = process.env.OMP_APP_CHAT_HOST_BIN ?? "";
const SERVER_SCRIPT = resolve(APP_ROOT, "packages/server/scripts/dev.ts");
const FAKE_PROVIDER = resolve(APP_ROOT, "packages/server/test/fake-provider/fake-openai-server.ts");
const SESSION_PATHS = resolve(APP_ROOT, "packages/server/src/modules/A1/sessions/paths.ts");
const FILE_WATCH_REGISTRY = resolve(
  APP_ROOT,
  "packages/server/src/modules/A1/fs/file-watch-registry.ts",
);
const LOGGING = resolve(APP_ROOT, "packages/server/src/logging/index.ts");
const ECHO = resolve(APP_ROOT, "packages/server/test/harness-echo/harness.ts");
/** The echo beside omp or not; `limits`: what is said of its accounts' limits, as `omp usage --json` prints it. */
type Echo = boolean | { readonly limits: unknown };
const PI = resolve(APP_ROOT, "packages/server/src/harness/pi/harness.ts");
const PI_PROGRAM = resolve(APP_ROOT, "packages/server/test/harness-pi/main.ts");
/** pi beside omp on the same fake model, or as a build has it; an object: what else its program is told (`Told`, `test/harness-pi/pi.ts`). */
type Pi = boolean | Readonly<Record<string, unknown>>;
export const screenshots = resolve(APP_ROOT, ".data/screenshots");

/** Waits through the shell's initial layout frames, then until no finite animation or transition is running. */
export async function waitForFiniteAnimations(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const frame = (): Promise<void> => {
      const { promise, resolve } = Promise.withResolvers<void>();
      requestAnimationFrame(() => resolve());
      return promise;
    };
    await frame();
    await frame();
    let quietFrames = 0;
    while (quietFrames < 8) {
      const running = document
        .getAnimations()
        .some(
          (animation) =>
            animation.playState === "running" &&
            animation.effect?.getComputedTiming().iterations !== Infinity,
        );
      quietFrames = running ? 0 : quietFrames + 1;
      await frame();
    }
  });
}

/** Resize to the phone layout only after both responsive drawers have closed and their transitions are finished. */
export async function narrowTo(
  page: Page,
  size: { readonly width?: number; readonly height?: number } = {},
): Promise<void> {
  await page.setViewportSize({ width: size.width ?? 390, height: size.height ?? 844 });
  await expect(page.locator('[data-shell-layout="narrow"]')).toBeAttached();
  const drawers = page.locator("[data-shell-sidebar]");
  await expect(drawers).toHaveCount(2);
  await expect(drawers.nth(0)).toHaveAttribute("data-open", "false");
  await expect(drawers.nth(1)).toHaveAttribute("data-open", "false");
  await waitForFiniteAnimations(page);
}

/** A tool call and the result omp recorded for it: what `seedToolResults` puts in one chat as one turn each. */
export interface SeedToolResult {
  readonly toolName: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly result: { readonly content: readonly unknown[]; readonly details?: unknown };
  readonly isError: boolean;
}

/**
 * The value of the `seedToolResults` option. It is an object around the list, not the list itself:
 * Playwright reads any list whose second item is an object as a `[value, options]` pair and would
 * hand the fixture only the first sample.
 */
export interface SeedToolResults {
  readonly results: readonly SeedToolResult[];
}

/**
 * The value of the `seedEntries` option: one chat made of these raw session entries (`type`, and the
 * fields omp writes for it), in order. An object around the list for the same reason as above.
 */
export interface SeedEntries {
  readonly entries: readonly Record<string, unknown>[];
}

export interface OpenOptions {
  /** Runs before the app loads, for example to add an init script; its result is ignored. */
  readonly beforeLoad?: (page: Page) => Promise<unknown>;
  /** Set to false to open a page that is not the app (a full-page screen such as 'omp isn't available'). */
  readonly expectApp?: boolean;
  /** Opens the page in this browser context (the same profile, so localStorage is shared) instead of a new one. */
  readonly context?: BrowserContext;
  /** The app's path to open with the launch link (default: `/`, the app's root). */
  readonly path?: string;
  /**
   * The address's host in place of the server's: `localhost`, which the bad-line tests' browser takes to their line, or one
   * with a port, where something stands before the server (`between.ts`).
   */
  readonly host?: string;
  /** The address's query, as `?chat=<id>` (default: none). */
  readonly search?: string;
  /**
   * The address's fragment in place of the launch link's `#token=…`: `""` opens the bare address, as a device that is
   * not paired does; `#pair=<code>` is what a pairing QR code opens.
   */
  readonly hash?: string;
}

export interface RealApp {
  /** The folder omp runs in. */
  readonly folder: string;
  /** A second, empty folder for tests that switch folders. */
  readonly otherFolder: string;
  /** This harness run's isolated user-level MCP configuration. */
  readonly mcpConfigPath: string;
  /** Opens the app in a new browser page, signed in, and waits for it to render. */
  readonly open: (options?: OpenOptions) => Promise<Page>;
  /** The app's data folder for this run: drafts, attachments and settings. */
  readonly appDataDir: string;
  /** The agent folder for this run (omp's own folder): its config.yml is the settings file a test may write. */
  readonly agentDir: string;
  /**
   * Stops the app's server and starts it again on the same port and data. Returns the new launch link, with a new token;
   * the old link expires. `env` sets variables of this and later starts, such as another chat host
   * (`OMP_APP_CHAT_HOST_BIN`, an install of another omp).
   */
  readonly restartServer: (env?: Readonly<Record<string, string>>) => Promise<string>;
  /** Console errors and uncaught page errors from every page opened so far. A test must end clean. */
  readonly problems: readonly string[];
  /** The process ids of the chat processes (each chat's host on omp's SDK) the app's server has running right now. */
  readonly ompProcesses: () => readonly number[];
  /** The app's debug log so far (the same text `omp-app logs` prints). */
  readonly log: () => string;
  /** This run's launch token (the secret in the page's address); it must never be logged. */
  readonly token: string;
  /** The server's address, without the token: the same after a restart. */
  readonly origin: string;
  /** For a test that breaks the page on purpose: problems matching this are expected; any other still fails the test. */
  readonly allowProblem: (pattern: RegExp) => void;
  /**
   * What did not fit on a page that stood still for a moment (words cut, a control over another, …), from the app's own
   * look at itself (`apps/ui/src/perf/misfits.ts`). A test must end with none.
   */
  readonly misfits: readonly string[];
  /** For a test that makes something not fit on purpose: finds matching this are expected. */
  readonly allowMisfit: (pattern: RegExp) => void;
  /**
   * Starts another omp in this run's folder, home and agent folder, with the app's environment, for a test that needs a
   * chat held by an omp the app did not start: a second chat host (the app's chat program, its `CHAT_HOST_CHAT_ARG`
   * command), which speaks the app's own protocol (`packages/contracts/src/chat-host/protocol.ts`) on its stdin and
   * stdout and holds a chat the way omp does. Stopped when the test ends.
   */
  readonly startOmp: (args: readonly string[]) => ChildProcess;
}

/** What a test reads from a chat host it started: whether it said hello, and its other lines. */
interface HostLines {
  readonly hello: Promise<void>;
  readonly listeners: Set<(line: Readonly<Record<string, unknown>>) => void>;
}

const HOST_ANSWER_MS = 60_000;
const hostLines = new WeakMap<ChildProcess, HostLines>();

/** Reads a chat host's stdout from its start, so neither its hello nor an early event is missed. */
function readHostLines(child: ChildProcess): void {
  const stdout = child.stdout;
  if (stdout === null) throw new Error("The chat host has no stdout.");
  const hello = Promise.withResolvers<void>();
  const listeners = new Set<(line: Readonly<Record<string, unknown>>) => void>();
  createInterface({ input: stdout }).on("line", (text) => {
    let line: unknown;
    try {
      line = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof line !== "object" || line === null) return;
    const record = line as Readonly<Record<string, unknown>>;
    if (record.kind === "hello") hello.resolve();
    for (const listener of [...listeners]) listener(record);
  });
  hostLines.set(child, { hello: hello.promise, listeners });
}

function linesOf(child: ChildProcess): HostLines {
  const lines = hostLines.get(child);
  if (lines === undefined) throw new Error("This process was not started with realApp.startOmp.");
  return lines;
}

/**
 * Sends one request to a chat host the test started (`realApp.startOmp`) once it has said hello, and resolves with its
 * result; a refused request rejects with the host's error.
 */
export async function hostRequest(
  child: ChildProcess,
  method: string,
  params: Readonly<Record<string, unknown>> = {},
): Promise<unknown> {
  const lines = linesOf(child);
  const stdin = child.stdin;
  if (stdin === null) throw new Error("The chat host has no stdin.");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`The chat host did not answer ${method}.`)),
      HOST_ANSWER_MS,
    );
  });
  const id = `e2e-${crypto.randomUUID()}`;
  let listener: ((line: Readonly<Record<string, unknown>>) => void) | undefined;
  const answered = new Promise<unknown>((resolve, reject) => {
    listener = (line) => {
      if (line.kind !== "response" || line.id !== id) return;
      if (line.ok === true) resolve(line.result);
      else reject(new Error(`The chat host refused ${method}: ${JSON.stringify(line.error)}`));
    };
    lines.listeners.add(listener);
  });
  try {
    await Promise.race([lines.hello, timedOut]);
    stdin.write(`${JSON.stringify({ kind: "request", id, method, params })}\n`);
    return await Promise.race([answered, timedOut]);
  } finally {
    clearTimeout(timer);
    if (listener !== undefined) lines.listeners.delete(listener);
  }
}

/** Calls `listener` with each event a chat host the test started (`realApp.startOmp`) sends; returns the unsubscribe. */
export function onHostEvent(
  child: ChildProcess,
  listener: (event: Readonly<Record<string, unknown>>) => void,
): () => void {
  const lines = linesOf(child);
  const onLine = (line: Readonly<Record<string, unknown>>): void => {
    if (line.kind !== "event" || typeof line.event !== "object" || line.event === null) return;
    listener(line.event as Readonly<Record<string, unknown>>);
  };
  lines.listeners.add(onLine);
  return () => {
    lines.listeners.delete(onLine);
  };
}

/**
 * Clicks "New chat" and waits for the composer; a new chat starts a real omp process. Its composer shows once that omp
 * has started ("Starting a new chat…" until then): seconds on a quiet machine, over 30 s while many omps start at once.
 */
export async function startChat(page: Page): Promise<Locator> {
  await page
    .locator('[aria-label="Sessions"]')
    .getByRole("button", { name: "New chat" })
    .first()
    .click();
  const composer = page.getByRole("textbox", { name: "Message input" });
  await expect(composer).toBeVisible({ timeout: 120_000 });
  return composer;
}

/**
 * Shows New chat as a person does: with the list's ＋, or on a phone with the button at the top of the chat. It takes the
 * middle, with the caret in its box, and is the same one until its first message goes.
 */
export async function startNewChat(page: Page): Promise<void> {
  const button = page.getByRole("button", { name: "New chat", exact: true }).first();
  await expect(button).toBeVisible({ timeout: 120_000 });
  await button.click();
}

/** A one-time code to type on a new device, made in Settings → App → Devices as a person does; as it is shown. */
export async function codeToType(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const devices = page.getByRole("region", { name: "Devices" });
  await devices.getByRole("button", { name: "Pair a new device" }).click();
  await devices.getByRole("button", { name: "Type a code instead" }).click();
  const shown = devices
    .getByRole("region", { name: "One-time code" })
    .getByText(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  await expect(shown).toBeVisible();
  return (await shown.textContent()) ?? "";
}

/**
 * Types the prompt and presses Enter, as a person does. A chat that is still opening keeps the text and says so under the
 * box ("Opening session… omp is starting"), and a person waits for that line to go before pressing Enter. The empty chat
 * ("No messages yet.") can already show then.
 */
export async function sendPrompt(composer: Locator, text: string): Promise<void> {
  await composer.fill(text);
  await expect(
    composer
      .page()
      .locator('[data-composer-blocked="true"]')
      .filter({ hasText: "Opening session" }),
  ).toHaveCount(0, { timeout: 120_000 });
  await composer.press("Enter");
}

/**
 * Opens a collapsed tool card the way a person clicks its line. Every call starts as one line, running or finished, so
 * its body (a command's output, a task's transcript, a hub roster) is on the page only once the card opens. A card that
 * is open already is left open.
 */
export async function openToolCard(card: Locator): Promise<void> {
  const line = card.locator('[data-slot="u3-tool-card-trigger"]').first();
  if ((await line.getAttribute("aria-expanded")) !== "true") await line.click();
}

/** Opens every collapsed tool card on the page, one line at a time, as a person would. Bounded: a card that stays closed stops the loop. */
export async function openAllToolCards(page: Page): Promise<void> {
  const collapsed = page.locator('[data-slot="u3-tool-card-trigger"][aria-expanded="false"]');
  for (let opened = 0; opened < 60; opened += 1) {
    if ((await collapsed.count()) === 0) return;
    await collapsed.first().click();
  }
}

/**
 * Starting the app's server and a real omp takes seconds on a quiet machine and well over 30 s when many agents run
 * tests at once (load above 40 on 20 cores). The wait ends the moment the line arrives, so a longer limit costs
 * nothing when the start is quick, and only a start that never happens waits the full time. It stays below the
 * 90 s a test gets from `testInfo.slow()`, so a start that never happens reports this error, not a bare timeout.
 */
const READINESS_TIMEOUT_MS = 80_000;

function waitForLine(process: ChildProcess, predicate: (line: string) => boolean): Promise<string> {
  const stdout = process.stdout;
  if (!stdout) return Promise.reject(new Error("Child process stdout is unavailable"));
  const reader = createInterface({ input: stdout });
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const timer = setTimeout(() => {
    reader.close();
    reject(new Error("Timed out waiting for child process readiness"));
  }, READINESS_TIMEOUT_MS);
  process.once("error", (error) => {
    clearTimeout(timer);
    reader.close();
    reject(error);
  });
  process.once("exit", (code) => {
    if (code === 0) return;
    clearTimeout(timer);
    reader.close();
    reject(new Error(`Child process exited before readiness (${code})`));
  });
  reader.on("line", (line) => {
    if (!predicate(line)) return;
    clearTimeout(timer);
    reader.close();
    resolve(line);
  });
  return promise;
}

async function startProvider(
  agentDir: string,
  env: Record<string, string>,
): Promise<{ readonly process: ChildProcess; readonly origin: string }> {
  const child = spawn("bun", [FAKE_PROVIDER, agentDir], {
    cwd: agentDir,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const ready = await waitForLine(child, (value) => value.startsWith("READY "));
  return { process: child, origin: `http://127.0.0.1:${ready.slice("READY ".length)}` };
}

/**
 * What pi's program is told of its model and its plugins, which are those a build has (`src/harness/pi/main.ts`). It has
 * none of the server's keys, by which it would take a real provider's model.
 */
const piEnv = (pi: Pi, modelAt = "", env: Readonly<Record<string, string>>) => ({
  ...Object.fromEntries(
    Object.keys(env)
      .filter((name) => /_(?:KEY|TOKEN)$/.test(name))
      .map((name) => [name, ""]),
  ),
  TRY_PI: JSON.stringify({
    url: `${modelAt}/v1`,
    window: 100_000,
    settings: {},
    plugins: ["web", "background", "todo", "helpers"],
    searchAt: modelAt,
    ...(pi === true ? {} : pi),
    // Whose accounts are the fake provider's.
    ...(typeof pi === "object" && pi.signIn === true ? { signIn: modelAt } : {}),
  }),
});

async function startServer(
  root: string,
  env: Record<string, string>,
  options: {
    readonly idleCloseMs: number | undefined;
    readonly seedSessions: number;
    readonly seedLongTurn: number;
    readonly seedToolResults: SeedToolResults | undefined;
    readonly seedEntries: SeedEntries | undefined;
    readonly ompBinary: string | undefined;
    readonly chatWrapper: string | undefined;
    readonly defaultModel: boolean;
    readonly noModel: boolean;
    readonly port: number;
    readonly serverFolder: string;
    readonly fileWatchFailure: "watcher-limit" | undefined;
    readonly echo: Echo;
    readonly pi: Pi;
    /** Where the fake model answers. */
    readonly modelAt: string | undefined;
  },
): Promise<{ readonly process: ChildProcess; readonly url: string }> {
  const script = join(root, "app-root-server.ts");
  const beside = [
    ...(options.echo === false
      ? []
      : [
          `echoHarness(at, ${options.echo === true ? "undefined" : JSON.stringify(options.echo.limits)})`,
        ]),
    ...(options.pi === false
      ? []
      : [
          `piHarness({ ...at, command: [process.execPath, ${JSON.stringify(PI_PROGRAM)}], env: ${JSON.stringify(piEnv(options.pi, options.modelAt, env))} })`,
        ]),
  ];
  await writeFile(
    script,
    `import { existsSync } from "node:fs";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createCompositionServer } from ${JSON.stringify(SERVER_SCRIPT)};
import { createLogger } from ${JSON.stringify(LOGGING)};
import { sessionBucketName } from ${JSON.stringify(SESSION_PATHS)};
import { FileWatchRegistry } from ${JSON.stringify(FILE_WATCH_REGISTRY)};
import { echoHarness } from ${JSON.stringify(ECHO)};
import { piHarness } from ${JSON.stringify(PI)};
// Not as the server starts again: what was said in the chat since is in the file.
const chatFile = async (file, lines, when) => {
  if (existsSync(file)) return;
  await writeFile(file, lines.map((line) => JSON.stringify(line)).join("\\n") + "\\n");
  await utimes(file, when, when);
};
// Old chats written the way omp writes them, before the app starts.
const seed = ${options.seedSessions};
if (seed > 0) {
  const folder = ${JSON.stringify(join(root, "workspace"))};
  const bucket = join(${JSON.stringify(join(root, "agent"))}, "sessions", sessionBucketName(folder, { home: ${JSON.stringify(join(root, "home"))} }));
  await mkdir(bucket, { recursive: true });
  for (let index = 0; index < seed; index += 1) {
    const id = "01a00000-0000-7000-8000-" + String(index).padStart(12, "0");
    const when = new Date(Date.UTC(2026, 8, 1) + index * 3600000);
    const stamp = when.toISOString();
    const lines = [
      { type: "session", version: 3, id, timestamp: stamp, cwd: folder },
      { type: "message", id: "m" + index, parentId: null, timestamp: stamp, message: { role: "user", content: [{ type: "text", text: "Seeded chat " + (index + 1) }], timestamp: when.getTime() } },
    ];
    const file = join(bucket, stamp.replace(/[:.]/g, "-") + "_" + id + ".jsonl");
    await chatFile(file, lines, when);
  }
}
// One chat with a single very long turn: a user prompt, then this many bash steps, then an answer.
const longTurn = ${options.seedLongTurn};
if (longTurn > 0) {
  const folder = ${JSON.stringify(join(root, "workspace"))};
  const bucket = join(${JSON.stringify(join(root, "agent"))}, "sessions", sessionBucketName(folder, { home: ${JSON.stringify(join(root, "home"))} }));
  await mkdir(bucket, { recursive: true });
  const id = "01a11111-0000-7000-8000-000000000001";
  const when = new Date(Date.UTC(2026, 9, 1));
  const stamp = when.toISOString();
  const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const lines = [{ type: "session", version: 3, id, timestamp: stamp, cwd: folder }];
  let parent = null;
  let count = 0;
  const add = (message) => {
    const entryId = "e" + String(count++).padStart(6, "0");
    lines.push({ type: "message", id: entryId, parentId: parent, timestamp: stamp, message });
    parent = entryId;
  };
  add({ role: "user", content: [{ type: "text", text: "Run the long job" }], timestamp: when.getTime() });
  for (let step = 0; step < longTurn; step += 1) {
    add({ role: "assistant", content: [{ type: "toolCall", id: "call_" + step, name: "bash", arguments: { command: "echo step-" + step } }], api: "openai-completions", provider: "fake", model: "fake-model", usage, stopReason: "toolUse", timestamp: when.getTime() });
    add({ role: "toolResult", toolCallId: "call_" + step, toolName: "bash", content: [{ type: "text", text: "step-" + step }], isError: false, timestamp: when.getTime() });
  }
  add({ role: "assistant", content: [{ type: "text", text: "All " + longTurn + " steps are done." }], api: "openai-completions", provider: "fake", model: "fake-model", usage, stopReason: "stop", timestamp: when.getTime() });
  const file = join(bucket, stamp.replace(/[:.]/g, "-") + "_" + id + ".jsonl");
  await chatFile(file, lines, when);
}
// One chat from real tool results (a list of { toolName, args, result: { content, details }, isError }):
// every sample is its own turn, so the cards are rendered by the real history loader and the real registry.
const samples = ${JSON.stringify(options.seedToolResults?.results ?? [])};
if (samples.length > 0) {
  const folder = ${JSON.stringify(join(root, "workspace"))};
  const bucket = join(${JSON.stringify(join(root, "agent"))}, "sessions", sessionBucketName(folder, { home: ${JSON.stringify(join(root, "home"))} }));
  await mkdir(bucket, { recursive: true });
  const id = "01a22222-0000-7000-8000-000000000002";
  const when = new Date(Date.UTC(2026, 9, 2));
  const stamp = when.toISOString();
  const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const lines = [{ type: "session", version: 3, id, timestamp: stamp, cwd: folder }];
  let parent = null;
  let count = 0;
  const add = (message) => {
    const entryId = "e" + String(count++).padStart(6, "0");
    lines.push({ type: "message", id: entryId, parentId: parent, timestamp: stamp, message });
    parent = entryId;
  };
  const base = { api: "openai-completions", provider: "fake", model: "fake-model", usage, timestamp: when.getTime() };
  samples.forEach((sample, index) => {
    const callId = "call_" + index;
    add({ role: "user", content: [{ type: "text", text: "sample " + index + ": " + sample.toolName }], timestamp: when.getTime() });
    add({ ...base, role: "assistant", content: [{ type: "toolCall", id: callId, name: sample.toolName, arguments: sample.args ?? {} }], stopReason: "toolUse" });
    add({ role: "toolResult", toolCallId: callId, toolName: sample.toolName, content: sample.result.content, ...(sample.result.details === undefined ? {} : { details: sample.result.details }), isError: sample.isError === true, timestamp: when.getTime() });
    add({ ...base, role: "assistant", content: [{ type: "text", text: "end of sample " + index }], stopReason: "stop" });
  });
  const file = join(bucket, stamp.replace(/[:.]/g, "-") + "_" + id + ".jsonl");
  await chatFile(file, lines, when);
}
// One chat of raw session entries (the harness adds id and parentId, and a time to an entry without one).
const seededEntries = ${JSON.stringify(options.seedEntries?.entries ?? [])};
if (seededEntries.length > 0) {
  const folder = ${JSON.stringify(join(root, "workspace"))};
  const bucket = join(${JSON.stringify(join(root, "agent"))}, "sessions", sessionBucketName(folder, { home: ${JSON.stringify(join(root, "home"))} }));
  await mkdir(bucket, { recursive: true });
  const id = "01a33333-0000-7000-8000-000000000003";
  const when = new Date(Date.UTC(2026, 9, 3));
  const stamp = when.toISOString();
  const lines = [{ type: "session", version: 3, id, timestamp: stamp, cwd: folder }];
  let parent = null;
  seededEntries.forEach((entry, index) => {
    const entryId = "e" + String(index).padStart(6, "0");
    lines.push({ ...entry, id: entryId, parentId: parent, timestamp: entry.timestamp ?? stamp });
    parent = entryId;
  });
  const file = join(bucket, stamp.replace(/[:.]/g, "-") + "_" + id + ".jsonl");
  await chatFile(file, lines, when);
}
const fileWatch = ${
      options.fileWatchFailure === "watcher-limit"
        ? `new FileWatchRegistry({
  watchDirectory: () => {
    throw Object.assign(new Error("EMFILE"), { code: "EMFILE" });
  },
})`
        : "undefined"
    };
const server = await createCompositionServer({
  port: ${options.port},
  cwd: ${JSON.stringify(options.serverFolder)},
  env: process.env,
  homeDir: ${JSON.stringify(join(root, "home"))},
  agentDir: ${JSON.stringify(join(root, "agent"))},
  appDataDir: ${JSON.stringify(join(root, "app-data"))},
  // omp's commands come from the chat host this server runs (\`OMP_APP_CHAT_HOST_BIN\`), as an install's do; a spec's
  // \`ompBinary\` replaces them.
  ompBin: ${options.ompBinary === undefined ? "undefined" : JSON.stringify(options.ompBinary)},
  chatWrapper: ${options.chatWrapper === undefined ? "undefined" : JSON.stringify(options.chatWrapper)},
  ompArgs: ${options.noModel || !options.defaultModel ? "[]" : '["--model", "fake/fake-model"]'},
  fileWatch,
  harnesses: ${beside.length === 0 ? "undefined" : `(at) => [${beside.join(", ")}]`},
  idleCloseMs: ${options.idleCloseMs === undefined ? "undefined" : options.idleCloseMs},
  logger: createLogger({ dir: ${JSON.stringify(join(root, "logs"))} }),
  statsIntervalMs: 1000,
  // No release is newer: the notice of one stood over the page's buttons wherever GitHub could be asked.
  askReleases: async () => new Response("{}", { status: 404 }),
});
console.log("APP_ROOT_READY " + JSON.stringify({ url: server.url, token: server.token }));
const stop = () => void server.stop().finally(() => process.exit(0));
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
`,
  );
  const child = spawn("bun", [script], {
    cwd: APP_ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const line = await waitForLine(child, (value) => value.startsWith("APP_ROOT_READY "));
  const launch = JSON.parse(line.slice("APP_ROOT_READY ".length)) as { url: string; token: string };
  return { process: child, url: `${launch.url}/#token=${encodeURIComponent(launch.token)}` };
}

async function stopChild(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null) return;
  const { promise, resolve } = Promise.withResolvers<void>();
  child.once("exit", () => resolve());
  child.kill("SIGTERM");
  await promise;
}

/**
 * The fake provider turns omp's `native` provider off, and that provider loads skills from the agent folder. A spec that
 * seeds a skill calls this to turn `native` back on; every other provider stays off, as the fake provider has them (#1377).
 */
export async function enableNativeSkills(agentDir: string): Promise<void> {
  await writeFile(
    join(agentDir, "config.yml"),
    [
      "disabledProviders:",
      "  - agents-md",
      "  - agents",
      "  - claude",
      "  - codex",
      "  - gemini",
      "  - github",
      "  - opencode",
      "",
    ].join("\n"),
  );
}

/** Live tests run when `OMP_APP_REAL_OMP=1`; they then need the app's omp, and a missing one fails them, never skips them. */
export const realOmpEnabled = process.env.OMP_APP_REAL_OMP === "1";

/** Files for the chat's workspace folder, and whether that folder is a git repository (`git init`). */
export interface SeedWorkspace {
  readonly files: Readonly<Record<string, string>>;
  readonly gitRepo: boolean;
}

/**
 * A test with a `realApp` fixture: a fresh composed app per test, torn down afterwards. A spec can
 * shorten how long an unwatched chat's omp process lives with `realTest.use({ idleCloseMs })`, and
 * start with that many old chats already in the folder with `realTest.use({ seedSessions })`, or with
 * one chat holding a single turn of that many steps with `realTest.use({ seedLongTurn })`, or with one
 * chat made of recorded tool results with `realTest.use({ seedToolResults: { results } })` (one turn
 * each, in order), or with one made of raw session entries with `realTest.use({ seedEntries: {
 * entries } })`. `realTest.use({ ompBinary })` replaces the omp that answers omp's commands (`--version`, `models`,
 * `usage`, `config`), for a spec about omp being missing or answering differently. `realTest.use({ chatWrapper })` runs
 * every chat through a program given the chat's whole command as its arguments, ending with `exec "$@"`: a spec that
 * delays a chat's start, adds arguments to it or filters its frames.
 * Fake files in the agent's `extensions` folder appear in omp's extension catalog: `realTest.use({ seedExtensions: { "name.ts": source } })`.
 * A spec that needs `@` file mentions seeds files with `realTest.use({ seedWorkspace: { files, gitRepo: true } })`; file search lists git files only.
 * A spec that needs omp's environment overrides (for example `PI_AUTO_QA=0`) starts the app with `realTest.use({ serverEnv: { PI_AUTO_QA: "0" } })`.
 * A spec that needs a value omp reads from the agent folder's `.env` file (not the process environment) writes it with `realTest.use({ seedAgentDotEnv: "PI_INTENT_TRACING=0\n" })` before the app starts.
 * A spec can seed files in omp's agent folder before the fake provider and app server start with `realTest.use({ seedAgentFiles: { "RULES.md": text } })`.
 * A notice test can exercise the watcher-limit message with `realTest.use({ fileWatchFailure: "watcher-limit" })`.
 * A spec whose default folder is the home folder, as on the desktop (the server runs in it), uses `realTest.use({ serverInHome: true })`.
 * A server that runs chats of another harness beside omp's, the echo, is `realTest.use({ echo: true })`; one whose chats
 * on pi ask the fake model too, `realTest.use({ pi: true })`.
 */
export const realTest = test.extend<{
  realApp: RealApp;
  idleCloseMs: number | undefined;
  seedSessions: number;
  seedLongTurn: number;
  seedToolResults: SeedToolResults | undefined;
  seedEntries: SeedEntries | undefined;
  seedExtensions: Readonly<Record<string, string>>;
  seedAgentFiles: Readonly<Record<string, string>>;
  seedAgentDotEnv: string | undefined;
  seedWorkspace: SeedWorkspace | undefined;
  ompBinary: string | undefined;
  chatWrapper: string | undefined;
  defaultModel: boolean;
  noModel: boolean;
  fileWatchFailure: "watcher-limit" | undefined;
  serverPort: number;
  /** Extra environment for the app's server and the omp it starts (omp reads these as overrides). */
  serverEnv: Readonly<Record<string, string>>;
  /** The app's default folder is the home folder: the server runs in it, as on the desktop. */
  serverInHome: boolean;
  /** Beside omp's chats the server runs those of the echo (`packages/server/test/harness-echo/`), as no build does. */
  echo: Echo;
  /** Beside omp's chats the server runs pi's, with the program of pi's own tests. */
  pi: Pi;
}>({
  idleCloseMs: [undefined, { option: true }],
  seedSessions: [0, { option: true }],
  seedLongTurn: [0, { option: true }],
  seedToolResults: [undefined, { option: true }],
  seedEntries: [undefined, { option: true }],
  seedExtensions: [{}, { option: true }],
  seedAgentFiles: [{}, { option: true }],
  seedAgentDotEnv: [undefined, { option: true }],
  seedWorkspace: [undefined, { option: true }],
  ompBinary: [undefined, { option: true }],
  chatWrapper: [undefined, { option: true }],
  defaultModel: [true, { option: true }],
  noModel: [false, { option: true }],
  serverPort: [0, { option: true }],
  serverEnv: [{}, { option: true }],
  fileWatchFailure: [undefined, { option: true }],
  serverInHome: [false, { option: true }],
  echo: [false, { option: true }],
  pi: [false, { option: true }],
  realApp: async (
    {
      browser,
      idleCloseMs,
      seedSessions,
      seedLongTurn,
      seedToolResults,
      seedEntries,
      seedExtensions,
      seedAgentFiles,
      seedAgentDotEnv,
      seedWorkspace,
      ompBinary,
      chatWrapper,
      defaultModel,
      noModel,
      serverPort,
      serverEnv,
      serverInHome,
      fileWatchFailure,
      echo,
      pi,
    },
    use,
    testInfo,
  ) => {
    testInfo.skip(!realOmpEnabled, "needs OMP_APP_REAL_OMP=1");
    if (!existsSync(REAL_OMP)) {
      throw new Error(
        `The app's chat host is not built (OMP_APP_CHAT_HOST_BIN is "${REAL_OMP}"): run the live tests through Playwright, whose global setup builds it, or set OMP_APP_CHAT_HOST_BIN to a compiled one.`,
      );
    }
    // Real omp starts a process per chat: a loaded machine needs more than the default 30 s.
    testInfo.slow();
    await mkdir(resolve(APP_ROOT, ".data"), { recursive: true });
    const root = await mkdtemp(join(resolve(APP_ROOT, ".data"), "real-omp-e2e-"));
    const home = join(root, "home");
    const agentDir = join(root, "agent");
    const appDataDir = join(root, "app-data");
    const folder = join(root, "workspace");
    const otherFolder = join(root, "other-workspace");
    await Promise.all([home, agentDir, appDataDir, folder, otherFolder].map((path) => mkdir(path)));
    // Files omp discovers in its agent folder, written before the fake provider and app server start.
    for (const [name, source] of Object.entries(seedAgentFiles)) {
      await writeFile(join(agentDir, name), source);
    }
    // A value omp reads from the agent folder's `.env`, written before the app and its server start.
    if (seedAgentDotEnv !== undefined) await writeFile(join(agentDir, ".env"), seedAgentDotEnv);
    // Fake files for omp's extension catalog: a file in `<agent>/extensions` is listed as an extension.
    if (Object.keys(seedExtensions).length > 0) {
      await mkdir(join(agentDir, "extensions"));
      for (const [name, source] of Object.entries(seedExtensions)) {
        await writeFile(join(agentDir, "extensions", name), source);
      }
    }
    // Files for the chat's workspace folder, in a git repository when the spec asks for one.
    if (seedWorkspace !== undefined) {
      for (const [name, source] of Object.entries(seedWorkspace.files)) {
        const target = join(folder, name);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, source);
      }
      if (seedWorkspace.gitRepo) execFileSync("git", ["init", "-q"], { cwd: folder });
    }
    // A no-model run has no provider key, so omp has no model and says so.
    const inherited: NodeJS.ProcessEnv = { ...process.env };
    if (noModel)
      for (const key of Object.keys(inherited)) if (key.endsWith("_API_KEY")) delete inherited[key];
    // The running app's own settings on this computer (the address other computers open it at, the pages that frame
    // it, its chat hosts) never reach a test's server: only a spec's `serverEnv` sets them. Nor do the variables the app
    // gives its chats' omp, which a shell inside one of them has: its settings overlay (`PI_CONFIG_FILES`, the app's
    // usage policy) and that chat's session (`PI_SESSION_FILE`, `PI_SESSION_ID`). Nor does the user's runtime folder: agent
    // access keeps its socket there, one server for an account, so of two tests at once the second had none.
    for (const key of [
      "XDG_RUNTIME_DIR",
      "OMP_APP_REMOTE_ORIGIN",
      "OMP_APP_FRAME_ANCESTORS",
      "OMP_APP_HOST_SOCKET",
      "OMP_APP_DETACHED_HOSTS",
      "PI_CONFIG_FILES",
      "PI_SESSION_FILE",
      "PI_SESSION_ID",
    ])
      delete inherited[key];
    const env = {
      ...inherited,
      HOME: home,
      PI_CODING_AGENT_DIR: agentDir,
      OMP_APP_DATA_DIR: appDataDir,
      ...(noModel ? {} : { ANTHROPIC_API_KEY: ["sk", "ant", "k".repeat(30)].join("-") }),
      // omp names chats in the app (#2798); specs find their chats by their first message, so omp leaves them unnamed
      // here unless a spec turns it back on (`serverEnv: { PI_NO_TITLE: "" }`).
      PI_NO_TITLE: "1",
      ...serverEnv,
    };
    let provider: Awaited<ReturnType<typeof startProvider>> | undefined;
    let server: { readonly process: ChildProcess; readonly url: string } | undefined;
    const pages: Page[] = [];
    const contexts: BrowserContext[] = [];
    const extraOmp: ChildProcess[] = [];
    const problems: string[] = [];
    const allowed: RegExp[] = [];
    const misfits: string[] = [];
    const allowedMisfits: RegExp[] = [];
    const watched = new WeakSet<BrowserContext>();
    try {
      provider = noModel ? undefined : await startProvider(agentDir, env);
      server = await startServer(root, env, {
        idleCloseMs,
        seedSessions,
        seedLongTurn,
        seedToolResults,
        seedEntries,
        ompBinary,
        chatWrapper,
        defaultModel,
        noModel,
        port: serverPort,
        serverFolder: serverInHome ? home : folder,
        fileWatchFailure,
        echo,
        pi,
        modelAt: provider?.origin,
      });
      // A port of 0 is a free port picked at each start. The first start's port is kept, so a restart comes back at the
      // same address (and the browser's storage for that address still applies).
      const keptPort = serverPort === 0 ? Number(new URL(server.url).port) : serverPort;
      let url = server.url;
      const open = async (options: OpenOptions = {}): Promise<Page> => {
        const context = options.context ?? (await browser.newContext());
        if (!options.context) contexts.push(context);
        if (!watched.has(context)) {
          watched.add(context);
          await context.exposeBinding("__ompMisfit", (_source, one: Record<string, unknown>) => {
            misfits.push(
              `${one.kind}: ${one.place} (${one.px} px, window ${one.width}): ${one.words}`,
            );
          });
          await context.addInitScript(() => {
            const page = window as unknown as {
              __ompMisfit: (one: unknown) => void;
              __ompMisfits: unknown;
            };
            page.__ompMisfits = {
              everyMs: 500,
              stillMs: 500,
              found: (one: unknown) => page.__ompMisfit(one),
            };
          });
          // WebKit on Linux ends the page about every tenth time as a menu that moved in shuts again; the same build on a
          // Mac did not in 600 times. Here they open without moving.
          if (context.browser()?.browserType().name() === "webkit" && process.platform === "linux")
            await context.addInitScript(() => {
              const still = new CSSStyleSheet();
              still.replaceSync("[data-open] { animation: none !important; }");
              document.adoptedStyleSheets = [...document.adoptedStyleSheets, still];
            });
        }
        const page = await context.newPage();
        pages.push(page);
        page.on("console", (message) => {
          if (message.type() !== "error") return;
          // The browser's own line for a link the page made ready beside a slow one and then did not need.
          if (/WebSocket is closed before the connection is established/.test(message.text()))
            return;
          problems.push(`console error: ${message.text()}`);
        });
        // With where it was thrown: the words alone ("reading 'filter'") name no place in the page's code.
        page.on("pageerror", (error) => {
          // WebKit's words for a request that a reload cut short, though the page catches it: the link's ping is under
          // way at any moment.
          if (/\/ping due to access control checks\.$/.test(error.message)) return;
          // PDF.js throws it in its own worker for a file that is closed while it is read.
          if (error.message === "Worker was terminated") return;
          problems.push(
            `page error: ${error.message}${(error.stack ?? "").split("\n").slice(1, 5).join("")}`,
          );
        });
        await options.beforeLoad?.(page);
        const address = new URL(url);
        address.pathname = options.path ?? "/";
        if (options.host !== undefined) address.host = options.host;
        if (options.search !== undefined) address.search = options.search;
        if (options.hash !== undefined) address.hash = options.hash;
        await page.goto(address.toString());
        if (options.expectApp !== false) {
          // The app's first paint can take that long while other tests' browsers, servers and omps start.
          await expect(page.locator("[data-app-root='true']")).toBeVisible({ timeout: 30_000 });
        }
        return page;
      };
      // A restart keeps the same data, workspace and port, so the app finds its saved state. It returns a new launch link.
      const restartServer = async (next?: Readonly<Record<string, string>>): Promise<string> => {
        await stopChild(server?.process);
        if (next !== undefined) Object.assign(env, next);
        server = await startServer(root, env, {
          idleCloseMs,
          seedSessions,
          seedLongTurn,
          seedToolResults,
          seedEntries,
          ompBinary,
          chatWrapper,
          defaultModel,
          noModel,
          port: keptPort,
          serverFolder: serverInHome ? home : folder,
          fileWatchFailure,
          echo,
          pi,
          modelAt: provider?.origin,
        });
        url = server.url;
        serverPid = server.process.pid;
        return url;
      };
      let serverPid: number | undefined = server.process.pid;
      const ompProcesses = (): readonly number[] => {
        if (serverPid === undefined) return [];
        let listing: string;
        try {
          listing = execFileSync("ps", ["-o", "pid=,args=", "--ppid", String(serverPid)], {
            encoding: "utf8",
          });
        } catch {
          return []; // ps exits with status 1 when the server has no child processes
        }
        return (
          listing
            .split("\n")
            // Each chat's host runs with this argument (`CHAT_HOST_CHAT_ARG`, contracts `chat-host/args.ts`).
            .filter((line) => line.includes("__omp_app_chat"))
            .map((line) => Number.parseInt(line.trim(), 10))
        );
      };
      const logFile = join(root, "logs", "omp-app.log");
      const log = (): string => (existsSync(logFile) ? readFileSync(logFile, "utf8") : "");
      await use({
        folder,
        otherFolder,
        mcpConfigPath: join(agentDir, "mcp.json"),
        open,
        problems,
        ompProcesses,
        log,
        get token() {
          return decodeURIComponent(new URL(url).hash.replace(/^#token=/, ""));
        },
        get origin() {
          return new URL(url).origin;
        },
        restartServer,
        appDataDir,
        agentDir,
        allowProblem: (pattern) => void allowed.push(pattern),
        misfits,
        allowMisfit: (pattern) => void allowedMisfits.push(pattern),
        startOmp: (args) => {
          const child = spawn(REAL_OMP, [CHAT_HOST_CHAT_ARG, ...args], {
            cwd: folder,
            env,
            stdio: ["pipe", "pipe", "pipe"],
          });
          readHostLines(child);
          extraOmp.push(child);
          return child;
        },
      });
      expect(
        problems.filter((problem) => !allowed.some((pattern) => pattern.test(problem))),
      ).toEqual([]);
      expect(
        misfits.filter((one) => !allowedMisfits.some((pattern) => pattern.test(one))),
        "what does not fit on the screen",
      ).toEqual([]);
    } finally {
      await Promise.all(pages.map((page) => page.close().catch(() => undefined)));
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
      for (const child of extraOmp) await stopChild(child);
      await stopChild(server?.process);
      provider?.process.stdin?.end();
      await stopChild(provider?.process);
      // What the server said, beside a failed test's pictures.
      if (testInfo.status !== testInfo.expectedStatus)
        await cp(join(root, "logs"), testInfo.outputPath("server-log"), { recursive: true }).catch(
          () => undefined,
        );
      // A chat's omp can still be writing its last lines as the server stops: a file that appears during the removal
      // makes it fail with ENOTEMPTY, which `rm` retries.
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  },
});

export { expect };
