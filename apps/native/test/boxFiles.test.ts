/** Files picked for a message box, on their way into the chat's folder (`boxFiles`). */
import { beforeEach, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import { AppFailure, type FolderPath } from "@omp-app/contracts";
import { files } from "./fakeFiles";
import "./fakeReactNative";

const { boxAttachments } = await import("../src/boxAttachments");
const { attachFiles, sendAttached, sendEach } = await import("../src/boxFiles");

const BOX = "chat-files";
/** The box's files in a few words. */
const chips = () =>
  boxAttachments
    .of(BOX)
    .flatMap((item) =>
      item.kind === "file"
        ? [`${item.name} ${item.failed ?? (item.done ? "there" : "going")}`]
        : [],
    );
const picked = (name: string) => ({ uri: `file:///picked/${name}`, name, size: 4 });

/** A chat whose folder holds `held`; it answers for its folder at once (`known`), or when the test says so. */
function chatWith(held: string[], known = false) {
  let answer: (folder: FolderPath) => void = () => undefined;
  let fail: (why: Error) => void = () => undefined;
  const begun: string[] = [];
  const port = {
    list: async () => ({ entries: held.map((name) => ({ name })) }),
    beginWrite: async ({ path }: { path: string }) => {
      begun.push(path);
      return { uploadId: path };
    },
    writeChunk: async () => ({ received: 4 }),
    commit: async ({ uploadId }: { uploadId: string }) => {
      if (held.includes(uploadId))
        throw new AppFailure({ code: "conflict", message: "there", retryable: false });
      held.push(uploadId);
      return { hash: "h" };
    },
  };
  return {
    client: { port: () => port } as unknown as AppClient,
    chat: {
      box: BOX,
      localFolder: () =>
        known
          ? Promise.resolve("/work" as FolderPath)
          : new Promise<FolderPath>((resolve, reject) => {
              answer = resolve;
              fail = reject;
            }),
    },
    begun,
    answers: () => answer("/work" as FolderPath),
    fails: (words: string) => fail(new Error(words)),
  };
}

beforeEach(() => {
  boxAttachments.change(BOX, () => []);
  files.clear();
  files.set("picked/a.txt", "text");
});

test("a picked file shows before the server named the folder; one that failed stays, and goes with a tap", async () => {
  const { client, chat, answers, fails } = chatWith([]);
  const first = attachFiles(client, chat, [picked("a.txt")]);
  expect(chips()).toEqual(["a.txt going"]);
  fails("no line");
  await first;
  expect(chips()).toEqual(["a.txt no line"]);
  const [item] = boxAttachments.of(BOX);
  if (item?.kind !== "file") throw new Error("no file");
  const again = sendAttached(client, chat, item);
  expect(chips()).toEqual(["a.txt going"]);
  answers();
  await again;
  expect(chips()).toEqual(["a.txt there"]);
});

test("two files of one name both arrive, neither over the other nor over what the folder holds", async () => {
  const { client, chat, begun } = chatWith(["a.txt"], true);
  await attachFiles(client, chat, [picked("a.txt"), picked("a.txt")]);
  expect(new Set(begun).size).toBe(2);
  expect(begun).not.toContain("a.txt");
  expect(chips().every((chip) => chip.endsWith("there"))).toBe(true);
});

test("a file still on its way into the folder of a new chat that gave way to another is there once it is in that one's", async () => {
  const before = chatWith([]);
  const first = attachFiles(before.client, before.chat, [picked("a.txt")]);
  const after = chatWith([]);
  const second = sendEach(after.client, after.chat, boxAttachments.beginNewChat(BOX));
  before.answers();
  await first;
  expect(chips()).toEqual(["a.txt going"]);
  after.answers();
  await second;
  expect([chips(), after.begun]).toEqual([["a.txt there"], ["a.txt"]]);
});

test("a file iOS cleared away meanwhile says that it has to be picked again", async () => {
  files.clear();
  const { client, chat } = chatWith([]);
  await attachFiles(client, chat, [picked("a.txt")]);
  expect(chips()).toEqual(["a.txt The selected file is no longer on the phone. Add it again."]);
});
