import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { headerTimestamp, lastMessageTimestamp } from "./activity";
import { openChatFile } from "./chat-file";
import { SessionFileStore } from "./store";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const pipes = process.platform === "win32" ? test.skip : test;

pipes(
  "a pipe in the place of a chat's file is refused at once, by every reader",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "chat-file-"));
    roots.push(root);
    const file = join(root, "2026-12-26T00-00-00-000Z_01a00000-0000-7000-8000-000000000001.jsonl");
    expect(Bun.spawnSync(["mkfifo", file]).exitCode).toBe(0);
    const store = new SessionFileStore({ sessionsRoot: root });
    // More than the threads that read for the server: each waited for a writer that never comes.
    const reads = Array.from({ length: 80 }, () => store.readSessionRow(file));
    const ended = await Promise.allSettled([
      ...reads,
      openChatFile(file),
      headerTimestamp(file),
      lastMessageTimestamp(file),
    ]);
    expect(ended.every(({ status }) => status === "rejected")).toBe(true);
    await Bun.write(join(root, "a.txt"), "still reading");
    expect(await Bun.file(join(root, "a.txt")).text()).toBe("still reading");
  },
  5_000,
);
