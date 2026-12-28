import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import type { OutputChannel, WorkspaceFolder } from "vscode";
import type { Reviews } from "./review";
import { WorkspaceTools } from "./workspace";

const asked = vi.hoisted(() => ({ answer: async (): Promise<string | undefined> => "Run" }));

// VS Code's own part here: a setting is as it comes, and the person's answer is the test's.
vi.mock("vscode", () => ({
  workspace: { getConfiguration: () => ({ get: (_name: string, fallback: unknown) => fallback }) },
  window: { showWarningMessage: () => asked.answer() },
}));

async function project() {
  const root = await mkdtemp(join(tmpdir(), "vscode-tools-"));
  onTestFinished(() => rm(root, { recursive: true }));
  const folder = { uri: { fsPath: root } } as WorkspaceFolder;
  const output = { append: () => undefined, appendLine: () => undefined };
  const tools = new WorkspaceTools(folder, {} as Reviews, output as unknown as OutputChannel);
  return { root, tools };
}

test("a command the chat gave up while its question stood does not run at a late press on Run", async () => {
  const { root, tools } = await project();
  const call = new AbortController();
  asked.answer = async () => {
    call.abort();
    return "Run";
  };
  expect(await tools.run("vscode_run", { command: "echo > made" }, call.signal)).toContain(
    "did not run",
  );
  expect(await readdir(root)).toEqual([]);
});

test("a letter whose bytes come in two pieces of a command's output is whole", async () => {
  const { tools } = await project();
  asked.answer = async () => "Run";
  const command = `node -e "process.stdout.write(Buffer.from([0xc3])); setTimeout(() => process.stdout.write(Buffer.from([0xa9])), 100)"`;
  expect(await tools.run("vscode_run", { command }, new AbortController().signal)).toBe(
    "exit code 0\né",
  );
});
