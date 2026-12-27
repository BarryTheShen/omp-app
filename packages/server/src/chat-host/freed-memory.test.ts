import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const MODULE = JSON.stringify(join(import.meta.dir, "freed-memory.ts"));

/** How many MB more than before a program holds after `work`, which has glibc's `take(bytes)` and `free(block)`. */
async function keptMb(first: string, work: string): Promise<number> {
  const program = `
    import { dlopen } from "bun:ffi";
    import { returnFreedMemory } from ${MODULE};
    ${first}
    const { malloc, free, memset } = dlopen("libc.so.6", {
      malloc: { args: ["usize"], returns: "ptr" },
      free: { args: ["ptr"], returns: "void" },
      memset: { args: ["ptr", "i32", "usize"], returns: "ptr" },
    }).symbols;
    const take = (bytes) => { const at = malloc(bytes); memset(at, 1, bytes); return at; };
    const before = process.memoryUsage.rss();
    ${work}
    console.log(Math.round((process.memoryUsage.rss() - before) / 1048576));
  `;
  const child = Bun.spawn([process.execPath, "-"], {
    stdin: new Blob([program]),
    stdout: "pipe",
    stderr: "inherit",
  });
  expect(await child.exited).toBe(0);
  return Number(await new Response(child.stdout).text());
}

// Of each pair the first number is what glibc does by itself: without it these would pass where nothing needs mending.
describe.if(process.platform === "linux")(
  "memory freed by native code goes back to the system",
  () => {
    test("at the end of a thread's memory at once", async () => {
      // A block of 30 MB teaches glibc to keep up to twice that (`mallopt(3)`, "dynamic mmap threshold").
      const work = `
      free(take(30 * 1024 * 1024));
      const blocks = Array.from({ length: 640 }, () => take(64 * 1024));
      for (const block of blocks.reverse()) free(block);`;
      expect(await keptMb("", work)).toBeGreaterThan(30);
      // Some MB of what is measured are the program's own.
      expect(await keptMb("returnFreedMemory();", work)).toBeLessThan(20);
    });

    test("in the middle of it within the time given, without a pause in the work", async () => {
      // Every eighth block stays: the 100 MB between them never lie at an end.
      const work = `
      const blocks = Array.from({ length: 1_800 }, () => take(64 * 1024));
      blocks.forEach((block, at) => { if (at % 8 !== 7) free(block); });
      await Bun.sleep(300);`;
      expect(await keptMb("", work)).toBeGreaterThan(90);
      expect(await keptMb("returnFreedMemory(50);", work)).toBeLessThan(30);
    });
  },
);
