import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../../../modules/A1/fs/remove-tree";
import { OmpStats } from "./stats";

/**
 * A stand-in for `omp stats`: it serves a page on a port of the system's choosing, names it in colour as omp does, and
 * keeps writing after that (a pipe closed on it would stop it).
 */
const STAND_IN = `
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("stats page") });
console.log("Syncing…");
console.log("\\x1b[32mDashboard available at: http://127.0.0.1:" + server.port + "\\x1b[39m");
console.log("Press ctrl+c to stop");
setInterval(() => console.log("still here"), 20);
`;

/** A stand-in that ends before it names a page. */
const BROKEN = `console.log("no page today"); process.exit(3);`;

/** A stand-in that counts the openings of its live stream (`/api/events`), and answers any other address with that count. */
const WATCHED = `
let watched = 0;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    if (new URL(request.url).pathname !== "/api/events") return new Response(String(watched));
    watched += 1;
    return new Response("data: {}\\n\\n", { headers: { "Content-Type": "text/event-stream" } });
  },
});
console.log("Dashboard available at: http://127.0.0.1:" + server.port);
setInterval(() => console.log("still here"), 20);
`;

/** A stand-in that opens its page as omp does, with the system's openers. */
const OPENS = `
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("stats page") });
const page = "http://127.0.0.1:" + server.port;
for (const opener of ["open", "xdg-open"]) await Bun.spawn([opener, page]).exited;
console.log("Dashboard available at: " + page);
setInterval(() => console.log("still here"), 20);
`;

const started: OmpStats[] = [];
let directory = "";

async function standIn(source: string): Promise<OmpStats> {
  directory = await mkdtemp(join(tmpdir(), "omp-stats-"));
  const script = join(directory, "omp.ts");
  await writeFile(script, source);
  const stats = new OmpStats({
    command: [process.execPath, script],
    env: { PATH: `${directory}:${process.env.PATH ?? ""}` },
    folder: join(directory, "stats-bin"),
    startMs: 10_000,
  });
  started.push(stats);
  return stats;
}

const answers = (port: number): Promise<string | null> =>
  fetch(`http://127.0.0.1:${port}/`)
    .then((response) => response.text())
    .catch(() => null);

afterEach(async () => {
  for (const stats of started.splice(0)) stats.stop();
  if (directory !== "") await removeTree(directory);
});

describe("omp's statistics page (#2836 D6)", () => {
  test("starts once, answers on the port omp names, keeps running while omp writes on, and stops", async () => {
    const stats = await standIn(STAND_IN);
    const port = await stats.start();
    expect(port).toBeGreaterThan(0);
    expect(await answers(port)).toBe("stats page");

    // Asked again, the same page: no second omp.
    expect(await stats.start()).toBe(port);
    // omp keeps writing; its output is read on, so it still runs.
    await Bun.sleep(400);
    expect(await answers(port)).toBe("stats page");

    stats.stop();
    let gone = false;
    for (let tries = 0; tries < 40 && !gone; tries += 1) {
      gone = (await answers(port)) === null;
      if (!gone) await Bun.sleep(50);
    }
    expect(gone).toBe(true);
  }, 20_000);

  test("its page opens in no browser by itself", async () => {
    // What it would open one with is a shell script here.
    if (process.platform === "win32") return;
    const stats = await standIn(OPENS);
    for (const opener of ["open", "xdg-open"])
      await writeFile(join(directory, opener), `#!/bin/sh\necho "$1" >> ${directory}/opened\n`, {
        mode: 0o755,
      });
    await stats.start();
    expect(existsSync(join(directory, "opened"))).toBe(false);
  }, 20_000);

  test("an omp that ends before naming a page is a failure to start", async () => {
    const stats = await standIn(BROKEN);
    await expect(stats.start()).rejects.toThrow("Could not start omp's statistics page.");
  }, 20_000);

  test("once its page listens, it opens omp's live stream once, which keeps omp's numbers current", async () => {
    const stats = await standIn(WATCHED);
    const port = await stats.start();
    let watched: string | null = null;
    for (let tries = 0; tries < 40 && watched !== "1"; tries += 1) {
      watched = await answers(port);
      if (watched !== "1") await Bun.sleep(50);
    }
    expect(watched).toBe("1");
    expect(await stats.start()).toBe(port);
    await Bun.sleep(200);
    expect(await answers(port)).toBe("1");
  }, 20_000);
});
