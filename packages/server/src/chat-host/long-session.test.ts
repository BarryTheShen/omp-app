import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { removeTree } from "../modules/A1/fs/remove-tree";

/**
 * omp's reader of a chat's file, as `patches/@oh-my-pi%2Fpi-coding-agent` has it: a chat of 2 GB took 11 GB of memory
 * to open (read whole twice, its old messages put on disk only at the end) and ended other chats with it.
 */
const TURNS = 900;
const TEXT_CHARS = 100_000;
const textOf = (turn: number) => `${turn} `.repeat(TEXT_CHARS / `${turn} `.length);

let folder = "";
let file = "";

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "omp-app-long-session-"));
  file = join(folder, "long.jsonl");
  const writer = Bun.file(file).writer();
  const line = (value: unknown) => writer.write(`${JSON.stringify(value)}\n`);
  const timestamp = new Date(0).toISOString();
  line({
    type: "session",
    version: 3,
    id: "01a00000-0000-7000-8000-000000000001",
    timestamp,
    cwd: folder,
  });
  for (let turn = 0; turn < TURNS; turn += 1) {
    line({
      type: "message",
      id: `turn-${turn}`,
      parentId: turn === 0 ? null : `turn-${turn - 1}`,
      timestamp,
      message: { role: "user", content: [{ type: "text", text: textOf(turn) }], timestamp: turn },
    });
  }
  await writer.end();
});
afterAll(() => removeTree(folder));

const messageOf = (entry: SessionEntry | undefined) => {
  if (entry?.type !== "message") throw new Error("not a message");
  return entry.message;
};
/** On disk: reading it brings it back, and only the newest stretch of the file is in memory. */
const isOnDisk = (entry: SessionEntry | undefined) =>
  Object.getOwnPropertyDescriptor(messageOf(entry), "content")?.get !== undefined;

test("a long chat's old messages go to disk while its file is read, and each reads as it was written", async () => {
  const manager = await SessionManager.open(file, undefined, undefined, {
    throwIfMissing: true,
    suppressBreadcrumb: true,
  });
  const entries = manager.getEntries();
  expect(entries).toHaveLength(TURNS);
  // Nothing here was ever compacted, so the model's context is all of it: only the reading puts any on disk.
  const onDisk = entries.filter(isOnDisk).length;
  expect(onDisk).toBeGreaterThan(TURNS / 5);
  expect(entries.slice(0, onDisk).every(isOnDisk)).toBe(true);
  expect(isOnDisk(entries.at(-1))).toBe(false);

  const { messages } = manager.buildSessionContext();
  expect(messages).toHaveLength(TURNS);
  for (const [turn, message] of messages.entries())
    expect(message).toMatchObject({
      role: "user",
      content: [{ type: "text", text: textOf(turn) }],
    });
  await manager.close();
});
