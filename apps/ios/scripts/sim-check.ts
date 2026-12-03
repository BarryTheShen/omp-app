/**
 * The iPhone app's check in the iOS simulator (#112): the app built for the simulator, installed and booted by the
 * workflow, against a throwaway server of this checkout with omp's fake model, on the same Mac. The script drives the
 * app's own page through WebKit's remote inspector (`ios_webkit_debug_proxy`, Debug builds are inspectable) and checks
 * what only the app does: pairing from `capacitor://localhost`, the key in the Keychain across a relaunch, a server
 * restart, a device removed on the server, the microphone, and a busy session. Each step writes a screenshot and the
 * page's text to the output folder; the run ends with `report.md` and fails when a step failed.
 *
 *   bun apps/ios/scripts/sim-check.ts <simulator udid> <output folder>
 *
 * With `SIM_RELAY=1` it also runs GlanceKit's live relay tests (`apps/native/modules/glance/ios/GlanceKit`, what the watch asks of the
 * iPhone app, on a key of its own); with `SIM_WATCH_UDID` (a watch simulator paired with this iPhone) and
 * `SIM_WATCH_APP` (the built watch app), the watch app sends requests through the iPhone app to this server.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const ROOT = resolve(import.meta.dir, "../../..");
const SERVER_SCRIPT = join(ROOT, "packages/server/scripts/dev.ts");
const LOGGING = join(ROOT, "packages/server/src/logging/index.ts");
const FAKE_PROVIDER = join(ROOT, "packages/server/test/fake-provider/fake-openai-server.ts");
const BUNDLE = "app.ompapp.client";

const [udid, outArg] = process.argv.slice(2);
if (udid === undefined || outArg === undefined) {
  console.error("usage: sim-check.ts <simulator udid> <output folder>");
  process.exit(2);
}
const OUT = resolve(outArg);
await mkdir(OUT, { recursive: true });

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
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

const root = await mkdtemp(join(tmpdir(), "omp-app-sim-"));
const dirs = {
  home: join(root, "home"),
  agent: join(root, "agent"),
  data: join(root, "app-data"),
  workspace: join(root, "workspace"),
  logs: join(root, "logs"),
};
await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true })));
const env: Record<string, string> = {
  ...(process.env as Record<string, string>),
  HOME: dirs.home,
  PI_CODING_AGENT_DIR: dirs.agent,
  OMP_APP_DATA_DIR: dirs.data,
  ANTHROPIC_API_KEY: ["sk", "ant", "k".repeat(30)].join("-"),
  PI_NO_TITLE: "1",
};

const provider = spawn("bun", [FAKE_PROVIDER, dirs.agent], {
  cwd: dirs.agent,
  env,
  stdio: ["pipe", "pipe", "pipe"],
});
await waitForLine(provider, (line) => line.startsWith("READY "), 60_000);
log("fake model ready");

const serverFile = join(root, "server.ts");
await writeFile(
  serverFile,
  `import { createCompositionServer } from ${JSON.stringify(SERVER_SCRIPT)};
import { createLogger } from ${JSON.stringify(LOGGING)};
const server = await createCompositionServer({
  port: Number(process.env.SIM_PORT ?? 0),
  cwd: ${JSON.stringify(dirs.workspace)},
  env: process.env,
  homeDir: ${JSON.stringify(dirs.home)},
  agentDir: ${JSON.stringify(dirs.agent)},
  appDataDir: ${JSON.stringify(dirs.data)},
  ompArgs: ["--model", "fake/fake-model"],
  ...(process.env.SIM_UI_ROOT ? { uiRoot: process.env.SIM_UI_ROOT } : {}),
  logger: createLogger({ dir: ${JSON.stringify(dirs.logs)} }),
});
console.log("APP_ROOT_READY " + JSON.stringify({ url: server.url, token: server.token }));
process.once("SIGTERM", () => void server.stop().finally(() => process.exit(0)));
`,
);

let server: { child: ChildProcess; url: string; token: string } | undefined;
/** Starts the server at `port` (0: any), serving the UI build under `uiRoot` (default: this checkout's `apps/ui/dist`). */
async function startServer(port: number, uiRoot?: string): Promise<void> {
  const child = spawn("bun", [serverFile], {
    cwd: ROOT,
    env: {
      ...env,
      SIM_PORT: String(port),
      ...(uiRoot === undefined ? {} : { SIM_UI_ROOT: uiRoot }),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Everything the server says goes into the run's output (`server.log`), for a step that fails on the server's side.
  for (const stream of [child.stdout, child.stderr])
    stream?.on("data", (chunk) => void appendFile(join(OUT, "server.log"), chunk));
  const line = await waitForLine(child, (value) => value.startsWith("APP_ROOT_READY "), 120_000);
  const ready = JSON.parse(line.slice("APP_ROOT_READY ".length)) as { url: string; token: string };
  server = { child, url: ready.url, token: ready.token };
  log("server at", ready.url);
}
async function stopServer(): Promise<void> {
  const child = server?.child;
  if (child === undefined || child.exitCode !== null) return;
  const exited = new Promise((done) => child.once("exit", done));
  child.kill("SIGTERM");
  await Promise.race([exited, sleep(15_000)]);
}
/** The server's own routes, as `omp-app pair` and `omp-app devices` call them: the launch token, from this computer. */
async function own(path: string, body?: unknown): Promise<unknown> {
  if (server === undefined) throw new Error("no server");
  const answer = await fetch(`${server.url}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${server.token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!answer.ok) throw new Error(`${path}: ${answer.status} ${await answer.text()}`);
  return answer.json();
}

await startServer(0);
if (server === undefined) throw new Error("the server did not start");
const PORT = Number(new URL(server.url).port);

// ---- The simulator and its inspector -----------------------------------------------------------------------------

function simctl(...args: string[]): string {
  const run = spawnSync("xcrun", ["simctl", ...args], { encoding: "utf8", timeout: 120_000 });
  if (run.status !== 0) throw new Error(`simctl ${args.join(" ")}: ${run.stderr || run.stdout}`);
  return run.stdout;
}
const appRunning = (): boolean =>
  spawnSync("xcrun", ["simctl", "spawn", udid, "launchctl", "list"], {
    encoding: "utf8",
  }).stdout.includes(`UIKitApplication:${BUNDLE}`);

function inspectorSocket(): string {
  const listed = spawnSync(
    "sh",
    ["-c", "lsof -aUc launchd_sim 2>/dev/null | grep webinspectord_sim.socket"],
    {
      encoding: "utf8",
    },
  ).stdout;
  const path = /(\/\S+\/com\.apple\.webinspectord_sim\.socket)/.exec(listed)?.[1];
  if (path === undefined) throw new Error(`no simulator inspector socket in: ${listed}`);
  return path;
}

let proxy: ChildProcess | undefined;
function startProxy(): void {
  const socket = inspectorSocket();
  // The list of devices on 9221, each device's pages from 9222 on (the proxy's own default, written out).
  proxy = spawn(
    "ios_webkit_debug_proxy",
    ["-s", `unix:${socket}`, "-F", "-c", "null:9221,:9222-9322"],
    {
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const stream of [proxy.stdout, proxy.stderr])
    stream?.on("data", (chunk) => process.stderr.write(`[iwdp] ${chunk}`));
  log("inspector proxy on", socket);
}

type Json = Record<string, unknown>;
/** One page of the app over WebKit's inspector protocol; iOS 12.2+ wraps each message for the page's target. */
class Inspector {
  private next = 1;
  private readonly pending = new Map<
    number,
    { done: (value: Json) => void; fail: (error: Error) => void }
  >();
  private target: string | undefined;
  readonly console: string[] = [];

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener("message", (event) => this.receive(JSON.parse(String(event.data)) as Json));
  }

  static async open(url: string): Promise<Inspector> {
    const ws = new WebSocket(url);
    await new Promise<void>((done, fail) => {
      ws.addEventListener("open", () => done(), { once: true });
      ws.addEventListener("error", () => fail(new Error(`inspector ${url} did not open`)), {
        once: true,
      });
    });
    const inspector = new Inspector(ws);
    for (let wait = 0; wait < 20 && inspector.target === undefined; wait++) await sleep(100);
    await inspector.send("Runtime.enable", {}).catch(() => undefined);
    await inspector.send("Console.enable", {}).catch(() => undefined);
    return inspector;
  }

  private receive(message: Json): void {
    if (message.method === "Target.targetCreated") {
      const info = (message.params as { targetInfo?: { targetId?: string; type?: string } })
        .targetInfo;
      if (info?.type === "page" || this.target === undefined) this.target = info?.targetId;
      return;
    }
    if (message.method === "Target.dispatchMessageFromTarget") {
      this.receive(JSON.parse(String((message.params as { message: string }).message)) as Json);
      return;
    }
    if (message.method === "Console.messageAdded") {
      const entry = (message.params as { message: { level: string; text: string } }).message;
      if (entry.level === "error" || entry.level === "warning")
        this.console.push(`${entry.level}: ${entry.text}`);
      return;
    }
    const id = message.id as number | undefined;
    if (id === undefined) return;
    const waiting = this.pending.get(id);
    if (waiting === undefined) return;
    this.pending.delete(id);
    if (message.error !== undefined) waiting.fail(new Error(JSON.stringify(message.error)));
    else waiting.done((message.result ?? {}) as Json);
  }

  send(method: string, params: Json): Promise<Json> {
    const id = this.next++;
    const inner = JSON.stringify({ id, method, params });
    const outer =
      this.target === undefined
        ? inner
        : JSON.stringify({
            id: this.next++,
            method: "Target.sendMessageToTarget",
            params: { targetId: this.target, message: inner },
          });
    return new Promise((done, fail) => {
      this.pending.set(id, { done, fail });
      this.ws.send(outer);
      setTimeout(() => {
        if (this.pending.delete(id)) fail(new Error(`${method}: no answer in 20 s`));
      }, 20_000);
    });
  }

  async evaluate<T>(expression: string): Promise<T> {
    // A page that reloaded (pairing, Reload, new pages) lost the helpers: they come back before the expression runs.
    const answer = await this.send("Runtime.evaluate", {
      expression: `if (typeof window.__sim === "undefined") { ${PAGE_HELPERS} }\n;${expression}`,
      returnByValue: true,
    });
    const result = answer.result as { value?: T; description?: string } | undefined;
    if (answer.wasThrown === true) throw new Error(`page threw: ${result?.description ?? "?"}`);
    return result?.value as T;
  }

  close(): void {
    this.ws.close();
  }
}

/** The app's page in the inspector proxy's list, once the app has drawn it; the app is launched again once if not. */
async function attach(ms = 60_000): Promise<Inspector> {
  const until = Date.now() + ms;
  let relaunched = false;
  let last = "";
  while (Date.now() < until) {
    try {
      const devices = (await (await fetch("http://127.0.0.1:9221/json")).json()) as {
        url: string;
      }[];
      for (const device of devices) {
        const pages = (await (await fetch(`http://${device.url}/json`)).json()) as {
          url: string;
          webSocketDebuggerUrl?: string;
        }[];
        last = JSON.stringify(pages.map((page) => page.url));
        const page = pages.find(
          (each) => each.url.startsWith("capacitor://") && each.webSocketDebuggerUrl,
        );
        if (page?.webSocketDebuggerUrl !== undefined)
          return await Inspector.open(page.webSocketDebuggerUrl);
      }
    } catch (error) {
      last = String(error);
    }
    if (!relaunched && until - Date.now() < ms / 2) {
      relaunched = true;
      log(`no page after ${ms / 2000} s (app running: ${appRunning()}); launching it again`);
      spawnSync("xcrun", ["simctl", "terminate", udid, BUNDLE]);
      await sleep(1_000);
      spawnSync("xcrun", ["simctl", "launch", udid, BUNDLE]);
    }
    await sleep(1_000);
  }
  spawnSync("xcrun", ["simctl", "io", udid, "screenshot", join(OUT, "no-page.png")]);
  throw new Error(
    `the app's page never showed in the inspector (app running: ${appRunning()}; last: ${last})`,
  );
}

// ---- Page helpers: run inside the app's page ------------------------------------------------------------------------

const PAGE_HELPERS = `
window.__sim = {
  visible(el) { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; },
  nameOf(el) { return (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\\s+/g, " "); },
  button(name) {
    return [...document.querySelectorAll("button,[role=button],[role=tab],a")].find((el) => __sim.visible(el) && __sim.nameOf(el) === name) ?? null;
  },
  buttons() { return [...document.querySelectorAll("button,[role=button],[role=tab]")].filter(__sim.visible).map(__sim.nameOf).filter(Boolean); },
  field(label) {
    const byLabel = [...document.querySelectorAll("label")].find((el) => el.textContent.trim() === label);
    if (byLabel && byLabel.htmlFor) return document.getElementById(byLabel.htmlFor);
    return document.querySelector('[aria-label="' + label + '"]');
  },
  fill(label, value) {
    const el = __sim.field(label);
    if (!el) return "no field " + label;
    el.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return "ok";
  },
  click(name) {
    const el = __sim.button(name);
    if (!el) return "no button " + name;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return "disabled " + name;
    el.click();
    return "ok";
  },
  text() { return document.body.innerText; },
};
window.__simErrors = window.__simErrors || [];
if (!window.__simWatching) {
  window.__simWatching = true;
  addEventListener("error", (event) => __simErrors.push("error: " + event.message));
  addEventListener("unhandledrejection", (event) => __simErrors.push("rejection: " + String(event.reason && event.reason.message || event.reason)));
}
"ready";
`;

// The inspector proxy, then the app, then its page.
startProxy();
await sleep(1_000);
simctl("launch", udid, BUNDLE);
/** The app's page; attached again after each relaunch (`attachPage`). */
let page: Inspector = await attach();
await page.evaluate(PAGE_HELPERS);
async function attachPage(): Promise<void> {
  page = await attach();
  await page.evaluate(PAGE_HELPERS);
}
async function act(expression: string): Promise<void> {
  const result = await page.evaluate<string>(expression);
  if (result !== "ok") throw new Error(result);
}
async function waitFor(what: string, expression: string, ms = 30_000): Promise<number> {
  const started = Date.now();
  while (Date.now() - started < ms) {
    try {
      if (
        await page.evaluate<boolean>(
          `(() => { try { return !!(${expression}); } catch { return false; } })()`,
        )
      )
        return Date.now() - started;
    } catch {
      // The page reloads or the app relaunches: try again.
    }
    await sleep(250);
  }
  throw new Error(`waited ${ms} ms for ${what}`);
}
const hasText = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;

// ---- The steps -----------------------------------------------------------------------------------------------------

interface Outcome {
  readonly step: string;
  readonly ok: boolean;
  readonly ms: number;
  readonly note: string;
}
const outcomes: Outcome[] = [];
let shot = 0;
async function evidence(step: string): Promise<string[]> {
  shot += 1;
  const name = `${String(shot).padStart(2, "0")}-${step.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
  spawnSync("xcrun", ["simctl", "io", udid, "screenshot", join(OUT, `${name}.png`)]);
  let text = "";
  let buttons: string[] = [];
  let errors: string[] = [];
  try {
    text = await page.evaluate<string>("__sim.text()");
    buttons = await page.evaluate<string[]>("__sim.buttons()");
    errors = await page.evaluate<string[]>("window.__simErrors || []");
  } catch (error) {
    text = `(page not readable: ${String(error)})`;
  }
  await writeFile(
    join(OUT, `${name}.txt`),
    `${text}\n\n--- buttons ---\n${buttons.join("\n")}\n\n--- page errors ---\n${errors.join("\n")}\n\n--- console ---\n${page?.console.join("\n") ?? ""}\n`,
  );
  return errors;
}
/** One step: `run` returns a note for the report (or nothing); a throw fails the step and the run goes on. */
async function step(name: string, run: () => Promise<unknown>): Promise<void> {
  const started = Date.now();
  log("STEP", name);
  try {
    const note = String((await run()) ?? "");
    outcomes.push({ step: name, ok: true, ms: Date.now() - started, note });
    log("  ok", note);
  } catch (error) {
    outcomes.push({
      step: name,
      ok: false,
      ms: Date.now() - started,
      note: error instanceof Error ? error.message : String(error),
    });
    log("  FAILED", error);
  }
  await evidence(name).catch(() => undefined);
}

// Ready: the app is drawn with a message box, or (an iPad, which opens on no chat) with its New chat.
const READY = `!!document.querySelector('[data-app-root="true"]') && (!!document.querySelector('[aria-label="Message"]') || !!__sim.button("New chat"))`;
const PAIRING = `!!document.querySelector('main[aria-label="Pair this device"]')`;
/** A chat's message box: on an iPad that opened on no chat, New chat first. */
async function messageBox(): Promise<void> {
  if (await page.evaluate<boolean>(`!!document.querySelector('[aria-label="Message"]')`)) return;
  await act(`__sim.click("New chat")`);
  await waitFor(
    "a new chat's message box",
    `!!document.querySelector('[aria-label="Message"]')`,
    15_000,
  );
}

await step("first screen asks for the server and a code", async () => {
  await waitFor("the pairing screen", PAIRING);
  await waitFor("the address field", `!!__sim.field("Your server's address")`, 5_000);
});

await step("pairs with a pasted pairing link", async () => {
  const made = (await own("/pair/new-code", {})) as { code: string };
  await act(
    `__sim.fill("Your server's address", ${JSON.stringify(`http://127.0.0.1:${PORT}/#pair=${made.code}`)})`,
  );
  await waitFor(
    "the code filled in",
    `__sim.field("One-time code") && __sim.field("One-time code").value.length >= 8`,
    5_000,
  );
  await act(`__sim.click("Pair")`);
  const ms = await waitFor("the app ready after pairing", READY, 60_000);
  const devices = (await own("/pair/devices")) as { devices: { name: string; kind: string }[] };
  const mine = devices.devices.find((device) => device.kind === "iphone-app");
  if (mine === undefined)
    throw new Error(`no iphone-app device among ${JSON.stringify(devices.devices)}`);
  return `ready ${ms} ms after Pair; listed as "${mine.name}" (${mine.kind})`;
});

await step("sends a message and the fake model answers, its box above the keyboard", async () => {
  await messageBox();
  // The keyboard's height as the keyboard plugin says it, for the check below; put away first, so it shows anew.
  await page.evaluate(
    `(document.activeElement instanceof HTMLElement && document.activeElement.blur(), window.__kb = 0, window.Capacitor.Plugins.Keyboard.addListener("keyboardDidShow", (info) => { window.__kb = info.keyboardHeight; }), "listening")`,
  );
  await sleep(1_500);
  // Every write to the message box, with what made it: the sent text came back in the box in 2 of 4 runs
  // (2026-12-01), and only here (the real phone never did it). The page's own setter, wrapped once.
  await page.evaluate(
    `(() => { if (window.__boxLog) return "already"; window.__boxLog = []; const d = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value"); const t0 = performance.now(); Object.defineProperty(HTMLTextAreaElement.prototype, "value", { configurable: true, get: d.get, set(v) { if (this.getAttribute("aria-label") === "Message") window.__boxLog.push(Math.round(performance.now() - t0) + "ms " + JSON.stringify(String(v).slice(0, 60)) + " <- " + (new Error().stack || "").split("\\n").slice(1, 10).join(" | ")); return d.set.call(this, v); } }); return "hooked"; })()`,
  );
  await act(`__sim.fill("Message", "Say hello from the simulator")`);
  await act(`__sim.click("Send")`);
  // The fake model answers "pong" to a message it has no rule for.
  const ms = await waitFor(
    "the fake model's answer",
    `${hasText("Say hello from the simulator")} && /\\bpong\\b/.test(document.querySelector('[aria-label="Transcript"]')?.innerText ?? "")`,
    60_000,
  );
  await sleep(2_000);
  const writes = await page.evaluate<string>(`(window.__boxLog || []).join("\\n")`);
  await writeFile(join(OUT, "box-writes.txt"), `${writes}\n`);
  const left = await page.evaluate<string>(
    `document.querySelector('[aria-label="Message"]')?.value ?? ""`,
  );
  if (left === "Say hello from the simulator")
    throw new Error("the sent text came back in the message box (box-writes.txt names each write)");
  // The box being typed in sits above the keyboard, not behind it (`resize: "none"` left it behind, 2026-12-01).
  await waitFor(
    "the message box above the keyboard",
    `window.__kb > 0 && (() => { const box = document.querySelector('[aria-label="Message"]')?.getBoundingClientRect(); return box !== undefined && box.height > 0 && box.bottom <= screen.height - window.__kb + 2; })()`,
    15_000,
  );
  const bottom = await page.evaluate<string>(
    `String(Math.round(document.querySelector('[aria-label="Message"]').getBoundingClientRect().bottom)) + " of " + String(screen.height - window.__kb)`,
  );
  return `answered in ${ms} ms; box bottom ${bottom} (keyboard top)`;
});

// The sheet stays open (nothing taps it here); the relaunch that follows closes it.
await step("a file the page makes opens the share sheet", async () => {
  await page.evaluate(
    `(window.__share = "asking", window.Capacitor.Plugins.OmpVault.shareFile({ name: "notes.txt", base64: btoa("from the simulator") }).then((done) => { window.__share = "closed " + JSON.stringify(done); }, (error) => { window.__share = "refused " + (error && error.message || error); }), "asked")`,
  );
  await sleep(4_000);
  if (!appRunning()) throw new Error("the app ended");
  const state = await page.evaluate<string>("window.__share");
  if (state.startsWith("refused")) throw new Error(state);
  return `sheet up (the screenshot shows it); share: ${state}`;
});

await step("the microphone: asking for it does not end the app", async () => {
  const context = await page.evaluate<string>(
    `JSON.stringify({ href: location.href, secure: window.isSecureContext, mediaDevices: typeof navigator.mediaDevices })`,
  );
  if (
    !(await page.evaluate<boolean>(
      "!!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)",
    ))
  )
    throw new Error(`the page has no getUserMedia: ${context}`);
  await page.evaluate(
    `(window.__mic = "asking", navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => { window.__mic = "granted " + stream.getAudioTracks().length; stream.getTracks().forEach((t) => t.stop()); }, (error) => { window.__mic = "refused " + error.name + ": " + error.message; }), "asked")`,
  );
  await sleep(5_000);
  if (!appRunning()) throw new Error(`the app ended after asking for the microphone (${context})`);
  const answer = await page.evaluate<string>("window.__mic");
  return `still running; getUserMedia: ${answer}; ${context}`;
});

await step("relaunched, it opens the paired server without pairing again", async () => {
  simctl("terminate", udid, BUNDLE);
  await sleep(2_000);
  page.close();
  simctl("launch", udid, BUNDLE);
  await attachPage();
  const ms = await waitFor("the app ready after relaunch", READY, 60_000);
  return `ready ${ms} ms after launch`;
});

await step("a server restart: the app reconnects by itself", async () => {
  await stopServer();
  await sleep(3_000);
  await startServer(PORT);
  const ms = await waitFor(
    "the connection back",
    `${READY} && !document.body.innerText.includes("Disconnected") && !document.body.innerText.includes("Reconnecting")`,
    90_000,
  );
  return `reconnected ${ms} ms after the server was back`;
});

await step("sent to the background and back, it stays connected", async () => {
  simctl("launch", udid, "com.apple.Preferences");
  await sleep(20_000);
  simctl("launch", udid, BUNDLE);
  const ms = await waitFor(
    "ready again",
    `${READY} && !document.body.innerText.includes("Disconnected")`,
    60_000,
  );
  return `ready ${ms} ms after coming back`;
});

await step("busy: twenty messages in a row, sent or queued while the chat answers", async () => {
  await messageBox();
  const box = `(document.querySelector('[aria-label="Message"]') || {}).value`;
  for (let index = 1; index <= 20; index++) {
    // The box empties once the app took the message (sent, or queued while the chat answers); the next waits for it,
    // so a message the app dropped is named rather than raced past.
    await waitFor(`an empty box before burst message ${index}`, `${box} === ""`, 10_000);
    await act(`__sim.fill("Message", "Burst message ${index}")`);
    const pressed = await page.evaluate<string>(
      `__sim.click("Send") === "ok" ? "Send" : __sim.click("Queue") === "ok" ? "Queue" : "neither"`,
    );
    if (pressed === "neither")
      throw new Error(`burst message ${index}: neither Send nor Queue could be pressed`);
    await waitFor(`burst message ${index} taken (${pressed})`, `${box} === ""`, 10_000);
  }
  await waitFor("the last burst message", hasText("Burst message 20"), 120_000);
  if (!appRunning()) throw new Error("the app ended during the burst");
  const names = await page.evaluate<string[]>("__sim.buttons()");
  return `buttons now: ${names.slice(0, 40).join(" | ")}`;
});

// ---- Live update: the app takes the server's pages (#112) ----------------------------------------------------------

const MAIN = join(ROOT, "apps/ui/src/main.tsx");
/** This checkout's UI built again with one line first in its entry, so the build (its entry script) is another. */
async function buildVariant(name: string, line: string): Promise<string> {
  const outDir = join(root, `ui-${name}`);
  const original = await readFile(MAIN, "utf8");
  try {
    await writeFile(MAIN, `${line}\n${original}`);
    const built = spawnSync("bun", ["x", "vite", "build", "--outDir", outDir, "--emptyOutDir"], {
      cwd: join(ROOT, "apps/ui"),
      encoding: "utf8",
      timeout: 600_000,
    });
    if (built.status !== 0)
      throw new Error(`the ${name} build failed: ${(built.stderr || built.stdout).slice(-1_000)}`);
  } finally {
    await writeFile(MAIN, original);
  }
  return outDir;
}
/** The server again at the same address, serving `uiRoot`; the app reconnects and compares its pages. */
async function serve(uiRoot?: string): Promise<void> {
  await stopServer();
  await sleep(1_000);
  await startServer(PORT, uiRoot);
}
const RUNNING = `(document.querySelector('script[src*="/assets/index-"]') || {}).src || ""`;
const variants: { newer?: string; tooNew?: string; broken?: string } = {};

await step("live update: newer, too-new and broken pages built for the server", async () => {
  variants.newer = await buildVariant("newer", `globalThis.__simBuild = "newer";`);
  variants.tooNew = join(root, "ui-too-new");
  cpSync(variants.newer, variants.tooNew, { recursive: true });
  const index = join(variants.tooNew, "index.html");
  const html = readFileSync(index, "utf8");
  const raised = html.replace(
    'name="omp-app-native" content="1"',
    'name="omp-app-native" content="2"',
  );
  if (raised === html) throw new Error("the build's index.html has no omp-app-native mark");
  writeFileSync(index, raised);
  variants.broken = await buildVariant(
    "broken",
    `throw new Error("sim: these pages fail to start");`,
  );
});

await step("a server whose pages need a newer app: the app says so and keeps its own", async () => {
  if (variants.tooNew === undefined) throw new Error("no build");
  const before = await page.evaluate<string>(RUNNING);
  await serve(variants.tooNew);
  await waitFor("the banner", hasText("could not take them"), 120_000);
  if (!(await page.evaluate<boolean>(hasText("need a newer iPhone app"))))
    throw new Error("the banner gives another reason");
  const after = await page.evaluate<string>(RUNNING);
  if (after !== before) throw new Error(`the running pages changed: ${before} → ${after}`);
  return `kept ${after}`;
});

await step(
  "a server with newer pages: the app downloads them, opens them on Reload and keeps them after a relaunch",
  async () => {
    if (variants.newer === undefined) throw new Error("no build");
    await serve(variants.newer);
    const shown = await waitFor("the update banner", hasText("The app was updated"), 120_000);
    await act(`__sim.click("Reload")`);
    await sleep(3_000);
    page.close();
    await attachPage();
    await waitFor("the newer pages ready", `${READY} && globalThis.__simBuild === "newer"`, 60_000);
    // Past the time a build has to confirm its start: it stays.
    await sleep(35_000);
    if ((await page.evaluate<string>("String(globalThis.__simBuild)")) !== "newer")
      throw new Error("the newer pages were dropped");
    simctl("terminate", udid, BUNDLE);
    await sleep(2_000);
    page.close();
    simctl("launch", udid, BUNDLE);
    await attachPage();
    await waitFor(
      "the newer pages after a relaunch",
      `${READY} && globalThis.__simBuild === "newer"`,
      60_000,
    );
    return `banner ${shown} ms after the server came back; running ${await page.evaluate<string>(RUNNING)}`;
  },
);

await step(
  "a server with pages that fail to start: the app goes back to its own, offers them once more, and after a second failure says why",
  async () => {
    if (variants.broken === undefined) throw new Error("no build");
    await serve(variants.broken);
    // One failure can be the app's (iOS suspended it while the build started): the build is offered a second time.
    for (const attempt of [1, 2]) {
      await waitFor(
        `the update banner (attempt ${attempt})`,
        hasText("The app was updated"),
        120_000,
      );
      await act(`__sim.click("Reload")`);
      await sleep(40_000);
      page.close();
      await attachPage();
      await waitFor(
        `the app's own pages back (attempt ${attempt})`,
        `${READY} && globalThis.__simBuild === undefined`,
        60_000,
      );
    }
    await waitFor("the banner saying why", hasText("did not start in this app"), 120_000);
    if (!appRunning()) throw new Error("the app ended");
    return `own pages again: ${await page.evaluate<string>(RUNNING)}`;
  },
);

await step("the server's own pages again: the app is current and its banner gone", async () => {
  await serve();
  await waitFor("ready", READY, 90_000);
  // A refusal a later look no longer finds takes its banner with it.
  await waitFor("no refusal banner", `!(${hasText("could not take them")})`, 90_000);
});

// ---- The widget and the watch (#112 glance) ---------------------------------------------------------------------------

if (process.env.SIM_RELAY === "1")
  await step("GlanceKit's relay does what the watch does, against this server", async () => {
    const code = (await own("/pair/new-code", {})) as { code: string };
    if (server === undefined) throw new Error("no server");
    // Paired as the iPhone app pairs (its origin, the key kept by the app), as another device than the app itself.
    const answer = await fetch(`${server.url}/pair/code`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "capacitor://localhost" },
      body: JSON.stringify({
        code: code.code,
        name: "GlanceKit relay test",
        kind: "browser",
        keep: "host",
      }),
    });
    const paired = (await answer.json()) as { status: string; key?: string };
    if (paired.key === undefined)
      throw new Error(`pairing: ${answer.status} ${JSON.stringify(paired)}`);
    const run = spawnSync(
      "swift",
      ["test", "--package-path", join(ROOT, "apps/native/modules/glance/ios/GlanceKit"), "--filter", "RelayLiveTests"],
      {
        encoding: "utf8",
        timeout: 300_000,
        env: {
          ...process.env,
          // Each test's lines as they come: a run that is stopped still shows where it was.
          NSUnbufferedIO: "YES",
          OMP_TEST_SERVER: server.url,
          OMP_TEST_KEY: paired.key,
          OMP_TEST_FOLDER: dirs.workspace,
        },
      },
    );
    await writeFile(join(OUT, "relay-live.txt"), `${run.stdout}\n${run.stderr}`);
    const summary = `${run.stdout}${run.stderr}`
      .match(/Executed \d+ tests?, with \d+ failures?[^\n]*/g)
      ?.at(-1);
    if (
      run.status !== 0 ||
      summary === undefined ||
      / with [1-9]/.test(summary) ||
      /skipped/i.test(summary)
    )
      throw new Error(
        `swift test: exit ${run.status}, ${summary ?? "no summary"} (relay-live.txt)`,
      );
    return summary;
  });

const watchUdid = process.env.SIM_WATCH_UDID || undefined;
const watchApp = process.env.SIM_WATCH_APP || undefined;
if (watchUdid !== undefined && watchApp !== undefined) {
  const WATCH_BUNDLE = `${BUNDLE}.watchkitapp`;
  /**
   * Runs the watch app with one request (`-omp-test-request`) and returns its reply as the watch recorded it, with the
   * launch it came on. A watch app just installed may launch before the watch and the iPhone can talk (WatchConnectivity
   * settles a little later), so a launch with no reply in 75 s is tried once more.
   */
  async function fromTheWatch(request: unknown): Promise<{
    ok: boolean;
    problem?: string;
    glance?: { threads: { title: string; kind: string }[]; open: number };
    launch: number;
  }> {
    const data = simctl("get_app_container", watchUdid as string, WATCH_BUNDLE, "data").trim();
    const file = join(data, "Documents", "test-reply.json");
    const encoded = Buffer.from(JSON.stringify(request)).toString("base64");
    for (let launch = 1; launch <= 2; launch += 1) {
      spawnSync("xcrun", ["simctl", "terminate", watchUdid as string, WATCH_BUNDLE]);
      spawnSync("rm", ["-f", file]);
      simctl("launch", watchUdid as string, WATCH_BUNDLE, "-omp-test-request", encoded);
      const until = Date.now() + 75_000;
      while (Date.now() < until) {
        try {
          return { ...JSON.parse(readFileSync(file, "utf8")), launch };
        } catch {
          await sleep(1_000);
        }
      }
    }
    // What the two simulators said meanwhile, for the next look: whether the watch sent, WatchConnectivity carried it,
    // and the iPhone app heard it (on 2026-12-01 the server saw no connection from the iPhone app at all).
    const predicate =
      'process == "App" OR process CONTAINS "OmpWatch" OR process == "wcd" OR subsystem CONTAINS "WatchConnectivity"';
    for (const [name, sim] of [
      ["iphone", udid],
      ["watch", watchUdid as string],
    ] as const) {
      const shown = spawnSync(
        "xcrun",
        [
          "simctl",
          "spawn",
          sim,
          "log",
          "show",
          "--last",
          "4m",
          "--style",
          "compact",
          "--predicate",
          predicate,
        ],
        { encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024 },
      );
      writeFileSync(join(OUT, `watch-step-log-${name}.txt`), `${shown.stdout}${shown.stderr}`);
    }
    throw new Error(
      "the watch recorded no reply on two launches of 75 s (iPhone not reachable from the watch?); logs in watch-step-log-*.txt",
    );
  }

  await step("the watch reads what waits through the iPhone app", async () => {
    simctl("install", watchUdid, watchApp);
    const reply = await fromTheWatch({ refresh: {} });
    if (!reply.ok) throw new Error(`refused: ${reply.problem}`);
    spawnSync("xcrun", ["simctl", "io", watchUdid, "screenshot", join(OUT, "watch-home.png")]);
    return `${reply.glance?.open ?? "?"} open thread(s), on launch ${reply.launch}`;
  });

  await step("the watch asks the main chat something new", async () => {
    const text = `From the watch simulator ${Date.now()}`;
    const reply = await fromTheWatch({ ask: { text } });
    // The throwaway server may have no main chat (the relay step above names one): either a thread or the reason.
    if (reply.ok) {
      const made = reply.glance?.threads.find((thread) => thread.title === text);
      if (made === undefined)
        throw new Error("asked, but the new question thread is not in the glance");
      spawnSync("xcrun", ["simctl", "io", watchUdid, "screenshot", join(OUT, "watch-asked.png")]);
      return `thread "${made.title}" (${made.kind})`;
    }
    if (reply.problem === undefined || reply.problem === "")
      throw new Error("refused with no reason");
    return `refused with a reason: ${reply.problem}`;
  });

  await step("the watch's screens with the demo glance", async () => {
    spawnSync("xcrun", ["simctl", "terminate", watchUdid, WATCH_BUNDLE]);
    simctl("launch", watchUdid, WATCH_BUNDLE, "-omp-demo");
    await sleep(5_000);
    spawnSync("xcrun", ["simctl", "io", watchUdid, "screenshot", join(OUT, "watch-demo.png")]);
    spawnSync("xcrun", ["simctl", "terminate", watchUdid, WATCH_BUNDLE]);
    simctl("launch", watchUdid, WATCH_BUNDLE);
  });
}

await step("removed on the server: the app asks to pair again and keeps the address", async () => {
  const devices = (await own("/pair/devices")) as { devices: { id: string; kind: string }[] };
  const mine = devices.devices.find((device) => device.kind === "iphone-app");
  if (mine === undefined) throw new Error("the app's device is gone already");
  await own("/pair/remove", { deviceId: mine.id });
  await waitFor(
    "the pairing screen or Pair again",
    `${PAIRING} || !!__sim.button("Pair again")`,
    60_000,
  );
  const banner = await page.evaluate<boolean>(`!!__sim.button("Pair again")`);
  if (banner) await act(`__sim.click("Pair again")`);
  await waitFor("the pairing screen", PAIRING, 60_000);
  simctl("terminate", udid, BUNDLE);
  await sleep(2_000);
  page.close();
  simctl("launch", udid, BUNDLE);
  await attachPage();
  await waitFor("the pairing screen after relaunch", PAIRING, 60_000);
  // The address comes back from the Keychain a moment after the screen shows.
  await waitFor(
    "the kept address",
    `((__sim.field("Your server's address") || {}).value || "").includes(${JSON.stringify(String(PORT))})`,
    15_000,
  );
  const address = await page.evaluate<string>(
    `(__sim.field("Your server's address") || {}).value || ""`,
  );
  return `pairing screen, address kept: ${address}`;
});

// ---- Report ----------------------------------------------------------------------------------------------------------

const failed = outcomes.filter((outcome) => !outcome.ok);
const report = [
  "# iPhone app in the simulator",
  "",
  "| Step | Result | Time | Note |",
  "|---|---|---|---|",
  ...outcomes.map(
    (o) =>
      `| ${o.step} | ${o.ok ? "ok" : "**FAILED**"} | ${(o.ms / 1000).toFixed(1)} s | ${o.note.replace(/\|/g, "\\|").slice(0, 600)} |`,
  ),
  "",
  `Page console errors and warnings: ${page.console.length}`,
  ...page.console.slice(0, 50).map((line) => `- ${line.slice(0, 300)}`),
].join("\n");
await writeFile(join(OUT, "report.md"), `${report}\n`);
console.log(report);

// The server's own log folder too, for a chat that failed on its side.
cpSync(dirs.logs, join(OUT, "server-logs"), { recursive: true });
page.close();
proxy?.kill();
await stopServer();
provider.kill();
process.exit(failed.length === 0 ? 0 : 1);
