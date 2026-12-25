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
  older: [row("o", "Old plan"), row("q", "Old question")],
  readingOlder: false,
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
    expect(shape("pinned")).toEqual(["# Pinned", "p"]);
    expect(shape("elsewhere plan").slice(1)).toEqual(["# Running in other folders", "e"]);
  });

  test("a search finds the chats older than the list's too, and says so while they are still read", () => {
    expect(shape("old")).toEqual(["# Chats", "o", "q"]);
    expect(shape("plan")).toEqual([
      "# Pinned",
      "p",
      "# Running in other folders",
      "e",
      "# Chats",
      "o",
    ]);
    const reading = { ...list, older: [], elsewhere: [], readingOlder: true };
    expect(shape("nothing of the kind", reading)).toEqual([]);
    expect(shape("old", { ...reading, elsewhere: [row("e", "Old elsewhere")] })[0]).toBe(
      "! Looking through older chats…",
    );
  });

  test("a folder with no chats of its own says so above the other folders' running chats", () => {
    const empty = { rows: [], elsewhere: list.elsewhere, older: [], readingOlder: false };
    expect(shape("", empty)).toEqual([
      "! No chats in this folder yet.",
      "# Running in other folders",
      "e",
    ]);
    // A search that only other folders' chats match says this folder's had none.
    expect(shape("elsewhere")).toEqual(["! No chats match.", "# Running in other folders", "e"]);
    // Nothing at all: no rows, and the drawer's own empty words show.
    expect(drawerItems({ ...empty, elsewhere: [] }, "")).toEqual([]);
  });

  test("a folded section shows only its header with its count; a search shows its matching rows again", () => {
    const folded = new Set(["Pinned", "Chats"]);
    const headers = drawerItems(list, "", folded).flatMap((item) =>
      item.kind === "header"
        ? [`${item.title} ${item.folded ? `folded ${item.count}` : "open"}`]
        : [],
    );
    expect(headers).toEqual([
      "Needs you open",
      "Pinned folded 1",
      "Running in other folders open",
      "Chats folded 1",
    ]);
    expect(
      drawerItems(list, "", folded).flatMap((item) => (item.kind === "row" ? [item.row.id] : [])),
    ).toEqual(["w", "e"] as never[]);
    expect(
      drawerItems(list, "plan", folded).flatMap((item) =>
        item.kind === "row" ? [item.row.id] : [],
      ),
    ).toEqual(["p", "e", "o"] as never[]);
  });
});
