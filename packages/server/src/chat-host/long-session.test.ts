import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFile, copyFile, mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as transcript from "@oh-my-pi/pi-coding-agent/hindsight/transcript";
import { SHAKE_DELTA_TYPE } from "@oh-my-pi/pi-coding-agent/session/compaction/types";
import type { SessionEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { removeTree } from "../modules/A1/fs/remove-tree";

/**
 * omp's keeping of a chat's history, as `patches/@oh-my-pi%2Fpi-coding-agent` has it. A chat of 2 GB took 11 GB of
 * memory to open (read whole twice, its old messages put on disk only at the end) and ended other chats with it; once
 * open it kept a third of it in what nobody had thought of, and wrote its file again whole after an error that passed.
 */
const { countUserTurns, extractMessages, lastTurnsStart } = transcript as typeof transcript & {
  /** The patch's own, which omp's types do not know. */
  lastTurnsStart(entries: readonly SessionEntry[], turns: number): number;
};
const TURNS = 900;
const TEXT_CHARS = 100_000;
const textOf = (turn: number) => `${turn} `.repeat(TEXT_CHARS / `${turn} `.length);
const timestamp = new Date(0).toISOString();
const usage = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const header = (cwd: string) => ({
  type: "session",
  version: 3,
  id: "01a00000-0000-7000-8000-000000000001",
  timestamp,
  cwd,
});

let folder = "";
let file = "";

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "omp-app-long-session-"));
  file = join(folder, "long.jsonl");
  const writer = Bun.file(file).writer();
  const line = (value: unknown) => writer.write(`${JSON.stringify(value)}\n`);
  line(header(folder));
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
  // A slow disk takes longer than a hook's five seconds for all of it (Windows on the build machines).
}, 60_000);
afterAll(() => removeTree(folder));

const open = (path: string) =>
  SessionManager.open(path, undefined, undefined, {
    throwIfMissing: true,
    suppressBreadcrumb: true,
  });
const messageOf = (entry: SessionEntry | undefined) => {
  if (entry?.type !== "message") throw new Error("not a message");
  return entry.message;
};
/** The fields of an entry that are on disk: reading one brings it back. */
const onDisk = (entry: SessionEntry | undefined) => {
  const holder: object = entry?.type === "message" ? entry.message : (entry ?? {});
  return Object.entries(Object.getOwnPropertyDescriptors(holder))
    .filter(([, { get }]) => get !== undefined)
    .map(([key]) => key);
};

test("a long chat's old messages go to disk while its file is read, and each reads as it was written", async () => {
  const manager = await open(file);
  const entries = manager.getEntries();
  expect(entries).toHaveLength(TURNS);
  // Nothing here was ever compacted, so the model's context is all of it: only the reading puts any on disk.
  const isOnDisk = (entry: SessionEntry | undefined) => onDisk(entry).includes("content");
  const count = entries.filter(isOnDisk).length;
  expect(count).toBeGreaterThan(TURNS / 5);
  expect(entries.slice(0, count).every(isOnDisk)).toBe(true);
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

describe("what a long chat's file is spared", () => {
  /** A copy of the long chat with an assistant's error at its end, open. */
  const withError = async (name: string) => {
    const copy = join(folder, `${name}.jsonl`);
    await copyFile(file, copy);
    const manager = await open(copy);
    const failed = manager.appendMessage({
      role: "assistant",
      content: [],
      api: "anthropic-messages",
      provider: "anthropic",
      model: "claude-opus-5-6",
      usage,
      stopReason: "error",
      errorMessage: "The socket connection was closed unexpectedly",
      timestamp: TURNS,
    });
    return { copy, manager, failed };
  };
  const say = (manager: SessionManager, text: string) =>
    manager.appendMessage({ role: "user", content: text, timestamp: TURNS + 1 });

  test("an error that passed leaves the file as it is: no second writing of all of it", async () => {
    const { copy, manager, failed } = await withError("retried");
    const before = await stat(copy);
    const message = messageOf(manager.getEntry(failed));
    if (message.role !== "assistant") throw new Error("not the assistant's");
    message.retryRecovery = {
      kind: "auto-retry",
      status: "superseded",
      attempt: 1,
      recovery: "plain",
      note: "again",
    };
    await manager.rewriteEntries();
    const after = await stat(copy);
    expect([after.ino, after.size]).toEqual([before.ino, before.size]);
    const next = say(manager, "on we go");
    await manager.close();
    const reopened = await open(copy);
    expect(reopened.getEntries()).toHaveLength(TURNS + 2);
    expect(reopened.getLeafId()).toBe(next);
    await reopened.close();
  });

  test("a turn taken back leaves the branch by a mark at the end of the file", async () => {
    const { copy, manager, failed } = await withError("taken-back");
    const before = await stat(copy);
    await manager.discardEntryDurably(failed);
    const after = await stat(copy);
    expect(after.ino).toBe(before.ino);
    expect(after.size - before.size).toBeLessThan(1000);
    await manager.close();
    const reopened = await open(copy);
    const branch = reopened.getBranch().map(({ id }) => id);
    expect(branch).not.toContain(failed);
    expect(branch).toContain(`turn-${TURNS - 1}`);
    await reopened.close();
  });

  test("a last line cut off by a crash stays, and the next one starts on a line of its own", async () => {
    const copy = join(folder, "cut-off.jsonl");
    await copyFile(file, copy);
    await appendFile(copy, '{"type":"message","id":"cut-off","parentId":"turn-');
    const before = await stat(copy);
    const manager = await open(copy);
    expect(manager.getEntries()).toHaveLength(TURNS);
    const said = [say(manager, "after the crash"), say(manager, "and again")];
    const after = await stat(copy);
    expect(after.ino).toBe(before.ino);
    expect(after.size - before.size).toBeLessThan(1000);
    await manager.close();
    const reopened = await open(copy);
    expect(reopened.getEntries().map(({ id }) => id)).toEqual([
      ...Array.from({ length: TURNS }, (_, turn) => `turn-${turn}`),
      ...said,
    ]);
    await reopened.close();
  });
});

describe("a chat that was summarised", () => {
  const long = "a line of what was said\n".repeat(40);
  const small = Object.fromEntries(Array.from({ length: 10 }, (_, at) => [`k${at}`, at]));
  const said = (id: string, parentId: string | null, message: object) => ({
    type: "message",
    id,
    parentId,
    timestamp,
    message: { ...message, timestamp: 0 },
  });
  const summary = (id: string, parentId: string, firstKeptEntryId: string) => ({
    type: "compaction",
    id,
    parentId,
    timestamp,
    summary: `${id}: ${long}`,
    firstKeptEntryId,
    tokensBefore: 1000,
    details: { readFiles: Array.from({ length: 30 }, (_, at) => `file-${at}`), modifiedFiles: [] },
  });
  const model = {
    api: "anthropic-messages",
    provider: "anthropic",
    model: "claude-opus-5-6",
    usage,
  };
  const lines = [
    said("asked", null, { role: "user", content: long }),
    said("answered", "asked", {
      role: "assistant",
      ...model,
      stopReason: "toolUse",
      content: [
        { type: "text", text: `Let me look.\n${long}` },
        { type: "toolCall", id: "call-1", name: "read", arguments: { path: "a" } },
      ],
      requestControls: small,
    }),
    said("found", "answered", {
      role: "toolResult",
      toolCallId: "call-1",
      toolName: "read",
      isError: false,
      content: [{ type: "text", text: long }],
      details: small,
    }),
    {
      type: "custom",
      id: "job",
      parentId: "found",
      timestamp,
      customType: "job_result",
      data: { output: long },
    },
    said("noted", "job", { role: "user", content: "short" }),
    summary("first", "noted", "noted"),
    said("asked-more", "first", { role: "user", content: `more ${long}` }),
    said("kept", "asked-more", { role: "user", content: `kept ${long}` }),
    summary("second", "kept", "kept"),
    said("asked-last", "second", { role: "user", content: `last ${long}` }),
  ];
  const summarised = async (name: string) => {
    const path = join(folder, `${name}.jsonl`);
    await Bun.write(
      path,
      [header(folder), ...lines].map((line) => `${JSON.stringify(line)}\n`).join(""),
    );
    return open(path);
  };

  test("keeps in memory what the model sees, and of the rest neither the long nor the many", async () => {
    const manager = await summarised("fields");
    expect(
      Object.fromEntries(manager.getEntries().map((entry) => [entry.id, onDisk(entry).sort()])),
    ).toEqual({
      asked: ["content"],
      answered: ["content", "requestControls"],
      found: ["content", "details"],
      job: ["data"],
      noted: [],
      first: ["details", "summary"],
      "asked-more": ["content"],
      kept: [],
      second: [],
      "asked-last": [],
    });
    // A field reads as its line has it, for whoever looks, and stays with the entry from then on.
    expect(JSON.parse(JSON.stringify(manager.getEntries()))).toEqual(lines);
    expect(manager.getEntries().flatMap(onDisk)).toEqual([]);
    await manager.close();
  });

  test("goes to disk again after a look, and to the file as it was", async () => {
    const manager = await summarised("again");
    expect(JSON.stringify(manager.getEntry("found"))).toContain("a line of what was said");
    expect(onDisk(manager.getEntry("found"))).toEqual([]);
    await manager.rewriteEntries();
    expect(onDisk(manager.getEntry("found")).sort()).toEqual(["content", "details"]);
    const path = manager.getSessionFile();
    await manager.close();
    const written = (await readFile(path ?? "", "utf8")).trimEnd().split("\n").slice(-lines.length);
    expect(written.map((line) => JSON.parse(line))).toEqual(lines);
  });

  test("is read for the memory without coming back, and only as far as is sent", async () => {
    const manager = await summarised("memory");
    const entries = manager.getEntriesView();
    const before = entries.map(onDisk);
    expect(countUserTurns(entries)).toBe(5);
    expect(extractMessages(entries).map(({ role }) => role)).toEqual([
      "user",
      "assistant",
      "user",
      "user",
      "user",
      "user",
    ]);
    const start = lastTurnsStart(entries, 2);
    expect(entries[start]?.id).toBe("kept");
    expect(extractMessages(entries, start)).toHaveLength(2);
    expect(entries.map(onDisk)).toEqual(before);
    await manager.close();
  });

  test("has a result cleared for the model in a copy, the result itself staying on disk", async () => {
    const manager = await summarised("cleared");
    manager.appendCustomEntry(SHAKE_DELTA_TYPE, {
      at: 1,
      ops: [{ entryId: "found", kind: "prune", toolCallId: "call-1", notice: "cleared" }],
    });
    const seen = manager.getModelBranchView().find(({ id }) => id === "found");
    expect(messageOf(seen)).toMatchObject({ content: [{ type: "text", text: "cleared" }] });
    expect(onDisk(seen)).toEqual(["details"]);
    expect(onDisk(manager.getEntry("found")).sort()).toEqual(["content", "details"]);
    expect(messageOf(seen)).toHaveProperty("details", small);
    await manager.close();
  });
});
