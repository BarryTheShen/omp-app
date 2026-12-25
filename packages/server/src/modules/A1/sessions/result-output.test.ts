import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../fs/remove-tree";
import { readResultOutput } from "./window";

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) await removeTree(folder);
});

/** A session file of these entries, one a line, as omp writes it. */
async function sessionOf(entries: readonly Record<string, unknown>[]): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "result-output-"));
  folders.push(folder);
  const file = join(folder, "chat.jsonl");
  const lines = entries.map((entry, at) =>
    JSON.stringify({
      id: `e${at}`,
      parentId: at === 0 ? null : `e${at - 1}`,
      timestamp: "2026-12-22T13:00:00.000Z",
      ...entry,
    }),
  );
  await writeFile(file, `${lines.join("\n")}\n`);
  return file;
}

const result = (toolCallId: string, text: string) => ({
  type: "message",
  message: { role: "toolResult", toolCallId, toolName: "bash", content: [{ type: "text", text }] },
});

describe("a result read by its call, for a page following a turn that still runs", () => {
  test("comes whole, the newest one when the call ran again, and not a message that only names it", async () => {
    const output = "x".repeat(300_000);
    const file = await sessionOf([
      { type: "message", message: { role: "user", content: "go" } },
      result("call-1", "the first try"),
      result("call-1", output),
      { type: "message", message: { role: "user", content: "what did call-1 say?" } },
      result("call-2", "another"),
    ]);
    const entry = await readResultOutput(file, "call-1");
    expect(entry.message).toMatchObject({
      toolCallId: "call-1",
      content: [{ type: "text", text: output }],
    });
  });

  test("a call without a result in the file says so", async () => {
    const file = await sessionOf([result("call-1", "done")]);
    await expect(readResultOutput(file, "call-9")).rejects.toThrow("no result");
  });
});
