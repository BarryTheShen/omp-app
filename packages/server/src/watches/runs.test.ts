import { afterEach, describe, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, stat } from "node:fs/promises";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { systemdUserScopes } from "../process";
import { ChildRuns, type Runs, SystemdRuns } from "./runs";

const DATA = join(import.meta.dir, "../../../../.data");
const ends: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});

const path = process.env.PATH ?? "";
const ways: readonly [string, boolean, (folder: string) => Runs][] = [
  ["as children of the server", true, (folder) => new ChildRuns(folder, Bun.env)],
  ["as services of systemd", systemdUserScopes(Bun.env), (folder) => new SystemdRuns(folder)],
];

for (const [way, here, make] of ways)
  describe.skipIf(!here || process.platform === "win32")(`a watch's programs ${way}`, () => {
    async function rig() {
      await Bun.write(join(DATA, ".keep"), "");
      const dir = await mkdtemp(join(DATA, "watch-runs-"));
      ends.push(() => removeTree(dir));
      // Its files' folder has a space and what systemd and a shell read as more than a letter.
      const files = join(dir, 'files "of" $HOME 100%');
      const folder = join(dir, "work");
      await mkdir(folder);
      const runs = make(files);
      const start = (name: string, ...argv: string[]) => {
        ends.push(() => runs.stop(name));
        return runs.start({ name, argv, folder, path });
      };
      const gone = async (name: string) => {
        for (let at = 0; at < 500 && (await runs.running()).has(name); at += 1) await Bun.sleep(20);
        for (let at = 0; at < 50 && (await runs.ended(name)) === null; at += 1) await Bun.sleep(20);
        return runs.ended(name);
      };
      return { files, folder, runs, start, gone };
    }

    test("each ends well, with its exit code or by a signal; what it is given arrives as it is", async () => {
      const { folder, start, gone, runs } = await rig();
      await start("well", "sh", "-c", 'pwd; echo "$0|$1|$$"', "a $HOME %H", "it's");
      expect(await gone("well")).toMatchObject({ well: true, how: "exit code 0", asked: false });
      const [where, said] = (await runs.says("well")).split("\n");
      expect(where).toBe(folder);
      expect(said).toMatch(/^a \$HOME %H\|it's\|\d+$/);
      await start("bad", "sh", "-c", "seq 1 20; exit 3");
      const bad = await gone("bad");
      expect(bad).toMatchObject({ well: false, how: "exit code 3", asked: false });
      expect(Math.abs((bad?.at ?? 0) - Date.now())).toBeLessThan(10_000);
      expect((await runs.says("bad")).split("\n")).toEqual(
        Array.from({ length: 12 }, (_, at) => String(at + 9)),
      );
      await start("killed", "sh", "-c", "kill -9 $$");
      expect(await gone("killed")).toMatchObject({
        well: false,
        how: "the signal KILL stopped it",
        itself: false,
      });
      await start("mistyped", "sh", "-c", "no-such-command");
      expect(await gone("mistyped")).toMatchObject({
        how: "exit code 127 (a command that was not found)",
        itself: false,
      });
    });

    test("one that runs is named; stopped, all it started ends with it; a new run begins with nothing said", async () => {
      const { runs, start } = await rig();
      await start("long", "sh", "-c", "sleep 1000 & echo $!; wait");
      expect([...(await runs.running())]).toEqual(["long"]);
      let child = 0;
      while (child === 0) {
        child = Number(await runs.says("long"));
        await Bun.sleep(20);
      }
      await runs.stop("long");
      expect(await runs.running()).toEqual(new Set());
      const there = () => {
        try {
          return process.kill(child, 0);
        } catch {
          return false;
        }
      };
      for (let at = 0; at < 100 && there(); at += 1) await Bun.sleep(20);
      expect(there()).toBe(false);
      await start("long", "sleep", "1000");
      expect(await runs.says("long")).toBe("");
      expect(await runs.ended("long")).toBeNull();
    });

    test("one that does not listen is ended all the same, and its name is free", async () => {
      const { runs, start, gone } = await rig();
      await start("deaf", "sh", "-c", "trap '' TERM; echo up; while :; do sleep 0.05; done");
      while ((await runs.says("deaf")) !== "up") await Bun.sleep(20);
      await runs.stop("deaf");
      expect(await runs.running()).toEqual(new Set());
      await runs.stop("deaf");
      await start("deaf", "sh", "-c", "echo anew");
      expect(await gone("deaf")).toMatchObject({ well: true });
    }, 30_000);

    test("a program that is not there does not start; one in its own folder does", async () => {
      const { folder, start, gone } = await rig();
      await expect(start("none", "no-such-program")).rejects.toThrow(
        "There is no program no-such-program.",
      );
      await Bun.write(join(folder, "look.sh"), "#!/bin/sh\nexit 4\n");
      Bun.spawnSync(["chmod", "+x", join(folder, "look.sh")]);
      await start("own", "./look.sh");
      expect(await gone("own")).toMatchObject({ how: "exit code 4" });
    });

    test("what it wrote long ago goes, and it writes on", async () => {
      const { files, runs, start } = await rig();
      await start("loud", "sh", "-c", "while :; do echo tick; sleep 0.05; done");
      const log = join(files, "loud.log");
      await appendFile(log, `${"x".repeat(99)}\n`.repeat(11_000));
      await runs.trim("loud");
      const { size } = await stat(log);
      expect(size).toBeLessThan(70_000);
      while ((await stat(log)).size <= size) await Bun.sleep(20);
      expect(await runs.says("loud")).toEndWith("tick");
      await runs.stop("loud");
      await runs.forget("loud");
      expect(await runs.says("loud")).toBe("");
    });
  });

describe.skipIf(process.platform === "win32")("as children of a server that was killed", () => {
  test("what it left running ends before it runs again, or as it is stopped", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const dir = await mkdtemp(join(DATA, "watch-runs-"));
    ends.push(() => removeTree(dir));
    const argv = ["sh", "-c", "echo $$; while :; do sleep 0.05; done"];
    const program = { name: "left", folder: dir, path, argv };
    const run = async () => {
      // Never asked to close: as a server that was killed.
      const runs = new ChildRuns(dir, Bun.env);
      await runs.start(program);
      ends.push(() => runs.stop("left"));
      while ((await runs.says("left")) === "") await Bun.sleep(20);
      return Number(await runs.says("left"));
    };
    const there = (pid: number) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    const first = await run();
    const second = await run();
    expect([there(first), there(second)]).toEqual([false, true]);
    await new ChildRuns(dir, Bun.env).stop("left");
    expect(there(second)).toBe(false);
  });
});

describe.skipIf(!systemdUserScopes(Bun.env))("with systemd, beside the server", () => {
  test("a run goes on after its server; the next one finds it, and what ended it: itself or a stop from outside", async () => {
    await Bun.write(join(DATA, ".keep"), "");
    const dir = await mkdtemp(join(DATA, "watch-runs-"));
    ends.push(() => removeTree(dir));
    const first = new SystemdRuns(dir);
    for (const name of ["on", "polite"])
      await first.start({
        name,
        folder: dir,
        path,
        argv: ["bash", "-c", "trap 'exit 0' TERM; echo up; while :; do sleep 0.05; done"],
      });
    await first.close();
    const next = new SystemdRuns(dir);
    ends.push(() => next.stop("on"));
    while ((await next.says("polite")) !== "up") await Bun.sleep(20);
    expect([...(await next.running())].sort()).toEqual(["on", "polite"]);
    // Another server's watches are not this one's.
    expect(await new SystemdRuns(join(dir, "other")).running()).toEqual(new Set());
    const id = new Bun.CryptoHasher("sha256").update(dir).digest("hex").slice(0, 8);
    Bun.spawnSync(["systemctl", "--user", "stop", `omp-app-watch-${id}-polite.service`]);
    expect([...(await next.running())]).toEqual(["on"]);
    expect(await next.ended("polite")).toMatchObject({ well: true, asked: true });
  });
});
