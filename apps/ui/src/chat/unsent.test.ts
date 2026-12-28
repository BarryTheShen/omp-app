import type { FolderPath, ThreadId } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { fakeKeeper } from "./fakeKeeper";
import {
  newChatHome,
  threadHome,
  UNSENT_FOR_MS,
  type UnsentMessage,
  UnsentMessages,
} from "./unsent";

const chat = threadHome("chat-1" as ThreadId);
const pane = newChatHome("pane-1");
const message = (sendId: string, at = Date.now()): UnsentMessage => ({
  sendId,
  at,
  text: `words of ${sendId}`,
  mode: "auto",
  images: [],
  folder: "/work" as FolderPath,
});

/** A device's storage, and a page that keeps its messages there. */
function setUp(kept = new Map<string, string>()) {
  return {
    kept,
    page: () => new UnsentMessages(() => fakeKeeper(kept)),
  };
}
const ids = (messages: readonly UnsentMessage[]) => messages.map(({ sendId }) => sendId);

describe("messages on their way, kept on the device", () => {
  test("the next run of the page finds them in order; one the server has is gone", async () => {
    const { page, kept } = setUp();
    const before = page();
    before.keep(chat, message("one"));
    before.keep(chat, message("two"));
    before.keep(pane, message("three"));
    before.drop("one");
    await before.all();

    const after = page();
    expect(ids(await after.of(chat))).toEqual(["two"]);
    expect(ids(await after.of(pane))).toEqual(["three"]);
    after.drop("two");
    after.drop("three");
    await after.all();
    expect(kept.size).toBe(0);
  });

  test("a new chat's are found by its id once it has one, before those sent since", async () => {
    const page = setUp().page();
    page.keep(pane, message("first"));
    page.move(pane, chat);
    page.keep(chat, message("second"));
    expect(ids(await page.of(chat))).toEqual(["first", "second"]);
    expect(await page.of(pane)).toEqual([]);
  });

  test("one kept again (it was sent on by the next try) is there once", async () => {
    const page = setUp().page();
    page.keep(chat, message("one"));
    page.keep(chat, message("one"));
    expect(ids(await page.of(chat))).toEqual(["one"]);
  });

  test("two windows of one browser do not lose each other's", async () => {
    const { page } = setUp();
    const [here, there] = [page(), page()];
    here.keep(chat, message("here"));
    await here.all();
    there.keep(chat, message("there"));
    await there.all();
    here.drop("here");
    expect(ids(await here.of(chat))).toEqual(["there"]);
  });

  test("two windows keeping one at the same moment both have it kept", async () => {
    const { page } = setUp();
    const [here, there] = [page(), page()];
    here.keep(chat, message("here"));
    there.keep(chat, message("there"));
    await there.all();
    expect(ids(await here.of(chat))).toEqual(["here", "there"]);
  });

  test("a chat never opened again does not keep its messages for ever", async () => {
    const page = setUp().page();
    page.keep(chat, message("old", Date.now() - 40 * UNSENT_FOR_MS));
    expect(await page.of(chat)).toEqual([]);
  });

  test("a device that cannot keep anything still answers", async () => {
    const page = new UnsentMessages(() => {
      throw new Error("no storage");
    });
    page.keep(chat, message("one"));
    expect(await page.of(chat)).toEqual([]);
  });
});
