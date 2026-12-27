import { expect, test } from "bun:test";
import { programMemory } from "./program-memory";

test.skipIf(process.platform !== "linux")(
  "a program's memory is the kernel's, and one that has ended has none",
  async () => {
    const own = process.memoryUsage.rss() / 1_048_576;
    const read = programMemory(process.pid);
    expect(read?.own).toBeGreaterThan(own * 0.8);
    expect(read?.own).toBeLessThan(own * 1.2);
    expect(read?.highest).toBeGreaterThanOrEqual((read?.own ?? 0) - 1);
    const ended = Bun.spawn(["true"]);
    await ended.exited;
    expect(programMemory(ended.pid)).toBeUndefined();
  },
);
