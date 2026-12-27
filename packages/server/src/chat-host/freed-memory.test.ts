import { expect, test } from "bun:test";
import { join } from "node:path";

/**
 * How many MB of 40 a program keeps after it freed them all, when a block of 30 MB before has taught glibc to keep up to
 * twice that (`mallopt(3)`, "dynamic mmap threshold").
 */
async function keptMb(first: string): Promise<number> {
  const program = `
    import { dlopen } from "bun:ffi";
    ${first}
    const { malloc, free, memset } = dlopen("libc.so.6", {
      malloc: { args: ["usize"], returns: "ptr" },
      free: { args: ["ptr"], returns: "void" },
      memset: { args: ["ptr", "i32", "usize"], returns: "ptr" },
    }).symbols;
    const take = (bytes) => { const at = malloc(bytes); memset(at, 1, bytes); return at; };
    free(take(30 * 1024 * 1024));
    const before = process.memoryUsage.rss();
    const blocks = Array.from({ length: 640 }, () => take(64 * 1024));
    for (const block of blocks.reverse()) free(block);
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

test.if(process.platform === "linux")(
  "memory freed by native code goes back to the system",
  async () => {
    const module = JSON.stringify(join(import.meta.dir, "freed-memory.ts"));
    // The first number is what glibc does by itself: without it this would pass where nothing needs mending.
    expect(await keptMb("")).toBeGreaterThan(30);
    expect(
      await keptMb(`import { returnFreedMemory } from ${module}; returnFreedMemory();`),
    ).toBeLessThan(10);
  },
);
