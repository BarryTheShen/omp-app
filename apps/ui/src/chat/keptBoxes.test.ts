import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AttachedFile } from "./attachedFiles";
import type { Attachment } from "./attachments";
import { BOX_SENT, type BoxKeeper, KeptBoxes, showBox, without } from "./keptBoxes";

const DAY = 24 * 60 * 60_000;
const picture: Attachment = {
  id: "p1",
  name: "shot.png",
  bytes: 3,
  image: { type: "image", data: "AAAA", mimeType: "image/png" },
};
const file = (name: string, progress: number | null): AttachedFile => ({
  id: name,
  name,
  size: "1 KB",
  progress,
  own: true,
});

function device() {
  const kept = new Map<string, unknown>();
  const keeper: BoxKeeper = {
    get: async <T>(key: string) => structuredClone(kept.get(key)) as T | undefined,
    set: async (key, value) => void kept.set(key, structuredClone(value)),
    del: async (key) => void kept.delete(key),
  };
  return { kept, page: () => new KeptBoxes(keeper) };
}

describe("a message box's pictures and files", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 100 * DAY }));
  afterEach(() => void vi.useRealTimers());

  test("the page loaded again has them, under the chat's id or its pane's name, until they are sent", async () => {
    const { page, kept } = device();
    await page().keep(["new-chat:pane", "thread:t1"], { pictures: [picture], files: [] });
    expect((await page().load(["thread:t1"]))?.pictures).toEqual([picture]);
    expect((await page().load(["new-chat:pane"]))?.pictures).toEqual([picture]);
    await page().keep(["new-chat:pane", "thread:t1"], { pictures: [], files: [] });
    expect(await page().load(["thread:t1", "new-chat:pane"])).toBeUndefined();
    expect([...kept.keys()]).toEqual(["times"]);
  });

  test("a file still on its way when the page closed has to be added again, and one uploaded for another new chat", async () => {
    const { page } = device();
    const files = [file("done.pdf", null), file("half.pdf", 0.5)];
    await page().keep(["new-chat:pane", "thread:t1"], { pictures: [], files });
    const failed = async (name: string) =>
      (await page().load([name]))?.files.map((each) => each.failed !== undefined);
    expect(await failed("thread:t1")).toEqual([false, true]);
    expect(await failed("new-chat:pane")).toEqual([true, true]);
  });

  test("a box nobody came back to is forgotten after 30 days", async () => {
    const { page, kept } = device();
    await page().keep(["thread:old"], { pictures: [picture], files: [] });
    vi.setSystemTime(120 * DAY);
    await page().keep(["thread:new"], { pictures: [picture], files: [] });
    vi.setSystemTime(131 * DAY);
    expect(await page().load(["thread:new"])).toBeDefined();
    expect(kept.has("thread:old")).toBe(false);
  });

  test("what a send that failed held stands in front of what was added since, each thing once", async () => {
    const { page } = device();
    const second: Attachment = { ...picture, id: "p2" };
    const notes = file("notes.txt", null);
    await page().keep(["thread:t1"], { pictures: [second], files: [notes] });
    await page().giveBack(["thread:t1"], { pictures: [picture], files: [notes] });
    expect(await page().load(["thread:t1"])).toEqual({
      pictures: [picture, second],
      files: [notes],
    });
    await page().giveBack(["thread:t2"], { pictures: [picture], files: [] });
    expect((await page().load(["thread:t2"]))?.pictures).toEqual([picture]);
  });

  test("the box of a thread on its way is the thread's own once it has its id", async () => {
    const { page, kept } = device();
    const second: Attachment = { ...picture, id: "p2" };
    await page().keep(["reply:sending1"], { pictures: [picture], files: [] });
    await page().keep(["reply:real1"], { pictures: [second], files: [] });
    await page().rename("reply:sending1", "reply:real1");
    expect((await page().load(["reply:real1"]))?.pictures).toEqual([picture, second]);
    expect(await page().load(["reply:sending1"])).toBeUndefined();
    // One with nothing attached changes nothing.
    await page().rename("reply:sending2", "reply:real1");
    expect([...kept.keys()].sort()).toEqual(["reply:real1", "times"]);
  });
});

test("a picture that went with a message from another window leaves this window's box too", async () => {
  const second: Attachment = { ...picture, id: "p2" };
  let held = { pictures: [picture, second], files: [file("notes.txt", null)] } as Parameters<
    typeof without
  >[0];
  const gone = showBox({
    names: () => ["thread:t1"],
    take: () => undefined,
    drop: (ids) => {
      held = without(held, ids);
    },
  });
  const other = new BroadcastChannel(BOX_SENT);
  other.postMessage(["p1"]);
  await vi.waitFor(() => expect(held.pictures).toEqual([second]));
  expect(held.files).toHaveLength(1);
  expect(without(held, new Set(["p1"]))).toBe(held);
  other.close();
  gone();
});
