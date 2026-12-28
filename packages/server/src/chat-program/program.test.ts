import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { ChatHostClient } from "./client";

const PROGRAM = join(import.meta.dir, "../test-fixtures/shell-chat.ts");

let root = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "chat-program-"));
});
afterEach(() => removeTree(root));

/** The program, as a server that started it has it. */
function start() {
  const program = Bun.spawn([process.execPath, PROGRAM, join(root, "sessions")], {
    cwd: root,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  const client = new ChatHostClient({
    writeLine: (line) => {
      program.stdin.write(line);
      void program.stdin.flush();
    },
    onChunk: (listener) => {
      void (async () => {
        for await (const chunk of program.stdout) listener(chunk);
      })();
      return () => undefined;
    },
    onClose: (listener) => {
      void program.exited.then(() => listener());
      return () => undefined;
    },
  });
  return { program, client };
}

test("while a harness's own work runs, the chat's state is read and the work is stopped", async () => {
  const { program, client } = start();
  expect(await client.hello).toMatchObject({ harness: "shell", version: "1", features: ["typed"] });
  const command = client.request("bash", { command: "tail -f log" });
  expect(await client.request("get_state", {})).toMatchObject({ isStreaming: false });
  await client.request("abort_bash", {});
  expect(await command).toMatchObject({ cancelled: true });
  program.stdin.end();
  expect(await program.exited).toBe(0);
});

test("a model menu whose providers do not answer keeps nothing else of the chat waiting", async () => {
  const { program, client } = start();
  void client.request("get_model_menu", {}).catch(() => undefined);
  await client.request("abort", {});
  program.stdin.end();
  expect(await program.exited).toBe(0);
});

test("a chat that ends stops the harness's own work and does not wait for it", async () => {
  const { program, client } = start();
  const command = client.request("bash", { command: "tail -f log" });
  await client.request("get_state", {});
  program.stdin.end();
  expect(await command).toMatchObject({ cancelled: true });
  expect(await program.exited).toBe(0);
});
