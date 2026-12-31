/** The message box of a chat by chance (`boxes/atRandom.ts`). In a process of its own: its stand-ins would be every other test's. */
import { expect, test } from "bun:test";

const { COURSE, COURSES } = process.env;
const HOURS_MS = 6 * 3_600_000;

test(
  "random courses of what people type, take out, send and get back",
  () => {
    const run = Bun.spawnSync(
      ["bun", "test", "./test/boxes/atRandom.ts", "--timeout", String(HOURS_MS)],
      { cwd: `${import.meta.dir}/..`, stdout: "inherit", stderr: "pipe" },
    );
    const said = run.stderr.toString();
    // Many courses are read by who ran them; with the suite only what went wrong is told.
    if (run.exitCode !== 0 || COURSE !== undefined || COURSES !== undefined) console.log(said);
    expect(run.exitCode).toBe(0);
  },
  HOURS_MS,
);
