import { afterEach, describe, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { removeTree } from "../fs/remove-tree";
import { SUBAGENT_CACHE_FILE, SubagentScanCache } from "./subagent-cache";
import {
  collectSubagentTranscripts,
  newestSubagentTranscripts,
  type SubagentCollection,
  type WorkerLeaseProbe,
} from "./subagents";

const WORKTREE_DATA = path.resolve(import.meta.dir, "../../../../../../.data");
const AT = "2026-10-04T12:00:00.000Z";
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => removeTree(directory)));
});

function line(value: unknown): string {
  return JSON.stringify(value);
}

function header(id: string): Record<string, unknown> {
  return { type: "session", version: 3, id, timestamp: AT, cwd: "/workspace" };
}

function init(agent: string): Record<string, unknown> {
  return { type: "session_init", id: "init", parentId: null, timestamp: AT, agent };
}

function assistant(stopReason: string, errorMessage?: string): Record<string, unknown> {
  return {
    type: "message",
    id: `assistant-${stopReason}`,
    parentId: null,
    timestamp: AT,
    message: {
      role: "assistant",
      content: [{ type: "text", text: "working" }],
      stopReason,
      ...(errorMessage === undefined ? {} : { errorMessage }),
    },
  };
}

function userMessage(): Record<string, unknown> {
  return {
    type: "message",
    id: "user",
    parentId: null,
    timestamp: AT,
    message: { role: "user", content: [{ type: "text", text: "go" }] },
  };
}

function yieldResult(status: string): Record<string, unknown> {
  return {
    type: "message",
    id: "yield",
    parentId: null,
    timestamp: AT,
    message: {
      role: "toolResult",
      toolCallId: "call_yield",
      toolName: "yield",
      content: [],
      details: { status },
      isError: false,
    },
  };
}

function asyncResult(id: string, status: string): Record<string, unknown> {
  return {
    type: "custom_message",
    customType: "async-result",
    content: `<system-notice>finished</system-notice>\n<task-result id="${id}" agent="task" status="${status}">\ndone\n</task-result>`,
  };
}

async function writeRecords(
  file: string,
  records: readonly Record<string, unknown>[],
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${records.map(line).join("\n")}\n`);
}

async function makeDirectory(): Promise<string> {
  await mkdir(WORKTREE_DATA, { recursive: true });
  const directory = await mkdtemp(path.join(WORKTREE_DATA, "subagent-listing-"));
  directories.push(directory);
  return directory;
}

interface Tree {
  readonly chat: string;
  readonly workers: string;
}

/**
 * A chat with every kind of worker a listing reads: finished, failed, aborted by a marker, stopped, unknown, a nested
 * worker with its own child, a transcript with parse warnings, a transcript with no header, and files that are not
 * collected (an advisor file).
 */
async function makeTree(): Promise<Tree> {
  const root = await makeDirectory();
  const bucket = path.join(root, "sessions", "-workspace");
  const chat = path.join(bucket, "main.jsonl");
  const workers = path.join(bucket, "main");
  await writeRecords(chat, [
    header("main"),
    asyncResult("Done", "completed"),
    asyncResult("Failed", "failed"),
    asyncResult("Aborted", "aborted"),
    asyncResult("Nested", "completed"),
  ]);
  await writeRecords(path.join(workers, "Done.jsonl"), [
    header("Done"),
    init("task"),
    assistant("stop"),
    yieldResult("success"),
  ]);
  await writeRecords(path.join(workers, "Failed.jsonl"), [
    header("Failed"),
    init("task"),
    assistant("error", "Provider overloaded"),
  ]);
  await writeRecords(path.join(workers, "Aborted.jsonl"), [
    header("Aborted"),
    init("task"),
    assistant("stop"),
  ]);
  await writeFile(path.join(workers, "Aborted.jsonl.tombstone"), "");
  await writeRecords(path.join(workers, "Stopped.jsonl"), [
    header("Stopped"),
    init("task"),
    assistant("stop"),
  ]);
  await writeRecords(path.join(workers, "Unknown.jsonl"), [
    header("Unknown"),
    init("task"),
    userMessage(),
  ]);
  await writeRecords(path.join(workers, "Nested.jsonl"), [
    header("Nested"),
    init("task"),
    assistant("stop"),
    asyncResult("Child", "failed"),
  ]);
  await writeRecords(path.join(workers, "Nested", "Child.jsonl"), [
    header("Child"),
    init("task"),
    assistant("error", "Child crashed"),
  ]);
  await writeFile(
    path.join(workers, "Messy.jsonl"),
    `${line(init("task"))}\n${line(header("Messy"))}\n{not json\n${line(assistant("stop"))}`,
  );
  await writeFile(path.join(workers, "Broken.jsonl"), "{not a header}\n");
  await writeRecords(path.join(workers, "__advisor.jsonl"), [header("Advisor")]);
  return { chat, workers };
}

/** A cache that has read nothing: a listing through it reads every file, as a first listing does. */
function emptyCache(): SubagentScanCache {
  return new SubagentScanCache({
    onError: (error) => {
      throw error;
    },
    schedule: () => () => undefined,
  });
}

function uncachedOf(chat: string, leaseOf?: WorkerLeaseProbe): Promise<SubagentCollection> {
  return collectSubagentTranscripts(chat, leaseOf, emptyCache());
}

function statusesOf(listing: SubagentCollection): Record<string, string> {
  return Object.fromEntries(listing.subagents.map((worker) => [worker.key, worker.status]));
}

function workerOf(listing: SubagentCollection, key: string) {
  const worker = listing.subagents.find((item) => item.key === key);
  if (worker === undefined) throw new Error(`no worker ${key}`);
  return worker;
}

describe("subagent listing through the cache", () => {
  test("asks about all the workers that record no end at once, one of a nested worker among them", async () => {
    const tree = await makeTree();
    const open = await readFile(path.join(tree.workers, "Unknown.jsonl"), "utf8");
    await writeFile(path.join(tree.workers, "Later.jsonl"), open);
    await writeFile(path.join(tree.workers, "Nested", "Deep.jsonl"), open);
    let asked = 0;
    const all = Promise.withResolvers<void>();
    // Answers only once the third has asked: one after the other, the first would wait for ever.
    const listing = await uncachedOf(tree.chat, async () => {
      if (++asked === 3) all.resolve();
      await all.promise;
      return "free";
    });
    for (const key of ["Unknown", "Later", "Nested/Deep"]) {
      expect(workerOf(listing, key).status).toBe("stopped");
      expect(workerOf(listing, key).endedAt).not.toBeNull();
    }
    expect(asked).toBe(3);
  });

  test("a cached listing equals an uncached one through every change a worker's files can take", async () => {
    const tree = await makeTree();
    let lease: "free" | "held" = "held";
    const leaseOf: WorkerLeaseProbe = async () => lease;
    const cache = emptyCache();
    const cachedListing = async (): Promise<SubagentCollection> => {
      const cached = await collectSubagentTranscripts(tree.chat, leaseOf, cache);
      expect(cached).toEqual(await uncachedOf(tree.chat, leaseOf));
      return cached;
    };

    const first = await cachedListing();
    expect(statusesOf(first)).toEqual({
      Done: "completed",
      Failed: "failed",
      Aborted: "aborted",
      Stopped: "stopped",
      Unknown: "unknown",
      Nested: "stopped",
      "Nested/Child": "failed",
      Messy: "stopped",
    });
    expect(workerOf(first, "Failed").reason).toBe("Provider overloaded");
    expect(workerOf(first, "Nested/Child").recordedStatus).toBe("failed");
    expect(first.parseWarnings.map((warning) => warning.code).sort()).toEqual([
      "header_not_first",
      "invalid_header",
      "malformed_line",
      "malformed_line",
    ]);

    lease = "free";
    expect(workerOf(await cachedListing(), "Unknown").status).toBe("stopped");
    await appendFile(path.join(tree.workers, "Unknown.jsonl"), `${line(yieldResult("success"))}\n`);
    expect(workerOf(await cachedListing(), "Unknown").status).toBe("completed");
    await writeFile(path.join(tree.workers, "Done.jsonl.tombstone"), "");
    expect(workerOf(await cachedListing(), "Done")).toMatchObject({
      aborted: true,
      status: "completed",
    });
    await appendFile(tree.chat, `${line(asyncResult("Stopped", "failed"))}\n`);
    expect(workerOf(await cachedListing(), "Stopped").recordedStatus).toBe("failed");
    await appendFile(
      path.join(tree.workers, "Nested.jsonl"),
      `${line(asyncResult("Child", "completed"))}\n`,
    );
    expect(workerOf(await cachedListing(), "Nested/Child").recordedStatus).toBe("completed");
    await writeRecords(path.join(tree.workers, "Failed.jsonl"), [
      header("Failed"),
      init("task"),
      assistant("stop"),
    ]);
    expect(workerOf(await cachedListing(), "Failed").status).toBe("stopped");
    await rm(path.join(tree.workers, "Aborted.jsonl.tombstone"));
    expect(workerOf(await cachedListing(), "Aborted").status).toBe("stopped");
    // Its last line has no end yet: the line's rest, then more lines, then half a line.
    const messy = path.join(tree.workers, "Messy.jsonl");
    await appendFile(messy, `\n${line(assistant("error", "Later"))}\n`);
    expect(workerOf(await cachedListing(), "Messy").status).toBe("failed");
    const last = line(yieldResult("success"));
    await appendFile(messy, last.slice(0, 40));
    expect(workerOf(await cachedListing(), "Messy").status).toBe("failed");
    await appendFile(messy, `${last.slice(40)}\n`);
    expect(workerOf(await cachedListing(), "Messy").status).toBe("completed");
    // Written anew under the same inode, and longer than before.
    await writeRecords(messy, [
      header("Messy"),
      init("scout"),
      ...Array.from({ length: 20 }, () => userMessage()),
    ]);
    expect(workerOf(await cachedListing(), "Messy")).toMatchObject({
      agent: "scout",
      entryCount: 21,
    });
  });

  test("the newest workers come alone, a nested one among them, as the whole listing has them, and no other is read", async () => {
    const tree = await makeTree();
    const order = ["Nested/Child", "Failed", "Unknown", "Done", "Nested"];
    for (const [at, key] of order.entries()) {
      const time = new Date(Date.now() + 60_000 - at * 1_000);
      await utimes(path.join(tree.workers, `${key}.jsonl`), time, time);
    }
    const whole = await uncachedOf(tree.chat, async () => "free");
    const read = new Set<string>();
    const cache = new SubagentScanCache({
      onError: (error) => {
        throw error;
      },
      schedule: () => () => undefined,
      onRead: (file) => read.add(file),
    });
    const { subagents, total } = await newestSubagentTranscripts(
      tree.chat,
      3,
      async () => "free",
      cache,
    );
    expect(subagents).toEqual(order.slice(0, 3).map((key) => workerOf(whole, key)));
    // Every transcript there is, the one with no header too.
    expect(total).toBe(9);
    expect([...read].sort()).toEqual(
      [
        tree.chat,
        path.join(tree.workers, "Nested.jsonl"),
        ...order.slice(0, 3).map((key) => path.join(tree.workers, `${key}.jsonl`)),
      ].sort(),
    );
  });

  test("a worker that runs is read on from where the last listing stopped", async () => {
    const tree = await makeTree();
    const running = path.join(tree.workers, "Unknown.jsonl");
    await appendFile(running, `${line(userMessage())}\n`.repeat(2_000));
    let bytes = 0;
    const cache = new SubagentScanCache({
      onError: (error) => {
        throw error;
      },
      schedule: () => () => undefined,
      onRead: (file, read) => {
        if (file === running) bytes += read;
      },
    });
    await collectSubagentTranscripts(tree.chat, undefined, cache);
    expect(bytes).toBeGreaterThan(100_000);
    for (const record of [userMessage(), assistant("stop"), yieldResult("success")]) {
      const appended = `${line(record)}\n`;
      await appendFile(running, appended);
      bytes = 0;
      expect(await collectSubagentTranscripts(tree.chat, undefined, cache)).toEqual(
        await uncachedOf(tree.chat),
      );
      expect(bytes).toBe(Buffer.byteLength(appended));
    }
  });

  test("after a restart, a listing reads no transcript and no parent that is unchanged", async () => {
    const tree = await makeTree();
    const appData = await makeDirectory();
    const file = path.join(appData, SUBAGENT_CACHE_FILE);
    const first = new SubagentScanCache({
      file,
      onError: (error) => {
        throw error;
      },
      schedule: () => () => undefined,
    });
    const listed = await collectSubagentTranscripts(tree.chat, undefined, first);
    await first.flush();

    const reads: { readonly file: string; readonly bytes: number }[] = [];
    const restarted = new SubagentScanCache({
      file,
      onError: (error) => {
        throw error;
      },
      schedule: () => () => undefined,
      onRead: (readFile, bytes) => reads.push({ file: readFile, bytes }),
    });
    expect(await collectSubagentTranscripts(tree.chat, undefined, restarted)).toEqual(listed);
    expect(reads).toEqual([]);
  });

  test("after a restart, only the transcript and the chat that changed are read, and the chat only from its offset", async () => {
    const tree = await makeTree();
    const appData = await makeDirectory();
    const file = path.join(appData, SUBAGENT_CACHE_FILE);
    const first = new SubagentScanCache({
      file,
      onError: (error) => {
        throw error;
      },
      schedule: () => () => undefined,
    });
    await collectSubagentTranscripts(tree.chat, undefined, first);
    await first.flush();

    const changed = path.join(tree.workers, "Unknown.jsonl");
    await appendFile(changed, `${line(yieldResult("success"))}\n`);
    const appended = `${line(asyncResult("Stopped", "failed"))}\n`;
    await appendFile(tree.chat, appended);
    const reads: { readonly file: string; readonly bytes: number }[] = [];
    const restarted = new SubagentScanCache({
      file,
      onError: (error) => {
        throw error;
      },
      schedule: () => () => undefined,
      onRead: (readFile, bytes) => reads.push({ file: readFile, bytes }),
    });
    expect(await collectSubagentTranscripts(tree.chat, undefined, restarted)).toEqual(
      await uncachedOf(tree.chat),
    );
    expect(new Set(reads.map((read) => read.file))).toEqual(new Set([changed, tree.chat]));
    const chatBytes = reads
      .filter((read) => read.file === tree.chat)
      .reduce((sum, read) => sum + read.bytes, 0);
    expect(chatBytes).toBe(Buffer.byteLength(appended));
  });

  test("a cache whose limits overflow still lists every worker as an uncached listing does", async () => {
    const tree = await makeTree();
    const cache = new SubagentScanCache({
      transcriptLimit: 2,
      parentLimit: 1,
      onError: (error) => {
        throw error;
      },
      schedule: () => () => undefined,
    });
    const expected = await uncachedOf(tree.chat);
    expect(await collectSubagentTranscripts(tree.chat, undefined, cache)).toEqual(expected);
    expect(await collectSubagentTranscripts(tree.chat, undefined, cache)).toEqual(expected);
  });
});
