import { afterEach, describe, expect, test } from "bun:test";
import { appendFile, chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Purse, SPENT_WITHIN_MS, SpentBook } from "./purse";
import type { WallFile } from "./spec";

const folders: string[] = [];
const folder = async (): Promise<string> => {
  const made = await mkdtemp(join(tmpdir(), "purse-"));
  folders.push(made);
  return made;
};
afterEach(async () => {
  for (const made of folders.splice(0)) await rm(made, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-28T08:00:00Z");
const DAY = 24 * 60 * 60_000;

describe("the book of what an agent's chats used", () => {
  test("adds up a chat and the last seven days, takes in what comes later, and leaves a half-written line for then", async () => {
    const file = join(await folder(), "spent.txt");
    const book = new SpentBook(file);
    await book.look();
    expect(book.week(NOW)).toBe(0);
    await writeFile(file, `${NOW - 8 * DAY} a 5\n${NOW - DAY} a 1.25\n${NOW - 1} b 2\n${NOW} b 0.`);
    await book.look();
    expect([book.week(NOW), book.of("a"), book.of("b")]).toEqual([3.25, 6.25, 2]);
    await appendFile(file, "5\n");
    await book.look();
    expect(book.week(NOW)).toBe(3.75);
  });

  // Windows keeps nobody from a file by its mode.
  test.skipIf(process.platform === "win32")("reads on after a look that failed", async () => {
    const file = join(await folder(), "spent.txt");
    await writeFile(file, `${NOW - 1} a 2\n`);
    const book = new SpentBook(file);
    await chmod(file, 0o000);
    await expect(book.look()).rejects.toThrow();
    await chmod(file, 0o600);
    await book.look();
    expect(book.week(NOW)).toBe(2);
  });

  test("forgets what no sum needs, and goes on from there", async () => {
    const file = join(await folder(), "spent.txt");
    const recent = `${NOW - 8 * DAY} b 2\n${NOW - DAY} b 3\n`;
    await writeFile(file, `${NOW - 2 * SPENT_WITHIN_MS - 1} a 9\n${recent}`);
    const other = new SpentBook(file);
    await other.look();
    await new SpentBook(file).forget(NOW);
    expect(await readFile(file, "utf8")).toBe(recent);
    await other.look();
    expect([other.of("a"), other.week(NOW)]).toEqual([0, 3]);
  });
});

describe("a chat's purse", () => {
  test("is empty once all of the agent's chats used what its page allows now", async () => {
    const own = await folder();
    const [wallFile, spent] = [join(own, "host.wall"), join(own, "spent.txt")];
    const wall = {
      home: "/h",
      agentDir: "/h/.omp",
      folder: "/f",
      ownHome: "/u",
      ownOmp: "/o",
      made: "/m",
      reads: [],
      writes: [],
      hosts: [],
      changed: [],
      definition: "/d",
      spent,
      run: "/r",
    } satisfies WallFile;
    await writeFile(wallFile, JSON.stringify(wall));
    let allowed: number | null = null;
    const purse = new Purse(wallFile, wall, async () => allowed);
    purse.pay(3);
    // Its chat has no id yet: what it used counts, and stands in the book once it has one.
    expect(await readFile(spent, "utf8").catch(() => null)).toBeNull();
    allowed = 5;
    expect(await purse.isEmpty()).toBe(false);
    await writeFile(wallFile, JSON.stringify({ ...wall, chat: "mine" }));
    await appendFile(spent, `${Date.now()} another 1.5\n`);
    expect(await purse.isEmpty()).toBe(false);
    purse.pay(0.5);
    expect(await purse.isEmpty()).toBe(true);
    const book = new SpentBook(spent);
    await book.look();
    expect([book.of("mine"), book.of("another")]).toEqual([3.5, 1.5]);
    allowed = 20;
    expect(await purse.isEmpty()).toBe(false);
  });
});
