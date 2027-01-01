/** The chats open side by side: which is in front, what opens where, and what the next start finds. */
import { describe, expect, test } from "bun:test";
import type { FolderPath } from "@omp-app/contracts";
import {
  asKept,
  asListed,
  type ChatPanes,
  chatPanes,
  freeHome,
  frontPane,
  keptOf,
  keptUnlisted,
  NO_CHATS,
  type OpenedChat,
  type PanesAction,
  restored,
  shownPanes,
} from "../src/chatPanes";

const WORK = "/work" as FolderPath;
const chat = (id: string): OpenedChat => ({
  key: id,
  target: { kind: "existing", threadId: id as never, folder: "/work" as never },
  threadId: id as never,
});
const fresh = (key: string, home?: string): OpenedChat => ({
  key,
  target: {
    kind: "new",
    folder: "/work" as never,
    ...(home === undefined ? {} : { home }),
  },
  threadId: null,
});
const after = (...actions: PanesAction[]): ChatPanes => actions.reduce(chatPanes, NO_CHATS);
const keys = (state: ChatPanes) => state.panes.map((pane) => pane.key).join(" ");
const open = (id: string): PanesAction => ({ type: "open", chat: chat(id) });
const beside = (id: string): PanesAction => ({ type: "beside", chat: chat(id) });

describe("the chats open side by side", () => {
  test("a chat opens in the place of the one in front, which keeps its width", () => {
    const state = after(open("a"), beside("b"), {
      type: "widths",
      widths: new Map([
        ["a", 700],
        ["b", 400],
      ]),
    });
    const next = chatPanes(state, open("c"));
    expect(keys(next)).toBe("a c");
    expect(next.panes.map((pane) => pane.share)).toEqual(state.panes.map((pane) => pane.share));
    expect(frontPane(next)?.key).toBe("c");
  });

  test("a chat that is open already comes to the front instead, also a new one that has its id now", () => {
    expect(after(open("a"), beside("b"), open("a")).recent).toEqual(["a", "b"]);
    const named = after(
      { type: "open", chat: fresh("new-1") },
      { type: "named", key: "new-1", threadId: "n" as never },
      beside("b"),
    );
    const again = chatPanes(named, open("n"));
    expect(keys(again)).toBe("new-1 b");
    expect(frontPane(again)?.key).toBe("new-1");
    expect(chatPanes(again, beside("b")).recent[0]).toBe("b");
  });

  test("one opened beside stands right of the one in front; a fourth takes the place of the one longest not in front", () => {
    const three = after(open("a"), beside("b"), { type: "front", key: "a" }, beside("c"));
    expect(keys(three)).toBe("a c b");
    expect(three.recent).toEqual(["c", "a", "b"]);
    const fourth = chatPanes(three, beside("d"));
    expect(keys(fourth)).toBe("a c d");
    expect(fourth.recent).toEqual(["d", "c", "a"]);
  });

  test("a closed chat gives the front to the one there before; one gone from the server closes, or is replaced when alone", () => {
    const three = after(open("a"), beside("b"), beside("c"));
    expect(frontPane(chatPanes(three, { type: "close", key: "c" }))?.key).toBe("b");
    const gone = chatPanes(three, { type: "gone", key: "a", next: chat("z") });
    expect(keys(gone)).toBe("b c");
    const alone = chatPanes(after(open("a")), { type: "gone", key: "a", next: chat("z") });
    expect(keys(alone)).toBe("z");
    expect(alone.recent).toEqual(["z"]);
    const nothing = after(open("a"));
    expect(chatPanes(nothing, { type: "gone", key: "a", next: null })).toBe(nothing);
  });

  test("a new chat the server lost is replaced where it stands, the front staying where it was", () => {
    const state = after({ type: "open", chat: fresh("new-1") }, beside("b"));
    const next = chatPanes(state, { type: "replace", key: "new-1", chat: fresh("new-2") });
    expect(keys(next)).toBe("new-2 b");
    expect(frontPane(next)?.key).toBe("b");
  });

  test("what changes nothing returns the same state, so nothing is drawn again", () => {
    const state = after(open("a"), beside("b"));
    expect(chatPanes(state, { type: "front", key: "b" })).toBe(state);
    expect(chatPanes(state, { type: "front", key: "not open" })).toBe(state);
    expect(chatPanes(state, { type: "named", key: "a", threadId: "a" as never })).toBe(state);
    expect(chatPanes(state, { type: "close", key: "not open" })).toBe(state);
  });

  test("with less room the chat in front shows, then those in front before it, each in its place", () => {
    const three = after(open("a"), beside("b"), beside("c"), { type: "front", key: "a" });
    expect(shownPanes(three, 3).map((pane) => pane.key)).toEqual(["a", "b", "c"]);
    expect(shownPanes(three, 2).map((pane) => pane.key)).toEqual(["a", "c"]);
    expect(shownPanes(three, 1).map((pane) => pane.key)).toEqual(["a"]);
  });

  test("dragged widths become shares; a chat that does not fit now keeps its own part", () => {
    const three = after(open("a"), beside("b"), beside("c"));
    const next = chatPanes(three, {
      type: "widths",
      widths: new Map([
        ["b", 600],
        ["c", 400],
      ]),
    });
    expect(next.panes.map((pane) => pane.share)).toEqual([1, 1.2, 0.8]);
  });
});

describe("new chats side by side", () => {
  test("each keeps its text under a name of its own; the phone's one new chat always has the same", () => {
    expect(freeHome(NO_CHATS, null)).toBe("phone");
    const one = after({ type: "open", chat: fresh("new-1", "phone") });
    expect(freeHome(one, "new-1")).toBe("phone");
    expect(freeHome(one, null)).toBe("phone-2");
    const two = chatPanes(one, { type: "beside", chat: fresh("new-2", "phone-2") });
    expect(freeHome(two, "new-1")).toBe("phone");
    expect(freeHome(two, null)).toBe("phone-3");
  });

  test("a new chat beside one that was begun has the first name, which New chat finds again", () => {
    const begun = after(
      { type: "open", chat: fresh("new-1", "phone") },
      { type: "begun", key: "new-1" },
      beside("b"),
    );
    expect(freeHome(begun, "b")).toBe("phone");
  });
});

describe("the next start", () => {
  test("finds the chats in their order and shares, the same one in front", () => {
    const state = after(open("a"), beside("b"), beside("c"), { type: "front", key: "b" });
    const kept = keptOf(state);
    if (kept === null) throw new Error("nothing kept");
    const back = restored(kept, (each) => chat(each.threadId));
    expect(back.whole).toBe(true);
    expect(back.panes).toEqual(state);
  });

  test("a chat the server no longer has is left out; one without an id is not kept", () => {
    const kept = keptOf(
      after({ type: "open", chat: fresh("new-1") }, beside("b"), beside("c"), {
        type: "front",
        key: "b",
      }),
    );
    if (kept === null) throw new Error("nothing kept");
    expect(kept.chats.map((each) => String(each.threadId))).toEqual(["b", "c"]);
    const back = restored(kept, (each) => (String(each.threadId) === "b" ? null : chat("c")));
    expect(back.whole).toBe(false);
    expect(keys(back.panes)).toBe("c");
    expect(back.panes.recent).toEqual(["c"]);
  });

  test("a new chat nothing was said in is a new chat again, with its box; one that was begun is opened as any other", () => {
    const state = after(
      { type: "open", chat: fresh("new-1", "phone") },
      { type: "named", key: "new-1", threadId: "a" as never },
    );
    const found = (now: ChatPanes) => (keptOf(now)?.chats ?? []).map((kept) => asKept(kept, WORK));
    const target = { kind: "new", folder: WORK, home: "phone", threadId: "a" as never } as const;
    expect(found(state)).toEqual([{ key: "a", target, threadId: "a" as never }]);
    expect(found(chatPanes(state, { type: "begun", key: "new-1" }))).toEqual([chat("a")]);
  });

  test("a new chat the list has by now is opened with what was typed in it as a new one", () => {
    const [kept] = keptOf(after(open("a")))?.chats ?? [];
    if (kept === undefined) throw new Error("nothing kept");
    expect(asListed(kept, chat("a"))).toEqual(chat("a"));
    const target = { kind: "new", folder: WORK, home: "phone", threadId: "a" as never } as const;
    expect(asListed({ ...kept, home: "phone" }, chat("a"))).toEqual({ ...chat("a"), target });
  });

  test("a chat the list cannot know of is opened as it was kept: another folder's, or an old one", () => {
    const [kept] = keptOf(after(open("a")))?.chats ?? [];
    if (kept === undefined) throw new Error("nothing kept");
    const other = "/other" as never;
    expect(keptUnlisted(kept, { folder: other, full: false })).toEqual(chat("a"));
    expect(keptUnlisted(kept, { folder: "/work" as never, full: true })).toEqual(chat("a"));
    // The list has all chats of its folder, and not this one: it was deleted.
    expect(keptUnlisted(kept, { folder: "/work" as never, full: false })).toBeNull();
    expect(keptUnlisted({ ...kept, folder: null }, { folder: other, full: true })).toBeNull();
  });

  test("a chat opened without its folder is kept with the one the server named; its screen stays the same", () => {
    const byId: OpenedChat = {
      key: "far",
      target: { kind: "existing", threadId: "far" as never, folder: null },
      threadId: "far" as never,
    };
    const state = after(
      { type: "open", chat: byId },
      { type: "folder", key: "far", folder: "/far" as never },
    );
    expect(state.panes[0]?.target).toBe(byId.target);
    expect(keptOf(state)?.chats.map((each) => String(each.folder))).toEqual(["/far"]);
  });

  test("while the chat in front has no id yet, what was kept before stays", () => {
    expect(keptOf(after(open("a"), { type: "beside", chat: fresh("new-1") }))).toBeNull();
    expect(keptOf(NO_CHATS)).toBeNull();
  });
});
