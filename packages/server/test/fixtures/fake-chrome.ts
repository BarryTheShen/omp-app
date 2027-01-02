#!/usr/bin/env bun
/**
 * Stands in for Chrome where a test is about how it is started: its DevTools listen on the port it is asked for (on ::1,
 * and not a word about it, where another program has that one on 127.0.0.1), answer at the browser's own path only, and
 * know one tab. One at a time for a profile. With `FAKE_CHROME_REFUSES` nobody gets through to its DevTools.
 */
import { readlinkSync, rmSync, symlinkSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type { ServerWebSocket } from "bun";

const option = (name: string): string =>
  process.argv.find((each) => each.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";

if (process.argv.includes("--version")) {
  console.log("Google Chrome 156.0.8078.73");
  process.exit(0);
}

const lock = join(option("user-data-dir"), "SingletonLock");
try {
  process.kill(Number(readlinkSync(lock).split("-").at(-1)), 0);
  console.error("Opening in existing browser session.");
  process.exit(0);
} catch {
  // Nobody has the profile.
  rmSync(lock, { force: true });
  symlinkSync(`${hostname()}-${process.pid}`, lock);
}
process.on("SIGTERM", () => process.exit(0));
process.on("exit", () => rmSync(lock, { force: true }));

const path = `/devtools/browser/${crypto.randomUUID()}`;
const listen = (at: string) =>
  Bun.serve({
    hostname: at,
    port: Number(option("remote-debugging-port")),
    fetch: (request, server) =>
      new URL(request.url).pathname === path &&
      process.env.FAKE_CHROME_REFUSES === undefined &&
      server.upgrade(request)
        ? undefined
        : new Response(null, { status: 404 }),
    websocket: {
      message: (socket: ServerWebSocket, message) => {
        const { id, method } = JSON.parse(String(message)) as { id: number; method: string };
        const tab = { targetId: "tab", type: "page", url: "about:blank", title: "" };
        const result = method === "Target.getTargets" ? { targetInfos: [tab] } : {};
        socket.send(JSON.stringify({ id, result }));
      },
    },
  });
let devTools: ReturnType<typeof listen>;
try {
  devTools = listen("127.0.0.1");
} catch {
  devTools = listen("::1");
}
console.error(`DevTools listening on ws://${devTools.url.host}${path}`);
