// On a Mac: which way of starting Chrome gives a still page its first picture, and answers a screenshot?
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const page = `<!doctype html><meta name=viewport content="width=device-width"><title>Still</title><style>html,body{margin:0;height:100%}</style><form action='/done' style='height:100%'><input name=code autofocus style='width:100%;height:50%;font-size:32px'><button style='width:100%;height:50%'>Approve</button></form>`;
let done = "";
const web = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => { const u = new URL(r.url); if (u.pathname === "/done") done = u.search; return new Response(page, { headers: { "content-type": "text/html" } }); } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const base = ["--headless=new", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", "--no-first-run", "--no-default-browser-check", "--mute-audio", "--disable-blink-features=AutomationControlled", "--disable-backgrounding-occluded-windows", "--window-size=1280,800"];
const ways: Record<string, string[]> = {
  "as now": [],
  "disable-gpu": ["--disable-gpu"],
  "swiftshader": ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  "no vsync": ["--disable-gpu-vsync", "--disable-frame-rate-limit"],
  "gpu in process": ["--in-process-gpu"],
  "no gpu compositing": ["--disable-gpu-compositing"],
  "no throttle": ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-features=CalculateNativeWinOcclusion,MacWebContentsOcclusion"],
  "headless shell": [],
  "gpu off, software off": ["--disable-gpu", "--disable-software-rasterizer"],
};
const only = process.env.WAYS?.split("|");
for (const [name, extra] of Object.entries(ways)) {
  if (only !== undefined && !only.includes(name)) continue;
  const dir = mkdtempSync(join(tmpdir(), "still-"));
  const from = performance.now();
  const bin = name === "headless shell" ? process.env.SHELL_CHROME! : CHROME;
  const child = spawn(bin, [...base, `--user-data-dir=${dir}`, ...extra, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let err = ""; child.stderr.on("data", (d) => { err += d; });
  let ws = "";
  for (let i = 0; i < 1200 && ws === ""; i++) { ws = /ws:\/\/\S+/.exec(err)?.[0] ?? ""; await sleep(50); }
  if (ws === "") { console.log(`${name}: did not start: ${err.slice(-300)}`); child.kill(); continue; }
  const started = Math.round(performance.now() - from);
  const socket = new WebSocket(ws); await new Promise((r) => { socket.onopen = r; });
  let next = 1; const waits = new Map<number, (m: any) => void>(); const heard: any[] = [];
  let frame = 0; let frames = 0; let began = 0;
  const send = (method: string, params: object = {}, sessionId?: string, ms = 8000) => new Promise<any>((resolve) => { const id = next++; const t = setTimeout(() => { waits.delete(id); resolve({ error: { message: "no answer in " + ms } }); }, ms); waits.set(id, (m) => { clearTimeout(t); resolve(m); }); socket.send(JSON.stringify({ id, method, params, sessionId })); });
  socket.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id) { waits.get(m.id)?.(m); waits.delete(m.id); } else if (m.method === "Page.screencastFrame") { frames++; frame ||= performance.now() - began; void send("Page.screencastFrameAck", { sessionId: m.params.sessionId }, m.sessionId); } };
  done = "";
  const { result: { targetId } } = await send("Target.createTarget", { url: `http://127.0.0.1:${web.port}/` });
  const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width: 370, height: 612, deviceScaleFactor: 1, mobile: false }, sessionId);
  began = performance.now();
  await send("Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: 370, maxHeight: 612 }, sessionId);
  for (let i = 0; i < 160 && frame === 0; i++) await sleep(50);
  const shotFrom = performance.now(); const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 70 }, sessionId);
  const shotMs = Math.round(performance.now() - shotFrom);
  await send("Input.insertText", { text: "soon" }, sessionId);
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: 185, y: 460, button: "left", clickCount: 1 }, sessionId);
  await sleep(1500);
  console.log(`WAY ${name}: started ${started} ms; first frame ${frame === 0 ? "none in 8 s" : Math.round(frame) + " ms"}; frames ${frames}; screenshot ${shot.error ? shot.error.message : shot.result.data.length + " chars"} in ${shotMs} ms; approved ${done || "no"}; display link refused ${(err.match(/CVDisplayLinkCreateWithCGDisplay failed/g) ?? []).length} times`);
  if (frame === 0) console.log(err.split("\n").filter((l) => /gpu|gl|angle|vsync|display/i.test(l)).slice(0, 6).join("\n"));
  socket.close(); child.kill(); await sleep(500);
}
web.stop(true); process.exit(0);
