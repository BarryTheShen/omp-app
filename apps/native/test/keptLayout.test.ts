/** What a wide window has open, and which chats, kept on the device from one start to the next. */
import { beforeEach, describe, expect, test } from "bun:test";
import { files } from "./fakeFiles";

const { FIRST_LAYOUT, keepLayout, keptLayout, listOpen, withList, withPanel } = await import(
  "../src/keptLayout"
);
const { lastChats, rememberChats } = await import("../src/lastChat");

const kept = (id: string, share = 1) => ({
  threadId: id as never,
  folder: "/work" as never,
  share,
});

beforeEach(() => files.clear());

describe("the columns kept", () => {
  test("the list starts shown from 1,000 pt and hidden under it, and each keeps its own choice", () => {
    expect([listOpen(keptLayout(), 1000), listOpen(keptLayout(), 999)]).toEqual([true, false]);
    keepLayout(withList(FIRST_LAYOUT, 1376, false));
    expect([listOpen(keptLayout(), 1376), listOpen(keptLayout(), 820)]).toEqual([false, false]);
    keepLayout(withList(keptLayout(), 820, true));
    expect([listOpen(keptLayout(), 1376), listOpen(keptLayout(), 820)]).toEqual([false, true]);
  });

  test("the one opened last is known, shutting one changes nothing about it", () => {
    const panel = withPanel(FIRST_LAYOUT, true);
    expect(panel).toMatchObject({ panel: true, newest: "panel" });
    expect(withList(panel, 1376, false).newest).toBe("panel");
    expect(withList(panel, 1376, true).newest).toBe("list");
    expect(withPanel(panel, false)).toMatchObject({ panel: false, newest: "panel" });
  });

  test("a file that is broken or holds a width out of its limits still gives a layout", () => {
    files.set("documents/layout.json", "{");
    expect(keptLayout()).toEqual(FIRST_LAYOUT);
    files.set("documents/layout.json", '{"panel":"yes","panelWidth":9000}');
    expect(keptLayout()).toEqual({ ...FIRST_LAYOUT, panelWidth: 520 });
  });
});

describe("the chats kept", () => {
  test("one chat alone is kept as the phone always kept it, and read from such a file", () => {
    rememberChats({ chats: [kept("a", 0.4)], recent: ["a" as never] });
    expect(files.get("documents/last-chat.json")).toBe('{"threadId":"a","folder":"/work"}');
    expect(lastChats()).toEqual({ chats: [kept("a")], recent: ["a" as never] });
  });

  test("several come back in their order with their shares, the one in front first in `recent`", () => {
    const several = {
      chats: [kept("a", 1.5), kept("b", 0.5)],
      recent: ["b", "a"] as never[],
    };
    rememberChats(several);
    expect(lastChats()).toEqual(several);
    // An app from before this still finds the chat that was in front.
    expect(JSON.parse(files.get("documents/last-chat.json") ?? "")).toMatchObject({
      threadId: "b",
      folder: "/work",
    });
  });

  test("a broken file gives no chats", () => {
    expect(lastChats()).toBeNull();
    files.set("documents/last-chat.json", '{"chats":[]}');
    expect(lastChats()).toBeNull();
  });
});
