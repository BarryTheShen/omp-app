import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { FolderPath, type Watch, type WatchCommand, WorkThreadId } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import type { RunEnd, Runs } from "./runs";
import { Watches, WatchRefused } from "./watches";

const DATA = join(import.meta.dir, "../../../../.data");
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const START = Date.parse("2026-12-26T00:00:00Z");
const thread = WorkThreadId.parse("mywatchedthread");
const ends: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
});

/** Runs that only pretend: the test says how each ended. */
class PretendRuns implements Runs {
  readonly started: string[] = [];
  readonly stopped: string[] = [];
  readonly forgotten: string[] = [];
  readonly up = new Set<string>();
  readonly how = new Map<string, RunEnd>();
  refuses: string | null = null;
  silent = false;

  async start({ name }: { name: string }): Promise<void> {
    if (this.refuses !== null) throw new Error(this.refuses);
    this.how.delete(name);
    this.started.push(name);
    this.up.add(name);
  }
  async running(): Promise<ReadonlySet<string>> {
    if (this.silent) throw new Error("the bus is gone");
    return new Set(this.up);
  }
  async ended(name: string): Promise<RunEnd | null> {
    return this.how.get(name) ?? null;
  }
  async stop(name: string): Promise<void> {
    if (this.silent) throw new Error("the bus is gone");
    this.stopped.push(name);
    this.up.delete(name);
  }
  async says(): Promise<string> {
    return "line one\nline two\n";
  }
  async trim(): Promise<void> {}
  async forget(name: string): Promise<void> {
    this.forgotten.push(name);
  }
  async close(): Promise<void> {}
}

type Add = Extract<WatchCommand, { action: "add" }>;

async function rig(change: Partial<Add> = {}) {
  await Bun.write(join(DATA, ".keep"), "");
  const dir = await mkdtemp(join(DATA, "watches-"));
  ends.push(() => removeTree(dir));
  const clock = { now: START };
  const runs = new PretendRuns();
  const told: string[] = [];
  const calls = new Set<string>();
  const open = async (): Promise<Watches> => {
    const watches = new Watches({
      file: join(dir, "watches.json"),
      runs,
      now: () => clock.now,
      // As a thread takes them: the same call twice is one entry.
      tell: async (id, text, call) => {
        if (!calls.has(call)) told.push(`${id}: ${text}`);
        calls.add(call);
      },
      changed: () => undefined,
    });
    await watches.start();
    await watches.look();
    ends.push(() => watches.close());
    return watches;
  };
  const watches = await open();
  const add = (more: Partial<Add> = {}) =>
    watches.add({
      action: "add",
      name: "cert",
      about: "the new certificate",
      argv: ["sh", "-c", "exit 0"],
      folder: FolderPath.parse(dir),
      path: process.env.PATH ?? "",
      thread,
      keep: false,
      replace: false,
      ...change,
      ...more,
    });
  await add();
  /** Its program ends now, and it is looked at. */
  const end = async (well: boolean, more: Partial<RunEnd> = {}, by = watches) => {
    runs.up.delete("cert");
    runs.how.set("cert", {
      at: clock.now,
      well,
      how: well ? "exit code 0" : "exit code 3",
      itself: true,
      asked: false,
      ...more,
    });
    await by.look();
  };
  /** The time goes on, and it is looked at. */
  const wait = async (ms: number, by = watches) => {
    clock.now += ms;
    await by.look();
  };
  const its = (by = watches): Watch => by.list()[0] as Watch;
  return { clock, runs, told, watches, open, add, end, wait, its };
}

describe("what becomes of a watch", () => {
  test("a plain one runs once; its end, well or with an error, is told once, with its last lines", async () => {
    for (const [well, says] of [
      [true, 'The watch "cert" (the new certificate) has ended after 5 min.'],
      [
        false,
        'The watch "cert" (the new certificate) ended with an error after 5 min (exit code 3).',
      ],
    ] as const) {
      const { runs, told, end, wait, its } = await rig();
      expect(its()).toMatchObject({ running: true, startedAt: START, next: null, over: null });
      await wait(5 * MINUTE);
      await end(well);
      const how = well ? "well" : "badly";
      expect(its()).toMatchObject({ running: false, next: null, over: { how } });
      expect(told).toEqual([
        `${thread}: ${says}\n\nLast lines of output:\n\n\`\`\`\`text\nline one\nline two\n\`\`\`\``,
      ]);
      // It stays in the list for three days, then it goes with its files.
      await wait(3 * DAY - MINUTE);
      expect(its().over).not.toBeNull();
      await wait(MINUTE);
      expect(its()).toBeUndefined();
      expect(runs.started).toEqual(["cert"]);
      expect(runs.forgotten).toEqual(["cert"]);
      expect(told).toHaveLength(1);
    }
  });

  test("one that looks again and again ends once it finds something; an error only means not yet", async () => {
    const { runs, told, end, wait, its } = await rig({ every: "10m" });
    for (let look = 1; look <= 6; look += 1) {
      await end(false);
      expect(its()).toMatchObject({ running: false, bad: 0, over: null });
      await wait(9 * MINUTE);
      expect(runs.started).toHaveLength(look);
      await wait(MINUTE);
      expect(runs.started).toHaveLength(look + 1);
    }
    expect(told).toEqual([]);
    await end(true);
    expect(its().over).toMatchObject({ how: "well" });
    expect(told).toHaveLength(1);
    expect(told[0]).toContain('The watch "cert" (the new certificate) found a result.');
  });

  test("one that is kept starts again however it ends, after longer and longer pauses; five errors in a row are told once", async () => {
    const { runs, told, end, wait, its } = await rig({ keep: true });
    await end(true);
    await wait(9 * SECOND);
    expect(runs.started).toHaveLength(1);
    await wait(SECOND);
    expect(runs.started).toHaveLength(2);
    for (const pause of [10, 20, 40, 80, 160, 320, 600, 600]) {
      await end(false);
      await wait(pause * SECOND - 1);
      expect(its().running).toBe(false);
      await wait(1);
      expect(its().running).toBe(true);
    }
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("ended with an error 5 times in a row (exit");
    expect(told[0]).toContain("It restarts after at most 10 min.");
    // Ten minutes of good running, and the pauses begin anew.
    await wait(10 * MINUTE);
    await end(false);
    expect(its().bad).toBe(1);
    await wait(10 * SECOND);
    expect(its().running).toBe(true);
  });

  test("one that runs again and again on and on is over neither well nor badly", async () => {
    const { runs, told, end, wait, its } = await rig({ every: "6h", keep: true });
    for (const well of [true, false, false, false, false]) {
      await end(well);
      await wait(6 * 60 * MINUTE);
    }
    expect(runs.started).toHaveLength(6);
    expect(told).toEqual([]);
    await end(false);
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("It restarts after at most 6 h.");
    expect(its()).toMatchObject({ bad: 5, over: null });
  });

  test("one that cannot look at all says so once, until it could again", async () => {
    const { told, end, wait, its } = await rig({ every: "10m" });
    const missing = { how: "exit code 127 (a command that was not found)", itself: false };
    for (const more of [{}, missing, missing, {}, missing]) {
      await end(false, more);
      await wait(10 * MINUTE);
    }
    expect(told).toHaveLength(2);
    expect(told[0]).toContain(
      "could not run (exit code 127 (a command that was not found)). It tries again every 10 min.",
    );
    expect(its()).toMatchObject({ bad: 1, over: null });
  });

  test("a clock put back does not hold up the next run", async () => {
    const { clock, runs, end, wait } = await rig({ every: "10m" });
    clock.now += 30 * DAY;
    await end(false);
    clock.now = START + MINUTE;
    await wait(0);
    expect(runs.started).toHaveLength(2);
    await end(false);
    await wait(9 * MINUTE);
    expect(runs.started).toHaveLength(2);
  });

  test("its time up, it is stopped and told", async () => {
    const { runs, told, wait, its } = await rig({ keep: true, until: "+2h" });
    expect(its().until).toBe(START + 120 * MINUTE);
    await wait(119 * MINUTE);
    expect(runs.stopped).toEqual([]);
    await wait(MINUTE);
    expect(runs.stopped).toEqual(["cert"]);
    expect(its().over).toEqual({ at: START + 120 * MINUTE, how: "time" });
    expect(told[0]).toContain("has ended because its time expired.");
  });

  test("its time up, or stopped, before it runs again after five errors in a row, it is told too", async () => {
    for (const how of ["its time expired", "was stopped in Settings"]) {
      const { told, end, wait, watches } = await rig({ every: "6h", keep: true, until: "+25h" });
      for (let run = 1; run <= 5; run += 1) {
        await end(false);
        if (run < 5) await wait(6 * 60 * MINUTE);
      }
      if (how === "its time expired") await wait(60 * MINUTE);
      else await watches.stop("cert", true);
      expect(told).toHaveLength(2);
      expect(told[1]).toContain(how);
    }
  });

  test("one that something else had stop, or that went with the computer, starts again untold", async () => {
    const { runs, told, end, its, open, watches } = await rig();
    await end(true, { asked: true });
    expect(runs.started).toHaveLength(2);
    // The computer went off: it does not run, and nobody wrote how it ended.
    await watches.close();
    runs.up.clear();
    const after = await open();
    expect(runs.started).toHaveLength(3);
    expect(its(after)).toMatchObject({ running: true, over: null });
    expect(told).toEqual([]);
  });

  test("one that ended while the server was away is told by the next; one that runs is left alone", async () => {
    const { runs, told, watches, open, end, its } = await rig();
    await watches.close();
    let after = await open();
    expect(runs.started).toHaveLength(1);
    await after.close();
    runs.up.clear();
    const how = { well: true, how: "exit code 0", itself: true, asked: false };
    runs.how.set("cert", { at: START + MINUTE, ...how });
    after = await open();
    expect(its(after).over).toEqual({ at: START + MINUTE, how: "well" });
    await end(true, {}, after);
    expect(told).toHaveLength(1);
  });

  test("while systemd does not say what runs, none is started a second time", async () => {
    const { runs, wait, its } = await rig({ keep: true });
    runs.silent = true;
    runs.up.clear();
    await wait(MINUTE);
    expect(runs.started).toHaveLength(1);
    runs.silent = false;
    await wait(MINUTE);
    expect(runs.started).toHaveLength(2);
    expect(its().running).toBe(true);
  });

  test("one that is up though its start was answered with an error goes on, and can be stopped", async () => {
    const { runs, told, watches, add, wait, its } = await rig();
    await watches.stop("cert", false);
    runs.refuses = "systemd-run ended with 143";
    runs.up.add("cert");
    await add();
    await wait(MINUTE);
    expect(its()).toMatchObject({ running: true, over: null });
    expect(told).toEqual([]);
    await watches.stop("cert", false);
    expect(runs.stopped).toEqual(["cert", "cert"]);
  });

  test("one that does not start has ended with an error, and says why", async () => {
    const { runs, told, end, wait, its } = await rig({ keep: true });
    await end(true);
    runs.refuses = "no room";
    for (let tried = 1; tried <= 5; tried += 1) await wait(10 * MINUTE);
    expect(its()).toMatchObject({ running: false, bad: 5 });
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("(it did not start, no room).");
  });
});

describe("adding and stopping", () => {
  test("the same again changes nothing but how long; other words under its name need --replace", async () => {
    const { runs, add, its } = await rig();
    expect(await add({ until: "+1h" })).toMatchObject({ new: false });
    expect(its().until).toBe(START + 60 * MINUTE);
    expect(runs.started).toHaveLength(1);
    await expect(add({ about: "another one" })).rejects.toThrow(
      'A watch "cert" already exists (the new certificate)',
    );
    expect(await add({ about: "another one", replace: true })).toMatchObject({ new: true });
    expect(runs.stopped).toEqual(["cert"]);
    expect(its()).toMatchObject({ about: "another one", running: true, until: null });
  });

  test("one that is over makes room for a new one of its name", async () => {
    const { runs, add, end, its } = await rig();
    await end(true);
    expect(await add({ argv: ["sh", "-c", "exit 1"] })).toMatchObject({ new: true });
    expect(its()).toMatchObject({ running: true, over: null, command: "sh -c 'exit 1'" });
    expect(runs.started).toHaveLength(2);
  });

  test("a program that is not there, a time that has passed and a too short pause are refused", async () => {
    const { add } = await rig();
    await expect(add({ name: "b", argv: ["no-such-program"] })).rejects.toThrow(
      'There is no program "no-such-program" here.',
    );
    await expect(add({ name: "b", until: "2026-12-25T00:00Z" })).rejects.toThrow("--until: that");
    await expect(add({ name: "b", every: "5s" })).rejects.toThrow("at least ten seconds");
    await expect(add({ name: "b", every: "soon" })).rejects.toThrow(
      "--every requires a value such as 30s",
    );
  });

  test("one that cannot be stopped stays in the list, and whoever asked hears why", async () => {
    const { runs, told, watches, its } = await rig();
    runs.silent = true;
    await expect(watches.stop("cert", true)).rejects.toThrow(new WatchRefused("the bus is gone"));
    expect(its()).toMatchObject({ running: true, over: null });
    expect(told).toEqual([]);
  });

  test("stopped in Settings, its thread hears of it; stopped by a command, nobody has to", async () => {
    for (const heard of [true, false]) {
      const { runs, told, watches } = await rig();
      await watches.stop("cert", heard);
      expect(watches.list()).toEqual([]);
      expect(runs.stopped).toEqual(["cert"]);
      expect(told).toHaveLength(heard ? 1 : 0);
      await expect(watches.stop("cert", heard)).rejects.toThrow('There is no watch "cert".');
    }
  });
});
