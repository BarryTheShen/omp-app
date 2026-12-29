import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { appendFile, chmod, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FolderPath, SessionFilePath } from "@omp-app/contracts";
import type { ChatMessage } from "@omp-app/contracts/chat";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { createSessionFileStore } from "../modules/A1/sessions";
import { HELPER_DONE } from "../modules/A1/sessions/parser";
import { ChatFile } from "./chat-file";

let home = "";
let root = "";
let folder = "";
let failures: Error[] = [];
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "omp-chat-file-"));
  root = join(home, "chats/echo/sessions");
  folder = join(home, "work");
  failures = [];
});
afterEach(() => removeTree(home));

const failed = (error: Error): void => void failures.push(error);
const begin = (): ChatFile => ChatFile.begin(root, folder, failed);

/** A picture of `size` bytes. */
const picture = (size: number) => ({
  type: "image" as const,
  data: Buffer.alloc(size, 7).toString("base64"),
  mimeType: "image/png",
});
const asks = (text: string, ...pictures: ReturnType<typeof picture>[]): ChatMessage => ({
  role: "user",
  content: [{ type: "text", text }, ...pictures],
  timestamp: Date.now(),
});
const says = (text: string): ChatMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
  stopReason: "stop",
  timestamp: Date.now(),
});
const lines = async (file: ChatFile): Promise<string[]> =>
  (await readFile(file.path, "utf8")).trimEnd().split("\n");

test("the app lists and opens such a chat as one of omp's: its name, its first message, its entries, its pictures", async () => {
  const store = createSessionFileStore({ sessionsRoot: root });
  const file = begin();
  file.append({ type: "model_change", model: "echo/loud" });
  // Until somebody writes to it, there is no chat.
  expect(existsSync(root)).toBe(false);
  file.append({ type: "message", message: asks("hello there", picture(3000)) });
  file.append({ type: "message", message: says("hello") });
  file.rename("Greetings");

  const { sessions } = await store.listSessions({ folder: FolderPath.parse(folder) });
  expect(sessions).toMatchObject([
    {
      id: file.id,
      sessionFile: file.path,
      title: "Greetings",
      firstPrompt: "hello there",
      messageCount: 2,
      status: "complete",
    },
  ]);
  const { entries, leafId } = await store.readEntryWindow({
    sessionFile: SessionFilePath.parse(file.path),
  });
  expect(entries.map((entry) => entry.type)).toEqual(["model_change", "message", "message"]);
  expect(entries[1]).toMatchObject({
    message: { content: [{ text: "hello there" }, picture(3000)] },
  });
  expect(leafId as string | null).toBe(file.leafId);
  // The picture itself lies beside the chats, once.
  file.append({ type: "message", message: asks("again", picture(3000)) });
  expect(await readFile(file.path, "utf8")).not.toContain(picture(3000).data);
  expect(await readdir(join(root, "../blobs"))).toHaveLength(1);
  if (process.platform !== "win32") expect((await stat(file.path)).mode & 0o777).toBe(0o600);
});

test("a chat goes on from its file, with its pictures, also where the last line was cut off", async () => {
  const file = begin();
  file.append({ type: "message", message: asks("one", picture(10), picture(20)) });
  file.append({ type: "message", message: says("two") });
  await appendFile(file.path, '{"type":"message","id":"cut o');
  const [gone] = await readdir(join(root, "../blobs"));
  await rm(join(root, "../blobs", gone as string));

  const again = ChatFile.open(file.path, failed);
  expect([again.id, again.folder, again.leafId]).toEqual([file.id, folder, file.leafId]);
  // A picture whose bytes are gone is left out.
  const parts = again.messages.map((message) => ("content" in message ? message.content : []));
  expect(parts.map(({ length }) => length)).toEqual([2, 1]);
  again.append({ type: "message", message: asks("three") });
  const written = (await lines(file)).slice(2).map((line) => JSON.parse(line));
  expect(written.map(({ parentId }) => parentId)).toEqual([null, written[0].id, written[1].id]);
  expect(written).toHaveLength(3);
  expect(failures).toEqual([]);
});

test("a name takes its line and no more, before the first message and after", async () => {
  const file = begin();
  file.rename("First");
  file.append({ type: "message", message: asks("one") });
  const first = await readFile(file.path);
  file.rename(`"Ünicode" ${"ß".repeat(400)}`);
  const second = await readFile(file.path);
  expect(second.length).toBe(first.length);
  expect(second.subarray(256)).toEqual(first.subarray(256));
  const again = ChatFile.open(file.path, failed);
  expect(again.title).toStartWith('"Ünicode" ßß');
  expect(again.title).toBe(file.title);
});

test("what the disk does not take is told, and written with the next", async () => {
  const file = begin();
  file.append({ type: "message", message: asks("one") });
  await chmod(file.path, 0o400);
  file.append({ type: "message", message: says("two") });
  expect(failures).toHaveLength(1);
  await chmod(file.path, 0o600);
  file.append({ type: "message", message: asks("three") });
  expect(failures).toHaveLength(1);
  expect(ChatFile.open(file.path, failed).messages).toEqual([...file.messages]);
});

test("a chat deleted under its program is not made anew, and a file of another program is not taken", async () => {
  const file = begin();
  file.append({ type: "message", message: asks("one") });
  await rm(file.path);
  file.append({ type: "message", message: asks("two") });
  expect(existsSync(file.path)).toBe(false);
  expect(failures).toHaveLength(1);
  await Bun.write(file.path, '{"type":"note"}\n');
  expect(() => ChatFile.open(file.path, failed)).toThrow("is no chat this program wrote");
});

test("once it is summed up, a chat holds what its harness still counts, and its file all of it", async () => {
  const counting = (entries: readonly { readonly type: string }[]) => entries.slice(-2) as never;
  const file = ChatFile.begin(root, folder, failed, counting);
  file.append({ type: "message", message: asks("one") });
  // Longer than what is read at once.
  file.append({ type: "message", message: says("ß".repeat(3_000_000)) });
  file.append({ type: "message", message: asks("two", picture(3000)) });
  file.append({ type: "compaction", summary: "in short", tokensBefore: 9 });
  file.append({ type: "message", message: says("three") });
  const again = ChatFile.open(file.path, failed, counting);
  for (const held of [file, again]) {
    expect(held.entries.map(({ type }) => type)).toEqual(["message", "compaction", "message"]);
    expect(held.messageCount).toBe(4);
  }
  expect(again.entries).toEqual([...file.entries]);
  again.append({ type: "message", message: asks("four") });
  expect(await lines(file)).toHaveLength(2 + 6);
  expect(ChatFile.open(file.path, failed).messages).toHaveLength(5);
});

test("one that helps in the chat has its transcript beside it, which the app lists with what it came to", async () => {
  const store = createSessionFileStore({ sessionsRoot: root });
  const file = begin();
  file.append({ type: "message", message: asks("hello") });
  const [done, left] = ["Helper-1", "Helper-2"].map((name) => file.helper(name)) as [
    ChatFile,
    ChatFile,
  ];
  for (const helper of [done, left]) {
    helper.append({ type: "session_init", agent: "helper" } as never);
    helper.append({ type: "message", message: asks("look around", picture(3000)) });
    helper.append({ type: "compaction", summary: "It looked.", tokensBefore: 9 });
    helper.append({ type: "message", message: says("all is well") });
  }
  done.append({ type: "custom", customType: HELPER_DONE });

  const { transcripts } = await store.listSubagents(file.path);
  expect(transcripts).toMatchObject([
    { agentId: "Helper-1", agent: "helper", status: "completed", entryCount: 5 },
    { agentId: "Helper-2", agent: "helper", status: "stopped", entryCount: 4 },
  ]);
  // Their pictures lie with the chat's, and each entry follows the one before.
  expect(await readdir(join(root, "..", "blobs"))).toHaveLength(1);
  const entries = (await lines(done)).slice(2).map((line) => JSON.parse(line));
  expect(entries.slice(1).map(({ parentId }) => parentId)).toEqual(
    entries.slice(0, -1).map(({ id }) => id),
  );
  const { sessions } = await store.listSessions({ folder: FolderPath.parse(folder) });
  expect(sessions.map(({ id }) => id)).toEqual([file.id]);
});
