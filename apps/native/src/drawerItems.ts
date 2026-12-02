/** The drawer's sections, in the omp app's order: Needs you, Pinned, Running in other folders, Chats. */
import type { ChatRow } from "./chatRows";
import type { ChatList } from "./useChatList";

export type DrawerItem =
  | { readonly kind: "header"; readonly key: string; readonly title: string }
  | { readonly kind: "row"; readonly key: string; readonly row: ChatRow };

/** A chat waiting for you heads the list, even when pinned; a search keeps the rows whose title holds its words. */
export function drawerItems(
  list: Pick<ChatList, "rows" | "elsewhere">,
  words: string,
): DrawerItem[] {
  const wanted = words.trim().toLowerCase();
  const keep = (row: ChatRow) => wanted === "" || row.title.toLowerCase().includes(wanted);
  const rows = list.rows.filter(keep);
  const sections: [string, ChatRow[]][] = [
    ["Needs you", rows.filter((row) => row.mark === "waiting")],
    ["Pinned", rows.filter((row) => row.pinned && row.mark !== "waiting")],
    ["Running in other folders", list.elsewhere.filter(keep)],
    ["Chats", rows.filter((row) => !row.pinned && row.mark !== "waiting")],
  ];
  return sections.flatMap(([title, section]) =>
    section.length === 0
      ? []
      : [
          { kind: "header" as const, key: `h:${title}`, title },
          ...section.map((row) => ({ kind: "row" as const, key: `${title}:${row.id}`, row })),
        ],
  );
}
