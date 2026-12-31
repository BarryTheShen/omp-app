/** The message boxes that are not a chat's, by chance (`boxes/others.ts`). In a process of its own, as those of a chat. */
import { expect, test } from "bun:test";

const { COURSE, COURSES } = process.env;
const HOURS_MS = 6 * 3_600_000;

test(
  "random courses of what people write in threads, to agents and in the New thread form",
  () => {
    const run = Bun.spawnSync(
      ["bun", "test", "./test/boxes/others.ts", "--timeout", String(HOURS_MS)],
      { cwd: `${import.meta.dir}/..`, stdout: "inherit", stderr: "pipe" },
    );
    const said = run.stderr.toString();
    if (run.exitCode !== 0 || COURSE !== undefined || COURSES !== undefined) console.log(said);
    expect(run.exitCode).toBe(0);
  },
  HOURS_MS,
);
