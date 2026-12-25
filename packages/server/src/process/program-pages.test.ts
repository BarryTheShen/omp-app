import { afterEach, expect, spyOn, test } from "bun:test";
import * as files from "node:fs/promises";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { keepProgramInMemory } from "./program-pages";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => removeTree(dir)));
});

test("reads the program through, soon again while it comes from the disk, and goes on after it was away", async () => {
  const dir = await mkdtemp(join(tmpdir(), "program-pages-"));
  dirs.push(dir);
  const path = join(dir, "program");
  await writeFile(path, Buffer.alloc(2 * 1024 * 1024 + 7));
  const opened: number[] = [];
  const read: number[] = [];
  const open = files.open;
  const spy = spyOn(files, "open").mockImplementation(async (...args: Parameters<typeof open>) => {
    opened.push(performance.now());
    const file = await open(...args);
    const readFile = file.read.bind(file) as (...all: unknown[]) => Promise<{ bytesRead: number }>;
    file.read = (async (...all: unknown[]) => {
      const answer = await readFile(...all);
      read.push(answer.bytesRead);
      return answer;
    }) as unknown as typeof file.read;
    return file;
  });
  const until = async (count: number): Promise<void> => {
    while (opened.length < count) await Bun.sleep(5);
  };
  try {
    // Every reading counts as one from the disk: the next comes soon.
    let stop = keepProgramInMemory(path, { pauseMs: 60, soonMs: 5, fromMemoryMs: -1 });
    await until(3);
    stop();
    expect((opened[2] as number) - (opened[1] as number)).toBeLessThan(55);
    expect(read.slice(0, 4)).toEqual([1024 * 1024, 1024 * 1024, 7, 0]);
    await Bun.sleep(80);
    const count = opened.length;
    // Away while an update puts it there anew.
    await rm(path);
    stop = keepProgramInMemory(path, { pauseMs: 20, fromMemoryMs: 60_000 });
    await until(count + 1);
    read.length = 0;
    await writeFile(path, "new");
    await until(count + 3);
    stop();
    expect(read.slice(0, 2)).toEqual([3, 0]);
    const last = opened.length;
    await Bun.sleep(60);
    expect(opened.length).toBe(last);
  } finally {
    spy.mockRestore();
  }
});
