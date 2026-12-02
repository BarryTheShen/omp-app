/** The drawer's sections: Needs you, Pinned, Running in other folders, Chats; a search narrows every section. */
import { describe, expect, test } from "bun:test";
import type { ChatRow } from "../src/chatRows";
import { drawerItems } from "../src/drawerItems";

const row = (id: string, title: string, extra: Partial<ChatRow> = {}): ChatRow => ({
  id: id as never,
  title,
  updatedAt: null,
  running: false,
  pinned: false,
  mark: null,
  elsewhere: null,
  file: null,
  ...extra,
});

const list = {
  rows: [
    row("p", "Pinned plan", { pinned: true }),
    row("w", "Waiting one", { mark: "waiting", pinned: true }),
    row("c", "Common chat"),
  ],
  elsewhere: [row("e", "Elsewhere plan", { elsewhere: "/other" as never, mark: "running" })],
};

const shape = (words: string, of: Parameters<typeof drawerItems>[0] = list) =>
  drawerItems(of, words).map((item) =>
    item.kind === "header"
      ? `# ${item.title}`
      : item.kind === "note"
        ? `! ${item.text}`
        : item.row.id,
  );

describe("the drawer's sections", () => {
  test("a chat waiting for you heads the list, even when pinned; then Pinned, other folders and Chats", () => {
    expect(shape("")).toEqual([
      "# Needs you",
      "w",
      "# Pinned",
      "p",
      "# Running in other folders",
      "e",
      "# Chats",
      "c",
    ]);
  });

  test("a search keeps the matching chats of each section and drops empty sections", () => {
    expect(shape("plan")).toEqual(["# Pinned", "p", "# Running in other folders", "e"]);
  });

  test("a folder with no chats of its own says so above the other folders' running chats", () => {
    const empty = { rows: [], elsewhere: list.elsewhere };
    expect(shape("", empty)).toEqual([
      "! No chats in this folder yet.",
      "# Running in other folders",
      "e",
    ]);
    // A search that only other folders' chats match says this folder's had none.
    expect(shape("elsewhere")).toEqual(["! No chats match.", "# Running in other folders", "e"]);
    // Nothing at all: no rows, and the drawer's own empty words show.
    expect(drawerItems({ rows: [], elsewhere: [] }, "")).toEqual([]);
  });
});
