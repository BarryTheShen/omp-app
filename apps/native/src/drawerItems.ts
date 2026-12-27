/** The drawer's sections, as the web app's list has them: Agents, Pinned, Chats. */
import type { AgentRow, ChatHelpers, FolderPath } from "@omp-app/contracts";
import { agentHolds, chatsUnder, type JobChat } from "../../ui/src/standing/words";
import type { ChatRow } from "./chatRows";
import type { HelpersOf } from "./helperRooms";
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
  | { readonly kind: "agent"; readonly key: string; readonly agent: AgentRow }
  /** The chat of an agent's open job, under its agent. */
  | { readonly kind: "job"; readonly key: string; readonly job: JobChat }
  | { readonly kind: "row"; readonly key: string; readonly row: ChatRow }
  /** The helpers of the chat above it, unfolded, in a block with room for so many rows. */
  | {
      readonly kind: "helpers";
      readonly key: string;
      readonly of: HelpersOf;
      readonly room: number;
    }
  /** Words in place of this folder's chats: none yet, or none matching the search. */
  | { readonly kind: "note"; readonly key: string; readonly text: string };

/** The item of a chat's unfolded helpers. */
export const helpersKey = (chat: string): string => `helpers:${chat}`;

/** Words in place of the chats: none in the folder, none matching, or not known yet while the older ones are read. */
export function noChats(words: string, readingOlder: boolean): string {
  if (words.trim() === "") return "No chats in this folder yet.";
  return readingOlder ? "Looking through older chats…" : "No chats match.";
}

/** Where a chat stands in its section: those that wait for you, then those at work (or of another folder), then the rest. */
const placeOf = ({ mark, elsewhere }: ChatRow): number =>
  mark === "waiting" ? 0 : mark === "running" || mark === "paused" || elsewhere !== null ? 1 : 2;

const inPlace = (rows: readonly ChatRow[]): ChatRow[] =>
  [...rows].sort((a, b) => placeOf(a) - placeOf(b));

/**
 * The list as it shows. A search keeps the rows whose title holds its words, among the folder's older chats too, and the
 * agents whose name or a job of theirs does. A chat of another folder stands among Chats while it does something or is
 * open; an agent's only under its agent. A folder with no chats of its own (or none matching) says so where they would
 * stand; with nothing at all the list is empty and the drawer says it. A folded section shows only its header, except
 * while searching (as the web list's).
 */
export function drawerItems(
  list: Pick<ChatList, "rows" | "elsewhere" | "older" | "readingOlder">,
  /** The server's agents; null on a server from before them: no section then. */
  agents: readonly AgentRow[] | null,
  words: string,
  folded: ReadonlySet<string> = new Set(),
  /** The chats on the screen. */
  open: ReadonlySet<string> = new Set(),
  /** The chats whose helpers show under them, by id. */
  unfolded: ReadonlyMap<string, { readonly chat: ChatHelpers; readonly room: number }> = new Map(),
): DrawerItem[] {
  const under = (id: string, title: string, folder: FolderPath | null): DrawerItem[] => {
    const helpers = unfolded.get(id);
    return helpers === undefined
      ? []
      : [
          {
            kind: "helpers",
            key: helpersKey(id),
            of: { chat: helpers.chat, title, folder },
            room: helpers.room,
          },
        ];
  };
  const wanted = words.trim().toLowerCase();
  const keep = (row: ChatRow) => wanted === "" || row.title.toLowerCase().includes(wanted);
  const rows = (wanted === "" ? list.rows : [...list.rows, ...list.older]).filter(keep);
  const ofAgents = new Set<string>((agents ?? []).map((agent) => agent.folder));
  const elsewhere = list.elsewhere.filter(
    (row) =>
      keep(row) &&
      (row.mark !== null || open.has(row.id)) &&
      !(row.elsewhere !== null && ofAgents.has(row.elsewhere)),
  );
  const listed = (agents ?? []).filter((agent) => agentHolds(agent, wanted));

  const section = (title: string, count: number, inside: () => DrawerItem[]): DrawerItem[] => {
    const shut = wanted === "" && folded.has(title);
    return [
      { kind: "header", key: `h:${title}`, title, folded: shut, count },
      ...(shut ? [] : inside()),
    ];
  };
  const chats = (title: string, of: readonly ChatRow[]): DrawerItem[] =>
    of.length === 0
      ? []
      : section(title, of.length, () =>
          inPlace(of).flatMap((row): DrawerItem[] => [
            { kind: "row", key: `${title}:${row.id}`, row },
            ...under(row.id, row.title, row.file?.folder ?? row.elsewhere),
          ]),
        );

  const items = [
    // There without an agent too: its ＋ makes the first.
    ...(agents === null || (wanted !== "" && listed.length === 0)
      ? []
      : section("Agents", listed.length, () =>
          listed.flatMap((agent): DrawerItem[] => [
            { kind: "agent", key: `agent:${agent.id}`, agent },
            ...chatsUnder(agent).flatMap((job): DrawerItem[] => [
              { kind: "job", key: `job:${job.chat}`, job },
              ...under(job.chat, job.title, job.folder),
            ]),
          ]),
        )),
    ...chats(
      "Pinned",
      rows.filter((row) => row.pinned),
    ),
    ...chats("Chats", [...rows.filter((row) => !row.pinned), ...elsewhere]),
  ];
  if (rows.length > 0 || items.length === 0) return items;
  // Of a search, the chats found in other folders say enough, once this one's older chats are read.
  if (elsewhere.length > 0 && wanted !== "" && !list.readingOlder) return items;
  const at = items.findIndex((item) => item.kind === "header" && item.title === "Chats");
  const note: DrawerItem = { kind: "note", key: "note", text: noChats(words, list.readingOlder) };
  return at === -1 ? [...items, note] : [...items.slice(0, at), note, ...items.slice(at)];
}
