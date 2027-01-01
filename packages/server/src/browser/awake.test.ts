import { afterEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { Awake } from "./awake";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const each of cleanup.splice(0).reverse()) await each();
});

/** A program in the place of the system's: it writes down that it holds the computer, and that it let go. */
async function holder(): Promise<{
  readonly command: readonly string[];
  readonly said: () => Promise<string[]>;
}> {
  const folder = await mkdtemp(join(tmpdir(), "omp-app-awake-"));
  cleanup.push(() => removeTree(folder));
  const file = join(folder, "said");
  return {
    command: ["sh", "-c", `echo holds >> ${file}; cat; echo lets go >> ${file}`],
    said: async () => (await Bun.file(file).text()).split("\n").filter(Boolean),
  };
}

const until = async (what: string, check: () => Promise<boolean>): Promise<void> => {
  for (let tries = 0; tries < 100; tries += 1) {
    if (await check().catch(() => false)) return;
    await Bun.sleep(50);
  }
  throw new Error(`never: ${what}`);
};

test.skipIf(process.platform === "win32")(
  "the computer is held once for all the links that want it, and let go with the last",
  async () => {
    const { command, said } = await holder();
    const awake = new Awake(command);
    const [one, other] = [{}, {}];
    expect(await awake.want(one, true)).toBe(true);
    expect(await awake.want(other, true)).toBe(true);
    expect(await awake.want(one, false)).toBe(false);
    expect(await said()).toEqual(["holds"]);
    expect(await awake.want(other, false)).toBe(false);
    await until("it lets go", async () => (await said()).at(-1) === "lets go");
    expect(await awake.want(one, true)).toBe(true);
    expect(await said()).toEqual(["holds", "lets go", "holds"]);
    await awake.want(one, false);
  },
);

test.skipIf(process.platform === "win32")(
  "a computer that cannot be held is not said to stay awake",
  async () => {
    for (const command of [["sh", "-c", "exit 1"], ["/no/such/program"], null])
      expect(await new Awake(command).want({}, true)).toBe(false);
  },
);

test.skipIf(process.platform === "win32")(
  "a carrier that is killed holds its computer no longer",
  async () => {
    const { command, said } = await holder();
    const carrier = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const { Awake } = await import(${JSON.stringify(join(import.meta.dir, "awake.ts"))});
         await new Awake(${JSON.stringify(command)}).want({}, true);
         setInterval(() => undefined, 1000);`,
      ],
      { stdout: "ignore", stderr: "inherit" },
    );
    cleanup.push(() => carrier.kill(9));
    await until("it holds", async () => (await said()).includes("holds"));
    carrier.kill(9);
    await until("it lets go", async () => (await said()).includes("lets go"));
  },
);
