/** What Workbench's boxes take, and what becomes of a message from them (`threadMessage`). */
import { beforeEach, describe, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  type ThreadId,
  type WorkThreadEntry,
  WorkThreadId,
  withAttached,
} from "@omp-app/contracts";
import { files } from "./fakeFiles";
import "./fakeReactNative";

const { boxAttachments, attachedKey } = await import("../src/boxAttachments");
const { attachFiles } = await import("../src/boxFiles");
const { threadPictures } = await import("../src/threadMessage");
const { keepDraftsIn } = await import("../../ui/src/chat/drafts");
const { homeOf, renameKept } = await import("../../ui/src/panels/workbench/kept");
const { chatFolder, sentIn, threadChat, threadOpened } = await import(
  "../../ui/src/panels/workbench/messages"
);

const MB = 1024 * 1024;
const picture = (bytes = 3, mimeType = "image/jpeg") => ({
  image: { type: "image" as const, data: "A".repeat(Math.ceil((bytes * 4) / 3)), mimeType },
  uri: "file:///picture",
});
const held = (...sizes: number[]) =>
  sizes.map((bytes) => ({ kind: "image" as const, key: attachedKey(), picked: picture(bytes) }));

describe("the pictures a message to a thread takes", () => {
  test("eight, with those in the box already", () => {
    const more = [picture(), picture(), picture()];
    expect(threadPictures.of(held(3, 3, 3, 3, 3, 3), more)).toEqual(more.slice(0, 2));
    expect(threadPictures.of(held(3, 3, 3, 3, 3, 3, 3, 3), more)).toEqual([]);
  });

  test("10 MB together: one too large is left out and a smaller one after it still goes in", () => {
    const [large, small] = [picture(4 * MB), picture(MB)];
    expect(threadPictures.of(held(7 * MB), [large, small])).toEqual([small]);
  });

  test("only what omp's models read", () => {
    const png = picture(3, "image/png");
    expect(threadPictures.of([], [picture(3, "image/heic"), png])).toEqual([png]);
  });
});

describe("the folder a thread's files go into", () => {
  const owner = "owner" as ThreadId;
  const main = "main" as ThreadId;
  /** A server that names each chat's folder, unless it is too old to. */
  const server = (knows = true) =>
    ({
      hasCapability: () => knows,
      port: () => ({
        folder: async ({ threadId }: { threadId: ThreadId }) => ({ folder: `/${threadId}/local` }),
      }),
    }) as unknown as AppClient;

  test("is that of the chat that gets the message: the thread's, else the main chat", async () => {
    expect(await chatFolder(server(), threadChat(owner, main))?.()).toBe(
      "/owner/local" as FolderPath,
    );
    expect(await chatFolder(server(), threadChat(null, main))?.()).toBe(
      "/main/local" as FolderPath,
    );
  });

  test("with no chat, or a server that cannot say, there is none", () => {
    expect(chatFolder(server(), threadChat(null, null))).toBeUndefined();
    expect(chatFolder(server(false), owner)).toBeUndefined();
  });
});

describe("what is attached to a reply in a thread on its way to the server", () => {
  /** No kept text, and a folder that takes files once the test says where it is. */
  const client = {
    port: () => ({
      get: async () => ({ draft: null }),
      clear: async () => ({ revision: null }),
      list: async () => ({ entries: [] }),
      beginWrite: async () => ({ uploadId: "u" }),
      writeChunk: async () => ({ received: 4 }),
      commit: async () => ({ hash: "h" }),
    }),
  } as unknown as AppClient;

  beforeEach(() => {
    files.clear();
    const device = new Map<string, string>();
    keepDraftsIn({
      get: async (key) => device.get(key),
      set: async (key, text) => void device.set(key, text),
      del: async (key) => void device.delete(key),
    });
  });

  test("is in the thread's box once it has its id, also a file still going up", async () => {
    files.set("picked/a.txt", "text");
    const from = "reply:sendinga1" as const;
    const to = "reply:real1" as const;
    boxAttachments.change(from, () => held(3));
    const where = Promise.withResolvers<FolderPath>();
    const box = {
      get box() {
        return homeOf(from);
      },
      localFolder: () => where.promise,
    };
    const going = attachFiles(client, box, [
      { uri: "file:///picked/a.txt", name: "a.txt", size: 4 },
    ]);
    await renameKept(client, from, to);
    where.resolve("/work" as FolderPath);
    await going;
    expect(boxAttachments.of(from)).toEqual([]);
    expect(boxAttachments.of(to)).toMatchObject([
      { kind: "image" },
      { kind: "file", name: "a.txt", done: true, failed: null },
    ]);
  });
});

describe("the thread a message opens", () => {
  const file = { name: "report.pdf", size: "2.0 KB" };

  test("is named by its words, never by the paragraph that names its files", () => {
    const message = withAttached("Read this", [file]);
    expect(threadOpened(message, 0)).toEqual({
      title: "Read this",
      text: withAttached("", [file]),
    });
    expect(threadOpened("Read this", 0)).toEqual({ title: "Read this", text: "" });
  });

  test("without words by what came with it", () => {
    const alone = withAttached("", [file]);
    expect(threadOpened(alone, 0)).toEqual({ title: "report.pdf", text: alone });
    expect(threadOpened(withAttached("", [file, { ...file, name: "b" }]), 1).title).toBe("2 files");
    expect(threadOpened("[Image #1, 8x6]", 1).title).toBe("An image");
    expect(threadOpened("", 2).title).toBe("2 images");
  });
});

test("Sent is what the person wrote in the thread, without the files under it", () => {
  const entry = (type: string, by: string, text: string) =>
    ({
      id: WorkThreadId.parse("abc123"),
      at: 1,
      type,
      by: { kind: by },
      text,
    }) as unknown as WorkThreadEntry;
  expect(
    sentIn([
      entry("created", "person", "The first words"),
      entry("message", "chat", "An answer"),
      entry("update", "person", "No message"),
      entry("message", "person", withAttached("With a file", [{ name: "a", size: "1 B" }])),
      entry("message", "person", withAttached("", [{ name: "a", size: "1 B" }])),
    ]),
  ).toEqual(["The first words", "With a file"]);
});
