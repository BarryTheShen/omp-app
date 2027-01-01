/**
 * What is attached in a chat's message box, kept on the phone (`boxAttachments`), and what comes back to a box whose
 * chat may have been left meanwhile (`backToBox`).
 */
import { beforeEach, describe, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import { type ThreadId, withAttached } from "@omp-app/contracts";
import { ChatDraft, keepDraftsIn } from "../../ui/src/chat/drafts";
import { fakeKeeper } from "../../ui/src/chat/fakeKeeper";
import { files } from "./fakeFiles";

const { BoxAttachments, NEW_CHAT_BOX, boxAttachments, pictureChip } = await import(
  "../src/boxAttachments"
);
const { backToBox, inFront, saidTo, showsBox } = await import("../src/boxBack");

const picture = (data: string) => ({ type: "image", data, mimeType: "image/jpeg" }) as const;
const file = (key: string, done: boolean) =>
  ({
    kind: "file",
    key,
    uri: `file:///picked/${key}.pdf`,
    folder: "/chat/local" as never,
    name: `${key}.pdf`,
    size: 10,
    sent: done ? 10 : 4,
    done,
    failed: null,
  }) as const;
/** A box's attachments in a few words. */
const seen = (box: string, from = boxAttachments): string[] =>
  from
    .of(box)
    .map((item) =>
      item.kind === "image"
        ? item.picked.image.data
        : `${item.name} ${item.failed ?? (item.done ? "done" : "on its way")}`,
    );

/** A server that keeps what a box saves there; `text`: what it has at first. */
function serverWith(text = ""): AppClient {
  let saves = 0;
  let draft = text === "" ? null : { text, revision: "r0" };
  return {
    port: () => ({
      get: async () => ({ draft }),
      save: async ({ draft: { text: saved } }: { readonly draft: { readonly text: string } }) => {
        saves += 1;
        draft = { text: saved, revision: `r${saves}` };
        return { revision: draft.revision };
      },
    }),
  } as unknown as AppClient;
}

const phone = new Map<string, string>();
beforeEach(() => {
  phone.clear();
  keepDraftsIn(fakeKeeper(phone));
});

describe("what is attached in a box", () => {
  test("is there again after iOS ended the app, pictures and all; an upload that was cut off says so", async () => {
    const chip = {
      ...pictureChip(picture("one")),
      picked: { ...pictureChip(picture("one")).picked, size: { width: 8, height: 6 } },
    };
    boxAttachments.change("t-kept", () => [chip, file("up", true), file("cut", false)]);
    await boxAttachments.whenKept();
    const next = new BoxAttachments();
    expect(seen("t-kept", next)).toEqual([
      "one",
      "up.pdf done",
      "cut.pdf The app was closed before the file was sent.",
    ]);
    const [first] = next.of("t-kept");
    expect(first?.kind === "image" ? first.picked.size : null).toEqual({ width: 8, height: 6 });
    // Nothing is left on the phone of one taken out, nor of a box that was sent.
    const ofBox = () => [...files.keys()].filter((name) => name.includes("t-kept"));
    boxAttachments.change("t-kept", (now) => now.slice(1));
    await boxAttachments.whenKept();
    expect(ofBox()).toHaveLength(1);
    boxAttachments.change("t-kept", () => []);
    await boxAttachments.whenKept();
    expect(ofBox()).toEqual([]);
  });

  test("goes with a new chat to its id, an upload's progress after it", () => {
    boxAttachments.change(NEW_CHAT_BOX, () => [pictureChip(picture("two")), file("f1", false)]);
    boxAttachments.move(NEW_CHAT_BOX, "t-new");
    boxAttachments.uploaded("f1", { done: true });
    expect([seen(NEW_CHAT_BOX), seen("t-new")]).toEqual([[], ["two", "f1.pdf done"]]);
  });

  test("a new chat begins with the last one's pictures; its files went elsewhere and are not named as sent", () => {
    boxAttachments.change(NEW_CHAT_BOX, () => [pictureChip(picture("three")), file("f2", true)]);
    boxAttachments.beginNewChat();
    expect(seen(NEW_CHAT_BOX)).toEqual([
      "three",
      "f2.pdf The file was added to another new chat. Add it again.",
    ]);
    boxAttachments.change(NEW_CHAT_BOX, () => []);
  });

  test("two new chats side by side each keep their own, and what comes back goes to the one it left", async () => {
    boxAttachments.change(NEW_CHAT_BOX, () => [file("left", true)]);
    boxAttachments.change("phone-2", () => [file("right", true)]);
    boxAttachments.beginNewChat("phone-2");
    expect(seen(NEW_CHAT_BOX)).toEqual(["left.pdf done"]);
    expect(seen("phone-2")).toEqual([
      "right.pdf The file was added to another new chat. Add it again.",
    ]);
    const client = serverWith();
    await backToBox(client, { threadId: null, box: "phone-2" }, [{ text: "from the right" }]);
    expect(await ChatDraft.forNewChat(client, "phone-2").load()).toBe("from the right");
    expect(await ChatDraft.forNewChat(client, NEW_CHAT_BOX).load()).toBe("");
    for (const box of [NEW_CHAT_BOX, "phone-2"]) boxAttachments.change(box, () => []);
  });
});

describe("what was said for a chat's box", () => {
  const client = serverWith();
  const chat = { threadId: "t-said" as ThreadId, box: "t-said" };

  test("goes into that chat's box, not into the one on screen, and is sent only from its own", async () => {
    const heard: unknown[] = [];
    const box = (of: string) =>
      showsBox({
        chat: { threadId: of as ThreadId, box: of },
        take: () => undefined,
        hear: (words, send) => heard.push([of, words, send]),
      });
    const stops = [box("t-other"), box("t-said")];
    expect(await saidTo(client, chat, "hello", true)).toBe(true);
    expect(heard).toEqual([["t-said", "hello", true]]);
    stops[1]?.();
    // The chat was left: kept for its next opening, behind what was typed there.
    const draft = new ChatDraft(client, chat.threadId);
    await draft.load();
    draft.change("typed");
    draft.dispose();
    expect(await saidTo(client, chat, "and said", true)).toBe(false);
    stops[0]?.();
    expect(heard).toHaveLength(1);
    expect(await new ChatDraft(client, chat.threadId).load()).toBe("typed and said");
  });
});

describe("a message that comes back to its box", () => {
  const client = serverWith("see [Image #1]");
  const chat = { threadId: "t-left" as ThreadId, box: "t-left" };
  const back = [
    { text: "first [Image #1]", images: [picture("a")] },
    { text: "second [Image #1]", images: [picture("b")] },
  ];
  const text = "first [Image #1]\n\nsecond [Image #2]\n\nsee [Image #3]";

  test("goes into the box on screen, in front of what it holds, each marker still naming its own picture", async () => {
    const box = { text: "see [Image #1]", pictures: ["c"] };
    const stop = showsBox({
      // The chat was left and opened again: another screen of the same chat.
      chat: { ...chat },
      hear: () => undefined,
      take: (message) => {
        const now = inFront(message, box.text);
        box.text = now.text;
        box.pictures.unshift(
          ...now.attached.flatMap((item) =>
            item.kind === "image" ? [item.picked.image.data] : [],
          ),
        );
      },
    });
    await backToBox(client, chat, back);
    stop();
    expect(box).toEqual({ text, pictures: ["a", "b", "c"] });
    expect(phone.size).toBe(0);
  });

  test("is in the new chat's box while nothing was said in it, though omp has opened it", async () => {
    const nobody = serverWith();
    await backToBox(nobody, { threadId: "t-ahead" as ThreadId, box: "phone-3" }, [
      { text: "[Image #1]", images: [picture("late")] },
    ]);
    expect(await ChatDraft.forNewChat(nobody, "phone-3").load()).toBe("[Image #1]");
    expect(seen("phone-3")).toEqual(["late"]);
  });

  test("has its files as chips again, not as the lines omp reads", () => {
    const sent = withAttached("look", [{ name: "notes.txt", size: "5 B" }]);
    const now = inFront({ text: sent }, "typed next");
    expect(now.text).toBe("look\n\ntyped next");
    expect(now.attached).toMatchObject([
      { kind: "file", name: "notes.txt", said: "5 B", done: true, failed: null },
    ]);
    // A file alone: nothing was typed with it.
    const alone = inFront({ text: withAttached("", [{ name: "a.pdf", size: "2 MB" }]) }, "");
    expect(alone.text).toBe("");
    expect(alone.attached).toHaveLength(1);
  });

  test("is kept for the chat's next opening when the person left it", async () => {
    boxAttachments.change("t-left", () => [pictureChip(picture("c"))]);
    await backToBox(client, chat, back);
    expect(seen("t-left")).toEqual(["a", "b", "c"]);
    expect(await new ChatDraft(client, chat.threadId).load()).toBe(text);
  });
});
