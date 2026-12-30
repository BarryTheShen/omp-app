/** The whole chat screen (`chatScreen/cases.ts`). In a process of its own: its stand-ins would be every other test's. */
import { expect, test } from "bun:test";

test("the chat screen, whole", () => {
  const run = Bun.spawnSync(["bun", "test", "./test/chatScreen/cases.ts"], {
    cwd: `${import.meta.dir}/..`,
    stderr: "pipe",
  });
  expect(run.exitCode, run.stderr.toString()).toBe(0);
}, 60_000);
