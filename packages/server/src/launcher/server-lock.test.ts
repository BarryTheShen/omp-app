import { afterEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { holdServerLock } from "./server-lock";

let dir: string | undefined;
afterEach(async () => {
  // This process holds the folder to its end, and Windows removes nothing that is held.
  if (dir !== undefined) await removeTree(dir).catch(() => undefined);
});

test("one server at a time has a data folder; one that was killed leaves it free", async () => {
  dir = await mkdtemp(join(tmpdir(), "omp-app-lock-"));
  const lock = JSON.stringify(join(import.meta.dir, "server-lock.ts"));
  const other = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { holdServerLock } from ${lock};
       console.log(holdServerLock(${JSON.stringify(dir)}));
       setInterval(() => undefined, 1000);`,
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  const said = await other.stdout.getReader().read();
  expect(new TextDecoder().decode(said.value)).toBe("true\n");
  expect(holdServerLock(dir)).toBe(false);
  other.kill("SIGKILL");
  await other.exited;
  expect(holdServerLock(dir)).toBe(true);
});
