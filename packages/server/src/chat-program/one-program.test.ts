import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { isRun, OneProgram } from "./one-program";

let root = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "one-program-"));
});
afterEach(() => removeTree(root));

/** Another process that runs a chat until it is killed. */
async function another(chat: string) {
  const program = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { OneProgram } from ${JSON.stringify(join(import.meta.dir, "one-program.ts"))};
       const one = new OneProgram();
       console.log(one.runs(${JSON.stringify(chat)}));
       setInterval(() => one, 1000);`,
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  const { value } = await program.stdout.getReader().read();
  expect(new TextDecoder().decode(value)).toBe("true\n");
  return program;
}

test("a chat is run by one program at a time, and by the next once that one is gone, however it ended", async () => {
  const chat = join(root, "chat.jsonl");
  expect(isRun(chat)).toBe(false);
  const first = await another(chat);
  expect(isRun(chat)).toBe(true);
  expect(new OneProgram().runs(chat)).toBe(false);
  expect(isRun(join(root, "other.jsonl"))).toBe(false);
  first.kill("SIGKILL");
  await first.exited;
  expect(isRun(chat)).toBe(false);
  await mkdir(join(root, "chat"), { recursive: true });
  const second = await another(chat);
  expect(isRun(chat)).toBe(true);
  second.kill();
  await second.exited;
});

test("a program whose chat begins anew lets the one before go", async () => {
  const [before, after] = ["before.jsonl", "after.jsonl"].map((name) => join(root, name)) as [
    string,
    string,
  ];
  const program = new OneProgram();
  expect([program.runs(before), program.runs(before), program.runs(after)]).toEqual([
    true,
    true,
    true,
  ]);
  const next = await another(before);
  next.kill();
  await next.exited;
});
