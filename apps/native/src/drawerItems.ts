/** The drawer's sections, in the omp app's order: Needs you, Pinned, Running in other folders, Chats. */
import type { ChatRow } from "./chatRows";
import type { ChatList } from "./useChatList";

export type DrawerItem =
  | {
      readonly kind: "header";
      readonly key: string;
      readonly title: string;
      /** Folded: its rows are left out; `count` says how many there are. */
      readonly folded: boolean;
      readonly count: number;
    }
  | { readonly kind: "row"; readonly key: string; readonly row: ChatRow }
  /** Words in place of this folder's chats: none yet, or none matching the search. */
  | { readonly kind: "note"; readonly key: string; readonly text: string };

/** Words in place of the chats: none in the folder, none matching, or not known yet while the older ones are read. */
export function noChats(words: string, readingOlder: boolean): string {
  if (words.trim() === "") return "No chats in this folder yet.";
  return readingOlder ? "Looking through older chats…" : "No chats match.";
}

/**
 * A chat waiting for you heads the list, even when pinned; a search keeps the rows whose title holds its words, among
 * the folder's older chats too. A folder with no chats of its own (or none matching) says so above the other folders'
 * running chats; with nothing at all the list is empty and the drawer says it. A folded section shows only its header,
 * except while searching (as the web list's).
 */
export function drawerItems(
  list: Pick<ChatList, "rows" | "elsewhere" | "older" | "readingOlder">,
  words: string,
  folded: ReadonlySet<string> = new Set(),
): DrawerItem[] {
  const wanted = words.trim().toLowerCase();
  const keep = (row: ChatRow) => wanted === "" || row.title.toLowerCase().includes(wanted);
  const rows = (wanted === "" ? list.rows : [...list.rows, ...list.older]).filter(keep);
  const sections: [string, ChatRow[]][] = [
    ["Needs you", rows.filter((row) => row.mark === "waiting")],
    ["Pinned", rows.filter((row) => row.pinned && row.mark !== "waiting")],
    ["Running in other folders", list.elsewhere.filter(keep)],
    ["Chats", rows.filter((row) => !row.pinned && row.mark !== "waiting")],
  ];
  const items = sections.flatMap(([title, section]): DrawerItem[] => {
    if (section.length === 0) return [];
    const shut = wanted === "" && folded.has(title);
    const header: DrawerItem = {
      kind: "header",
      key: `h:${title}`,
      title,
      folded: shut,
      count: section.length,
    };
    if (shut) return [header];
    return [
      header,
      ...section.map((row) => ({ kind: "row" as const, key: `${title}:${row.id}`, row })),
    ];
  });
  if (rows.length > 0 || items.length === 0) return items;
  return [{ kind: "note", key: "note", text: noChats(words, list.readingOlder) }, ...items];
}
